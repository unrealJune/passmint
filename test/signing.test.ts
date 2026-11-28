import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, migrate, openDb } from "../src/db/index.js";
import { loadSigner } from "../src/passes/signer.js";
import { Services, UserError } from "../src/services.js";
import { fsStore } from "../src/storage.js";
import { climbingSpec, TEST_PASS_TYPE_ID, TEST_TEAM_ID, testConfig, testImage } from "./helpers.js";

let db: Db;
let svc: Services;
let userId: string;
let wwdrPath: string;

beforeAll(async () => {
  const config = testConfig();
  wwdrPath = config.signing.wwdrPath;
  db = await openDb("", ":memory:");
  await migrate(db);
  const storage = config.storage as { kind: "fs"; dir: string };
  svc = new Services({
    config,
    db,
    store: fsStore(storage.dir),
    signer: loadSigner(config.signing),
  });
  userId = (await svc.upsertUser({ sub: "sub-1", username: "alex" })).id;
});

afterAll(() => db.close());

function unpack(pkpass: Buffer) {
  const files = unzipSync(new Uint8Array(pkpass));
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]));
}

/** Checks the manifest hashes every file and that the PKCS#7 signature verifies over it. */
function assertValidPkpass(pkpass: Buffer) {
  const files = unpack(pkpass);
  expect(files["manifest.json"]).toBeDefined();
  expect(files.signature).toBeDefined();
  const manifest = JSON.parse(String(files["manifest.json"])) as Record<string, string>;
  for (const [name, data] of Object.entries(files)) {
    if (name === "manifest.json" || name === "signature") continue;
    expect(manifest[name], `manifest covers ${name}`).toBe(
      createHash("sha1").update(data).digest("hex"),
    );
  }
  const dir = mkdtempSync(join(tmpdir(), "passmint-verify-"));
  writeFileSync(join(dir, "manifest.json"), files["manifest.json"]!);
  writeFileSync(join(dir, "signature"), files.signature!);
  // Verifies the detached signature against our test "WWDR" root; throws on a bad signature.
  execFileSync(
    "openssl",
    [
      "smime",
      "-verify",
      "-binary",
      "-inform",
      "DER",
      "-in",
      join(dir, "signature"),
      "-content",
      join(dir, "manifest.json"),
      "-CAfile",
      wwdrPath,
      "-purpose",
      "any",
      "-out",
      "/dev/null",
    ],
    { stdio: "pipe" },
  );
  return files;
}

describe("minting from a spec", () => {
  it("resizes images, builds pass.json and signs it", async () => {
    const icon = await svc.storeAsset(userId, "image", "icon.png", await testImage(512, 512));
    const logo = await svc.storeAsset(
      userId,
      "image",
      "logo.png",
      await testImage(800, 200, "#ffffff"),
    );
    const pass = await svc.savePass(userId, {
      name: "Gym membership",
      spec: climbingSpec({ icon: icon.id, logo: logo.id }),
    });
    const mint = await svc.mintPass(userId, pass.id);
    expect(mint.download_url).toMatch(/^http:\/\/passmint\.test\/d\//);

    const { data } = await svc.readMint(userId, mint.id);
    const files = assertValidPkpass(data);
    for (const name of [
      "icon.png",
      "icon@2x.png",
      "icon@3x.png",
      "logo.png",
      "logo@2x.png",
      "logo@3x.png",
    ]) {
      expect(files[name], name).toBeDefined();
    }
    const json = JSON.parse(String(files["pass.json"]));
    expect(json.passTypeIdentifier).toBe(TEST_PASS_TYPE_ID);
    expect(json.teamIdentifier).toBe(TEST_TEAM_ID);
    expect(json.backgroundColor).toBe("rgb(29, 29, 31)");
    expect(json.barcodes[0]).toMatchObject({
      format: "PKBarcodeFormatCode128",
      message: "MEM-000123",
    });
    expect(json.barcode).toBeUndefined();
    expect(json.generic.primaryFields[0]).toMatchObject({ key: "primary_member", value: "Alex" });
    expect(mint.warnings).toEqual([]);

    const token = new URL(mint.download_url).pathname.slice(3);
    const byToken = await svc.readMintByToken(token, userId);
    expect(byToken.mint.id).toBe(mint.id);
    const stranger = (await svc.upsertUser({ sub: "sub-x", username: "stranger" })).id;
    await expect(svc.readMintByToken(token, stranger)).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a spec without an icon, or images the style cannot show", async () => {
    const strip = await svc.storeAsset(userId, "image", "strip.png", await testImage(1200, 400));
    await expect(
      svc.savePass(userId, { name: "x", spec: climbingSpec({ strip: strip.id }) }),
    ).rejects.toMatchObject({
      details: expect.arrayContaining([
        expect.objectContaining({ path: "images.icon" }),
        expect.objectContaining({ path: "images.strip" }),
      ]),
    });
  });

  it("refuses another user's images", async () => {
    const other = (await svc.upsertUser({ sub: "sub-2", username: "mallory" })).id;
    const icon = await svc.storeAsset(other, "image", "icon.png", await testImage());
    await expect(
      svc.savePass(userId, { name: "x", spec: climbingSpec({ icon: icon.id }) }),
    ).rejects.toBeInstanceOf(UserError);
  });
});

describe("stamping a prepared pass", () => {
  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: "pass.someone.else",
    teamIdentifier: "XXXXXXXXXX",
    serialNumber: "custom-001",
    organizationName: "Friends",
    description: "Concert ticket",
    webServiceURL: "https://example.com/passes",
    authenticationToken: "abcdefghijklmnopqrstuvwxyz",
    eventTicket: { primaryFields: [{ key: "event", label: "Event", value: "Show" }] },
    barcodes: [{ format: "PKBarcodeFormatQR", message: "hello", messageEncoding: "iso-8859-1" }],
  };

  it("signs an uploaded .pass zip, replacing identifiers and dropping web service keys", async () => {
    const icon = await testImage(87, 87);
    const zip = Buffer.from(
      zipSync({
        "Ticket.pass/pass.json": strToU8(JSON.stringify(passJson)),
        "Ticket.pass/icon@3x.png": new Uint8Array(icon),
        "Ticket.pass/en.lproj/pass.strings": strToU8('"Event" = "Event";'),
        "Ticket.pass/manifest.json": strToU8("{}"),
        "__MACOSX/._junk": strToU8("x"),
      }),
    );
    const bundle = await svc.storeAsset(userId, "bundle", "ticket.zip", zip);
    const mint = await svc.stamp(userId, { bundleAssetId: bundle.id });
    const files = assertValidPkpass((await svc.readMint(userId, mint.id)).data);
    const json = JSON.parse(String(files["pass.json"]));
    expect(json.passTypeIdentifier).toBe(TEST_PASS_TYPE_ID);
    expect(json.teamIdentifier).toBe(TEST_TEAM_ID);
    expect(json.serialNumber).toBe("custom-001");
    expect(json.webServiceURL).toBeUndefined();
    expect(files["en.lproj/pass.strings"]).toBeDefined();
    expect(mint.source).toBe("stamp");
  });

  it("signs pass.json plus image assets mapped to bundle names", async () => {
    const icon = await svc.storeAsset(userId, "image", "icon.jpg", await testImage(58, 58));
    const mint = await svc.stamp(userId, { passJson, files: { "icon@2x.png": icon.id } });
    const files = assertValidPkpass((await svc.readMint(userId, mint.id)).data);
    expect(files["icon@2x.png"]).toBeDefined();
  });

  it("explains what is wrong with a bad bundle", async () => {
    await expect(svc.stamp(userId, { zip: Buffer.from("not a zip") })).rejects.toThrow(
      "not a readable zip",
    );
    const noIcon = Buffer.from(zipSync({ "pass.json": strToU8(JSON.stringify(passJson)) }));
    await expect(svc.stamp(userId, { zip: noIcon })).rejects.toThrow(/icon/);
    const traversal = Buffer.from(
      zipSync({ "pass.json": strToU8(JSON.stringify(passJson)), "../evil.png": new Uint8Array(1) }),
    );
    await expect(svc.stamp(userId, { zip: traversal })).rejects.toThrow(/unexpected file/);
    await expect(
      svc.stamp(userId, { passJson, files: { "../../etc/passwd": "ast_x" } }),
    ).rejects.toThrow(/not an allowed/);
  });
});

describe("upload links", () => {
  it("accept exactly one upload before expiring", async () => {
    const link = await svc.createUpload(userId, "image", "photo.png");
    expect(link.command).toContain("curl");
    const token = new URL(link.upload_url).pathname.slice(3);
    const asset = await svc.completeUpload(token, await testImage(100, 100));
    expect(asset).toMatchObject({ id: link.asset_id, status: "ready", width: 100 });
    await expect(svc.completeUpload(token, await testImage())).rejects.toMatchObject({
      status: 409,
    });
    await expect(svc.completeUpload(`${token}x`, await testImage())).rejects.toMatchObject({
      status: 403,
    });
  });

  it("reject files that are not images", async () => {
    const link = await svc.createUpload(userId, "image", "notes.txt");
    const token = new URL(link.upload_url).pathname.slice(3);
    await expect(svc.completeUpload(token, Buffer.from("hello"))).rejects.toThrow(
      /not a readable image/,
    );
  });
});

describe("cleanup", () => {
  it("drops OAuth registrations nobody consented to within a day, keeps used ones", async () => {
    const db = svc.deps.db;
    await db.query(
      `INSERT INTO oauth_clients (client_id, info, created_at) VALUES
       ('mcpc_stale', '{}', now() - interval '2 days'),
       ('mcpc_fresh', '{}', now()),
       ('mcpc_used', '{}', now() - interval '2 days')`,
    );
    await db.query(
      `INSERT INTO oauth_tokens (token_hash, kind, client_id, user_id, scopes, expires_at)
       VALUES ('h', 'refresh', 'mcpc_used', $1, 'passmint', now() + interval '1 day')`,
      [userId],
    );
    await svc.cleanup();
    const left = await db.query<{ client_id: string }>(
      "SELECT client_id FROM oauth_clients WHERE client_id LIKE 'mcpc_%' ORDER BY client_id",
    );
    expect(left.map((r) => r.client_id)).toEqual(["mcpc_fresh", "mcpc_used"]);
  });
});
