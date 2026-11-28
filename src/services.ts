import type { Config } from "./config.js";
import type { Db } from "./db/index.js";
import { newId, randomToken, sha256, shellQuote, signToken, verifyToken } from "./lib/crypto.js";
import { BundleError, isAllowedBundleName, readPassJson, unpackBundle } from "./passes/bundle.js";
import { inspectImage, renderSlot } from "./passes/images.js";
import { type SignedPass, type SignerIdentity, SigningError, signBundle } from "./passes/signer.js";
import {
  IMAGE_SLOTS,
  type PassSpec,
  passSpecSchema,
  specProblems,
  specToPassJson,
} from "./passes/spec.js";
import { type BlobStore, blobKeys } from "./storage.js";

/** A problem the caller can fix; surfaces as HTTP 4xx or an MCP tool error. */
export class UserError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export interface User {
  id: string;
  sub: string;
  username: string;
  email: string | null;
  name: string | null;
}

export interface Asset {
  id: string;
  kind: "image" | "bundle";
  status: "pending" | "ready";
  filename: string;
  content_type: string | null;
  size: number | null;
  width: number | null;
  height: number | null;
  created_at: string;
}

export interface PassRecord {
  id: string;
  name: string;
  spec: PassSpec;
  created_at: string;
  updated_at: string;
}

export interface MintRecord {
  id: string;
  pass_id: string | null;
  source: "spec" | "stamp";
  serial: string;
  description: string;
  size: number;
  created_at: string;
}

export interface MintResult extends MintRecord {
  download_url: string;
  download_expires_at: string;
  warnings: string[];
}

export interface Deps {
  config: Config;
  db: Db;
  store: BlobStore;
  signer: SignerIdentity;
}

const ASSET_COLUMNS = "id, kind, status, filename, content_type, size, width, height, created_at";

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function normalizeAsset(row: Asset): Asset {
  return { ...row, created_at: iso(row.created_at) };
}

function normalizePass(row: PassRecord): PassRecord {
  return { ...row, created_at: iso(row.created_at), updated_at: iso(row.updated_at) };
}

function normalizeMint(row: MintRecord): MintRecord {
  return { ...row, created_at: iso(row.created_at) };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const FILENAME = /^[^/\\\u0000-\u001f]{1,200}$/;

export class Services {
  constructor(readonly deps: Deps) {}

  get config() {
    return this.deps.config;
  }

  // ---------------------------------------------------------------- users

  async upsertUser(claims: {
    sub: string;
    username: string;
    email?: string | null;
    name?: string | null;
  }): Promise<User> {
    const rows = await this.deps.db.query<User>(
      `INSERT INTO users (id, sub, username, email, name, last_login_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (sub) DO UPDATE SET username = EXCLUDED.username, email = EXCLUDED.email,
         name = EXCLUDED.name, last_login_at = now()
       RETURNING id, sub, username, email, name`,
      [newId("usr"), claims.sub, claims.username, claims.email ?? null, claims.name ?? null],
    );
    return rows[0] as User;
  }

  async getUser(id: string): Promise<User | null> {
    const rows = await this.deps.db.query<User>(
      "SELECT id, sub, username, email, name FROM users WHERE id = $1",
      [id],
    );
    return rows[0] ?? null;
  }

  // --------------------------------------------------------------- tokens

  async createApiToken(userId: string, name: string): Promise<{ id: string; token: string }> {
    const token = `pm_${randomToken(30)}`;
    const id = newId("tok");
    await this.deps.db.query(
      "INSERT INTO api_tokens (id, user_id, name, token_hash) VALUES ($1, $2, $3, $4)",
      [id, userId, name.slice(0, 100) || "token", sha256(token)],
    );
    return { id, token };
  }

  async listApiTokens(userId: string) {
    const rows = await this.deps.db.query<{
      id: string;
      name: string;
      created_at: unknown;
      last_used_at: unknown;
    }>(
      "SELECT id, name, created_at, last_used_at FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC",
      [userId],
    );
    return rows.map((r) => ({
      ...r,
      created_at: iso(r.created_at),
      last_used_at: r.last_used_at ? iso(r.last_used_at) : null,
    }));
  }

  async deleteApiToken(userId: string, id: string): Promise<boolean> {
    const rows = await this.deps.db.query(
      "DELETE FROM api_tokens WHERE id = $1 AND user_id = $2 RETURNING id",
      [id, userId],
    );
    return rows.length > 0;
  }

  async userForApiToken(token: string): Promise<User | null> {
    const rows = await this.deps.db.query<User>(
      `UPDATE api_tokens SET last_used_at = now() WHERE token_hash = $1
       RETURNING user_id AS id`,
      [sha256(token)],
    );
    const row = rows[0];
    return row ? this.getUser(row.id) : null;
  }

  // --------------------------------------------------------------- assets

  /** Stores an uploaded file. Images are checked and measured; bundles are checked as zips. */
  async storeAsset(
    userId: string,
    kind: "image" | "bundle",
    filename: string,
    data: Buffer,
    assetId?: string,
  ): Promise<Asset> {
    if (!FILENAME.test(filename)) throw new UserError("filename must be a plain file name");
    let contentType: string;
    let width: number | null = null;
    let height: number | null = null;
    if (kind === "image") {
      if (data.length > this.config.limits.maxImageBytes) {
        throw new UserError(`image is larger than ${this.config.limits.maxImageBytes} bytes`, 413);
      }
      try {
        const info = await inspectImage(data);
        width = info.width;
        height = info.height;
        contentType = info.format === "svg" ? "image/svg+xml" : `image/${info.format}`;
      } catch (error) {
        throw new UserError((error as Error).message);
      }
    } else {
      if (data.length > this.config.limits.maxBundleBytes) {
        throw new UserError(
          `bundle is larger than ${this.config.limits.maxBundleBytes} bytes`,
          413,
        );
      }
      try {
        readPassJson(unpackBundle(data, this.config.limits.maxBundleBytes));
      } catch (error) {
        if (error instanceof BundleError) throw new UserError(error.message);
        throw error;
      }
      contentType = "application/zip";
    }
    const id = assetId ?? newId("ast");
    await this.deps.store.put(blobKeys.asset(userId, id), data, contentType);
    const rows = await this.deps.db.query<Asset>(
      `INSERT INTO assets (id, user_id, kind, status, filename, content_type, size, sha256, width, height)
       VALUES ($1, $2, $3, 'ready', $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET status = 'ready', content_type = EXCLUDED.content_type,
         size = EXCLUDED.size, sha256 = EXCLUDED.sha256, width = EXCLUDED.width,
         height = EXCLUDED.height, expires_at = NULL
       WHERE assets.user_id = EXCLUDED.user_id AND assets.status = 'pending'
       RETURNING ${ASSET_COLUMNS}`,
      [id, userId, kind, filename, contentType, data.length, sha256(data), width, height],
    );
    if (!rows[0]) throw new UserError("this upload link was already used", 409);
    return normalizeAsset(rows[0]);
  }

  /**
   * Reserves an asset id and returns a short-lived link that accepts exactly one upload for it.
   * This is how agents upload files out of band of MCP: they run the returned curl command.
   */
  async createUpload(userId: string, kind: "image" | "bundle", filename: string) {
    if (!FILENAME.test(filename)) throw new UserError("filename must be a plain file name");
    const id = newId("ast");
    const expiresAt = Date.now() + this.config.limits.uploadTtlSeconds * 1000;
    await this.deps.db.query(
      `INSERT INTO assets (id, user_id, kind, status, filename, expires_at)
       VALUES ($1, $2, $3, 'pending', $4, $5)`,
      [id, userId, kind, filename, new Date(expiresAt)],
    );
    const token = signToken(this.config.secret, "upload", {
      a: id,
      u: userId,
      k: kind,
      e: expiresAt,
    });
    const url = `${this.config.publicUrl}/u/${token}`;
    return {
      asset_id: id,
      upload_url: url,
      expires_at: new Date(expiresAt).toISOString(),
      command: `curl -sS --fail-with-body -T ${shellQuote(filename)} ${shellQuote(url)}`,
    };
  }

  async completeUpload(token: string, data: Buffer): Promise<Asset> {
    const claims = verifyToken<{ a: string; u: string; k: "image" | "bundle"; e: number }>(
      this.config.secret,
      "upload",
      token,
    );
    if (!claims) throw new UserError("upload link is invalid or expired", 403);
    const rows = await this.deps.db.query<{ filename: string; status: string }>(
      "SELECT filename, status FROM assets WHERE id = $1 AND user_id = $2",
      [claims.a, claims.u],
    );
    const pending = rows[0];
    if (!pending) throw new UserError("upload link is invalid or expired", 403);
    if (pending.status !== "pending") throw new UserError("this upload link was already used", 409);
    return this.storeAsset(claims.u, claims.k, pending.filename, data, claims.a);
  }

  async listAssets(userId: string, kind?: "image" | "bundle"): Promise<Asset[]> {
    const rows = await this.deps.db.query<Asset>(
      `SELECT ${ASSET_COLUMNS} FROM assets WHERE user_id = $1 AND status = 'ready'
       AND ($2::text IS NULL OR kind = $2) ORDER BY created_at DESC LIMIT 200`,
      [userId, kind ?? null],
    );
    return rows.map(normalizeAsset);
  }

  async getAsset(userId: string, id: string): Promise<Asset | null> {
    const rows = await this.deps.db.query<Asset>(
      `SELECT ${ASSET_COLUMNS} FROM assets WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return rows[0] ? normalizeAsset(rows[0]) : null;
  }

  async readAsset(
    userId: string,
    id: string,
    kind?: "image" | "bundle",
  ): Promise<{ asset: Asset; data: Buffer }> {
    const asset = await this.getAsset(userId, id);
    if (asset?.status !== "ready") throw new UserError(`asset ${id} not found`, 404);
    if (kind && asset.kind !== kind)
      throw new UserError(`asset ${id} is a ${asset.kind}, not an ${kind}`);
    const data = await this.deps.store.get(blobKeys.asset(userId, id));
    if (!data) throw new UserError(`asset ${id} has no stored content`, 410);
    return { asset, data };
  }

  async deleteAsset(userId: string, id: string): Promise<boolean> {
    const rows = await this.deps.db.query(
      "DELETE FROM assets WHERE id = $1 AND user_id = $2 RETURNING id",
      [id, userId],
    );
    if (rows.length) await this.deps.store.delete(blobKeys.asset(userId, id));
    return rows.length > 0;
  }

  // --------------------------------------------------------------- passes

  parseSpec(input: unknown): PassSpec {
    const parsed = passSpecSchema.safeParse(input);
    if (!parsed.success) {
      throw new UserError(
        "invalid pass spec",
        400,
        parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      );
    }
    return parsed.data;
  }

  private async checkSpec(userId: string, spec: PassSpec): Promise<void> {
    const problems = specProblems(spec);
    for (const slot of IMAGE_SLOTS) {
      const id = spec.images[slot];
      if (!id) continue;
      const asset = await this.getAsset(userId, id);
      if (asset?.status !== "ready" || asset.kind !== "image") {
        problems.push({
          path: `images.${slot}`,
          message: `${id} is not one of your uploaded images`,
        });
      }
    }
    if (problems.length) throw new UserError("invalid pass spec", 400, problems);
  }

  async savePass(
    userId: string,
    input: { id?: string; name: string; spec: unknown },
  ): Promise<PassRecord> {
    const spec = this.parseSpec(input.spec);
    await this.checkSpec(userId, spec);
    const name = input.name.trim().slice(0, 120) || spec.description;
    if (input.id) {
      const rows = await this.deps.db.query<PassRecord>(
        `UPDATE passes SET name = $3, spec = $4, updated_at = now() WHERE id = $1 AND user_id = $2
         RETURNING id, name, spec, created_at, updated_at`,
        [input.id, userId, name, JSON.stringify(spec)],
      );
      if (!rows[0]) throw new UserError(`pass ${input.id} not found`, 404);
      return normalizePass(rows[0]);
    }
    const rows = await this.deps.db.query<PassRecord>(
      `INSERT INTO passes (id, user_id, name, spec) VALUES ($1, $2, $3, $4)
       RETURNING id, name, spec, created_at, updated_at`,
      [newId("pass"), userId, name, JSON.stringify(spec)],
    );
    return normalizePass(rows[0] as PassRecord);
  }

  async listPasses(userId: string): Promise<(PassRecord & { mint_count: number })[]> {
    const rows = await this.deps.db.query<PassRecord & { mint_count: number }>(
      `SELECT p.id, p.name, p.spec, p.created_at, p.updated_at,
         (SELECT count(*)::int FROM mints m WHERE m.pass_id = p.id) AS mint_count
       FROM passes p WHERE p.user_id = $1 ORDER BY p.updated_at DESC LIMIT 200`,
      [userId],
    );
    return rows.map((r) => ({ ...normalizePass(r), mint_count: r.mint_count }));
  }

  async getPass(userId: string, id: string): Promise<PassRecord> {
    const rows = await this.deps.db.query<PassRecord>(
      "SELECT id, name, spec, created_at, updated_at FROM passes WHERE id = $1 AND user_id = $2",
      [id, userId],
    );
    if (!rows[0]) throw new UserError(`pass ${id} not found`, 404);
    return normalizePass(rows[0]);
  }

  async deletePass(userId: string, id: string): Promise<boolean> {
    const rows = await this.deps.db.query(
      "DELETE FROM passes WHERE id = $1 AND user_id = $2 RETURNING id",
      [id, userId],
    );
    return rows.length > 0;
  }

  // ---------------------------------------------------------------- mints

  /** Builds the bundle for a saved pass (resizing its images) and signs it. */
  async mintPass(userId: string, passId: string): Promise<MintResult> {
    const pass = await this.getPass(userId, passId);
    await this.checkSpec(userId, pass.spec);
    const files: Record<string, Buffer> = {};
    for (const slot of IMAGE_SLOTS) {
      const id = pass.spec.images[slot];
      if (!id) continue;
      const { data } = await this.readAsset(userId, id, "image");
      Object.assign(files, await renderSlot(slot, pass.spec.style, data));
    }
    const serial = pass.spec.serialNumber ?? `${passId}-${randomToken(6)}`;
    return this.finishMint(userId, passId, "spec", () =>
      signBundle(this.deps.signer, files, specToPassJson(pass.spec, serial)),
    );
  }

  /**
   * Signs a pass the caller assembled: either an uploaded bundle zip, or a pass.json plus a map
   * of bundle file names to uploaded image assets (used byte for byte, no resizing).
   */
  async stamp(
    userId: string,
    input:
      | { bundleAssetId: string }
      | { zip: Buffer }
      | { passJson: Record<string, unknown>; files: Record<string, string> },
  ): Promise<MintResult> {
    let files: Record<string, Buffer>;
    try {
      if ("bundleAssetId" in input) {
        const { data } = await this.readAsset(userId, input.bundleAssetId, "bundle");
        files = unpackBundle(data, this.config.limits.maxBundleBytes);
      } else if ("zip" in input) {
        if (input.zip.length > this.config.limits.maxBundleBytes) {
          throw new UserError(
            `bundle is larger than ${this.config.limits.maxBundleBytes} bytes`,
            413,
          );
        }
        files = unpackBundle(input.zip, this.config.limits.maxBundleBytes);
      } else {
        files = { "pass.json": Buffer.from(JSON.stringify(input.passJson)) };
        for (const [name, assetId] of Object.entries(input.files)) {
          if (!isAllowedBundleName(name) || name === "pass.json") {
            throw new UserError(
              `${name} is not an allowed bundle file name (e.g. icon.png, logo@2x.png)`,
            );
          }
          const { data } = await this.readAsset(userId, assetId, "image");
          files[name] = name.endsWith(".png") ? await toPng(data) : data;
        }
      }
    } catch (error) {
      if (error instanceof BundleError) throw new UserError(error.message);
      throw error;
    }
    const passJson = (() => {
      try {
        return readPassJson(files);
      } catch (error) {
        throw new UserError((error as Error).message);
      }
    })();
    if (typeof passJson.serialNumber !== "string" || !passJson.serialNumber) {
      passJson.serialNumber = `stamp-${randomToken(9)}`;
    }
    return this.finishMint(userId, null, "stamp", () =>
      signBundle(this.deps.signer, files, passJson),
    );
  }

  private async finishMint(
    userId: string,
    passId: string | null,
    source: "spec" | "stamp",
    sign: () => SignedPass,
  ): Promise<MintResult> {
    let signed: SignedPass;
    try {
      signed = sign();
    } catch (error) {
      if (error instanceof SigningError) throw new UserError(error.message, 400, error.warnings);
      throw error;
    }
    const id = newId("mint");
    await this.deps.store.put(
      blobKeys.mint(userId, id),
      signed.buffer,
      "application/vnd.apple.pkpass",
    );
    const rows = await this.deps.db.query<MintRecord>(
      `INSERT INTO mints (id, user_id, pass_id, source, serial, description, size)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, pass_id, source, serial, description, size, created_at`,
      [id, userId, passId, source, signed.serialNumber, signed.description, signed.buffer.length],
    );
    return {
      ...normalizeMint(rows[0] as MintRecord),
      ...this.downloadLink(userId, id),
      warnings: signed.warnings,
    };
  }

  downloadLink(userId: string, mintId: string) {
    const expiresAt = Date.now() + this.config.limits.downloadTtlSeconds * 1000;
    // Kept short so the QR code that carries it stays easy to scan; the mint id implies the owner.
    void userId;
    const token = signToken(this.config.secret, "d", {
      m: mintId,
      e: Math.floor(expiresAt / 1000) * 1000,
    });
    return {
      download_url: `${this.config.publicUrl}/d/${token}`,
      download_expires_at: new Date(expiresAt).toISOString(),
    };
  }

  async listMints(userId: string, passId?: string): Promise<MintRecord[]> {
    const rows = await this.deps.db.query<MintRecord>(
      `SELECT id, pass_id, source, serial, description, size, created_at FROM mints
       WHERE user_id = $1 AND ($2::text IS NULL OR pass_id = $2) ORDER BY created_at DESC LIMIT 200`,
      [userId, passId ?? null],
    );
    return rows.map(normalizeMint);
  }

  async readMint(userId: string, mintId: string): Promise<{ mint: MintRecord; data: Buffer }> {
    const rows = await this.deps.db.query<MintRecord>(
      `SELECT id, pass_id, source, serial, description, size, created_at FROM mints
       WHERE id = $1 AND user_id = $2`,
      [mintId, userId],
    );
    const mint = rows[0];
    if (!mint) throw new UserError(`mint ${mintId} not found`, 404);
    const data = await this.deps.store.get(blobKeys.mint(userId, mintId));
    if (!data) throw new UserError("the signed pass is no longer stored", 410);
    return { mint: normalizeMint(mint), data };
  }

  /**
   * Download links are both a capability (signed, expiring) and owner-only: the caller must be
   * signed in as the user who minted the pass. Anyone else gets the same 404 as a deleted pass.
   */
  async readMintByToken(token: string, userId: string) {
    const claims = verifyToken<{ m: string; e: number }>(this.config.secret, "d", token);
    if (!claims) throw new UserError("download link is invalid or expired", 403);
    return this.readMint(userId, claims.m);
  }

  async deleteMint(userId: string, id: string): Promise<boolean> {
    const rows = await this.deps.db.query(
      "DELETE FROM mints WHERE id = $1 AND user_id = $2 RETURNING id",
      [id, userId],
    );
    if (rows.length) await this.deps.store.delete(blobKeys.mint(userId, id));
    return rows.length > 0;
  }

  /** Removes expired sessions, OAuth codes/tokens and never-used upload reservations. */
  async cleanup(): Promise<void> {
    const db = this.deps.db;
    await db.query("DELETE FROM sessions WHERE expires_at < now()");
    await db.query("DELETE FROM oauth_requests WHERE expires_at < now()");
    await db.query("DELETE FROM oauth_codes WHERE expires_at < now()");
    await db.query("DELETE FROM oauth_tokens WHERE expires_at < now()");
    await db.query("DELETE FROM assets WHERE status = 'pending' AND expires_at < now()");
    // Registration is open (MCP clients self-register), so drop registrations that never
    // got a user's consent within a day.
    await db.query(
      `DELETE FROM oauth_clients c WHERE c.created_at < now() - interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM oauth_tokens t WHERE t.client_id = c.client_id)
       AND NOT EXISTS (SELECT 1 FROM oauth_codes o WHERE o.client_id = c.client_id)`,
    );
  }
}

async function toPng(data: Buffer): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const meta = await sharp(data).metadata();
  return meta.format === "png" ? data : sharp(data).png().toBuffer();
}
