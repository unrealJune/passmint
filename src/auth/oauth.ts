import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import {
  InvalidGrantError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type {
  AuthorizationParams,
  OAuthServerProvider,
} from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Request, Response } from "express";
import { newId, randomToken, sha256 } from "../lib/crypto.js";
import { log } from "../lib/log.js";
import type { Services } from "../services.js";
import { checkCsrf, esc, page } from "./web.js";

export const SCOPE = "passmint";
const ACCESS_TTL = 60 * 60;
const REFRESH_TTL = 30 * 24 * 60 * 60;
const CODE_TTL = 5 * 60;
const REQUEST_TTL = 15 * 60;

/**
 * passmint is its own OAuth 2.1 authorization server for MCP clients (they need dynamic client
 * registration, which Authentik does not offer), and delegates who-is-this to Authentik: the
 * consent screen requires a normal Authentik-backed web session.
 */
export class PassmintOAuth implements OAuthServerProvider {
  constructor(private readonly services: Services) {}

  private get db() {
    return this.services.deps.db;
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: async (clientId) => {
        const rows = await this.db.query<{ info: OAuthClientInformationFull }>(
          "SELECT info FROM oauth_clients WHERE client_id = $1",
          [clientId],
        );
        return rows[0]?.info;
      },
      registerClient: async (client) => {
        const full = {
          ...client,
          client_id: newId("mcpc"),
          client_id_issued_at: Math.floor(Date.now() / 1000),
        } as OAuthClientInformationFull;
        await this.db.query("INSERT INTO oauth_clients (client_id, info) VALUES ($1, $2)", [
          full.client_id,
          JSON.stringify(full),
        ]);
        log.info({ client: full.client_id, name: full.client_name }, "oauth client registered");
        return full;
      },
    };
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
    const id = randomToken(18);
    await this.db.query(
      "INSERT INTO oauth_requests (id, client_id, params, expires_at) VALUES ($1, $2, $3, $4)",
      [
        id,
        client.client_id,
        JSON.stringify({ ...params, resource: params.resource?.href }),
        new Date(Date.now() + REQUEST_TTL * 1000),
      ],
    );
    res.redirect(302, `/oauth/consent?request=${encodeURIComponent(id)}`);
  }

  async challengeForAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
  ): Promise<string> {
    const rows = await this.db.query<{ code_challenge: string }>(
      "SELECT code_challenge FROM oauth_codes WHERE code_hash = $1 AND client_id = $2 AND expires_at > now()",
      [sha256(code), client.client_id],
    );
    if (!rows[0]) throw new InvalidGrantError("invalid or expired authorization code");
    return rows[0].code_challenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
    _verifier?: string,
    redirectUri?: string,
  ): Promise<OAuthTokens> {
    // DELETE ... RETURNING makes the code single-use even under concurrent redemption.
    const rows = await this.db.query<{
      user_id: string;
      redirect_uri: string;
      scopes: string;
      resource: string | null;
    }>(
      `DELETE FROM oauth_codes WHERE code_hash = $1 AND client_id = $2 AND expires_at > now()
       RETURNING user_id, redirect_uri, scopes, resource`,
      [sha256(code), client.client_id],
    );
    const row = rows[0];
    if (!row) throw new InvalidGrantError("invalid or expired authorization code");
    if (redirectUri && redirectUri !== row.redirect_uri)
      throw new InvalidGrantError("redirect_uri mismatch");
    return this.issueTokens(client.client_id, row.user_id, row.scopes, row.resource);
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
  ): Promise<OAuthTokens> {
    const rows = await this.db.query<{ user_id: string; scopes: string; resource: string | null }>(
      `DELETE FROM oauth_tokens WHERE token_hash = $1 AND kind = 'refresh' AND client_id = $2
       AND expires_at > now() RETURNING user_id, scopes, resource`,
      [sha256(refreshToken), client.client_id],
    );
    const row = rows[0];
    if (!row) throw new InvalidGrantError("invalid or expired refresh token");
    return this.issueTokens(client.client_id, row.user_id, row.scopes, row.resource);
  }

  private async issueTokens(
    clientId: string,
    userId: string,
    scopes: string,
    resource: string | null,
  ) {
    const access = `pma_${randomToken(32)}`;
    const refresh = `pmr_${randomToken(32)}`;
    const now = Date.now();
    for (const [token, kind, ttl] of [
      [access, "access", ACCESS_TTL],
      [refresh, "refresh", REFRESH_TTL],
    ] as const) {
      await this.db.query(
        `INSERT INTO oauth_tokens (token_hash, kind, client_id, user_id, scopes, resource, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [sha256(token), kind, clientId, userId, scopes, resource, new Date(now + ttl * 1000)],
      );
    }
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: ACCESS_TTL,
      refresh_token: refresh,
      scope: scopes,
    };
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    if (token.startsWith("pm_")) {
      const user = await this.services.userForApiToken(token);
      if (!user) throw new InvalidTokenError("unknown API token");
      return {
        token,
        clientId: "api-token",
        scopes: [SCOPE],
        // API tokens do not expire on their own; report a horizon so the SDK middleware accepts them.
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        extra: { userId: user.id, via: "api-token" },
      };
    }
    const rows = await this.db.query<{
      client_id: string;
      user_id: string;
      scopes: string;
      resource: string | null;
      expires_at: Date | string;
    }>(
      `SELECT client_id, user_id, scopes, resource, expires_at FROM oauth_tokens
       WHERE token_hash = $1 AND kind = 'access' AND expires_at > now()`,
      [sha256(token)],
    );
    const row = rows[0];
    if (!row) throw new InvalidTokenError("invalid or expired access token");
    return {
      token,
      clientId: row.client_id,
      scopes: row.scopes.split(" ").filter(Boolean),
      expiresAt: Math.floor(new Date(row.expires_at).getTime() / 1000),
      resource: row.resource ? new URL(row.resource) : undefined,
      extra: { userId: row.user_id, via: "oauth" },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest) {
    await this.db.query("DELETE FROM oauth_tokens WHERE token_hash = $1 AND client_id = $2", [
      sha256(request.token),
      client.client_id,
    ]);
  }

  // ------------------------------------------------------------- consent UI

  private async loadRequest(id: unknown) {
    if (typeof id !== "string") return null;
    const rows = await this.db.query<{
      client_id: string;
      params: AuthorizationParams & { resource?: string };
    }>("SELECT client_id, params FROM oauth_requests WHERE id = $1 AND expires_at > now()", [id]);
    const row = rows[0];
    if (!row) return null;
    const client = await this.clientsStore.getClient(row.client_id);
    return client ? { client, params: row.params } : null;
  }

  /** GET /oauth/consent?request=… */
  showConsent = async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const pending = await this.loadRequest(req.query.request);
    if (!pending) {
      res
        .status(400)
        .send(
          page(
            "Request expired",
            "<p>This connection request expired. Start again from your app.</p>",
          ),
        );
      return;
    }
    if (!req.user) {
      res.redirect(302, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
      return;
    }
    const { client, params } = pending;
    const redirect = new URL(params.redirectUri);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname);
    const name = client.client_name ?? "An app";
    res.send(
      page(
        "Connect to Passmint",
        `<p><strong>${esc(name)}</strong> wants to use Passmint as <strong>${esc(req.user.username)}</strong>.
         It will be able to upload images, create and sign Wallet passes, and read the passes you have made.</p>
         <p class="muted">The app named itself; Passmint has not verified that name. Its tokens go to
         <code>${esc(redirect.host)}</code>.</p>
         ${loopback ? '<p class="warn">This sends tokens to a program on your own computer. Approve only if you just started this connection yourself.</p>' : ""}
         <form method="post" action="/oauth/consent">
           <input type="hidden" name="request" value="${esc(String(req.query.request))}">
           <input type="hidden" name="csrf" value="${esc(req.csrf ?? "")}">
           <div class="row">
             <button class="primary" type="submit" name="action" value="approve">Approve</button>
             <button type="submit" name="action" value="deny">Deny</button>
           </div>
         </form>`,
      ),
    );
  };

  /** POST /oauth/consent */
  submitConsent = async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    if (!req.user || !checkCsrf(req, req.body?.csrf)) {
      res
        .status(403)
        .send(page("Not allowed", "<p>Your session changed. Start again from your app.</p>"));
      return;
    }
    const id = req.body?.request;
    const pending = await this.loadRequest(id);
    await this.db.query("DELETE FROM oauth_requests WHERE id = $1", [String(id)]);
    if (!pending) {
      res
        .status(400)
        .send(
          page(
            "Request expired",
            "<p>This connection request expired. Start again from your app.</p>",
          ),
        );
      return;
    }
    const { client, params } = pending;
    const target = new URL(params.redirectUri);
    if (params.state !== undefined) target.searchParams.set("state", params.state);
    if (req.body?.action !== "approve") {
      target.searchParams.set("error", "access_denied");
      res.redirect(302, target.href);
      return;
    }
    const code = randomToken(32);
    await this.db.query(
      `INSERT INTO oauth_codes (code_hash, client_id, user_id, code_challenge, redirect_uri, scopes, resource, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        sha256(code),
        client.client_id,
        req.user.id,
        params.codeChallenge,
        params.redirectUri,
        SCOPE,
        params.resource ?? null,
        new Date(Date.now() + CODE_TTL * 1000),
      ],
    );
    log.info({ client: client.client_id, user: req.user.id }, "oauth consent approved");
    target.searchParams.set("code", code);
    res.redirect(302, target.href);
  };
}
