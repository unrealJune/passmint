import type { NextFunction, Request, Response } from "express";
import * as oidc from "openid-client";
import type { Config } from "../config.js";
import { randomToken, safeEqual, sha256 } from "../lib/crypto.js";
import { log } from "../lib/log.js";
import type { Services, User } from "../services.js";

export const SESSION_COOKIE = "pm_session";
const LOGIN_COOKIE = "pm_login";
const SESSION_DAYS = 30;

declare module "express-serve-static-core" {
  interface Request {
    user?: User;
    /** How the request authenticated: a browser session, an API token, or an OAuth token. */
    via?: "session" | "api-token" | "oauth";
    csrf?: string;
  }
}

/** Login with Authentik (any OIDC provider): authorization code + PKCE, then a server session. */
export class WebAuth {
  private discovered?: Promise<oidc.Configuration>;

  constructor(
    private readonly config: Config,
    private readonly services: Services,
  ) {}

  private oidcConfig(): Promise<oidc.Configuration> {
    if (!this.discovered) {
      const { issuer, clientId, clientSecret, allowInsecure } = this.config.oidc;
      this.discovered = oidc
        .discovery(new URL(issuer), clientId, clientSecret, undefined, {
          execute: allowInsecure ? [oidc.allowInsecureRequests] : [],
        })
        .catch((error) => {
          // Retry discovery on the next login instead of caching the failure forever.
          this.discovered = undefined;
          throw error;
        });
    }
    return this.discovered;
  }

  private get callbackUrl() {
    return `${this.config.publicUrl}/auth/callback`;
  }

  private cookieOptions(maxAgeMs: number) {
    return {
      httpOnly: true,
      secure: this.config.secureCookies,
      sameSite: "lax" as const,
      path: "/",
      maxAge: maxAgeMs,
    };
  }

  /** GET /auth/login?next=/path — starts the redirect to Authentik. */
  login = async (req: Request, res: Response) => {
    const next = safeNext(req.query.next);
    const config = await this.oidcConfig();
    const verifier = oidc.randomPKCECodeVerifier();
    const state = randomToken(16);
    const nonce = randomToken(16);
    res.cookie(LOGIN_COOKIE, JSON.stringify({ verifier, state, nonce, next }), {
      ...this.cookieOptions(10 * 60 * 1000),
      signed: true,
    });
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.callbackUrl,
      scope: "openid profile email",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
      nonce,
    });
    res.redirect(302, url.href);
  };

  /** GET /auth/callback — Authentik returns here. */
  callback = async (req: Request, res: Response) => {
    const raw = req.signedCookies?.[LOGIN_COOKIE];
    res.clearCookie(LOGIN_COOKIE, { path: "/" });
    let pending: { verifier: string; state: string; nonce: string; next: string };
    try {
      pending = JSON.parse(String(raw));
    } catch {
      res
        .status(400)
        .send(
          page(
            "Sign-in expired",
            "<p>That sign-in took too long or was started elsewhere. <a href='/auth/login'>Try again</a>.</p>",
          ),
        );
      return;
    }
    const config = await this.oidcConfig();
    let claims: oidc.IDToken;
    try {
      const current = new URL(req.originalUrl, this.config.publicUrl);
      const tokens = await oidc.authorizationCodeGrant(config, current, {
        pkceCodeVerifier: pending.verifier,
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      });
      const idClaims = tokens.claims();
      if (!idClaims) throw new Error("no id_token claims");
      claims = idClaims;
    } catch (error) {
      log.warn({ err: (error as Error).message }, "oidc callback failed");
      res
        .status(400)
        .send(
          page(
            "Sign-in failed",
            "<p>Authentik sign-in did not complete. <a href='/auth/login'>Try again</a>.</p>",
          ),
        );
      return;
    }

    const groups = Array.isArray(claims.groups) ? (claims.groups as string[]) : [];
    const allowed = this.config.oidc.allowedGroups;
    if (allowed.length && !groups.some((g) => allowed.includes(g))) {
      log.info({ sub: claims.sub }, "login refused: not in an allowed group");
      res
        .status(403)
        .send(
          page(
            "Not invited yet",
            "<p>Your account is signed in, but it is not in the group allowed to use Passmint. Ask whoever runs this Passmint to add you.</p>",
          ),
        );
      return;
    }
    const user = await this.services.upsertUser({
      sub: claims.sub,
      username: String(claims.preferred_username ?? claims.email ?? claims.sub),
      email: typeof claims.email === "string" ? claims.email : null,
      name: typeof claims.name === "string" ? claims.name : null,
    });
    await this.startSession(res, user.id);
    log.info({ user: user.id }, "login");
    res.redirect(302, pending.next);
  };

  async startSession(res: Response, userId: string): Promise<string> {
    const token = randomToken(32);
    await this.services.deps.db.query(
      "INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES ($1, $2, $3, $4)",
      [sha256(token), userId, randomToken(16), new Date(Date.now() + SESSION_DAYS * 86_400_000)],
    );
    res.cookie(SESSION_COOKIE, token, this.cookieOptions(SESSION_DAYS * 86_400_000));
    return token;
  }

  /** POST /auth/logout */
  logout = async (req: Request, res: Response) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string") {
      await this.services.deps.db.query("DELETE FROM sessions WHERE token_hash = $1", [
        sha256(token),
      ]);
    }
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    res.redirect(303, "/");
  };

  /** Attaches req.user from the session cookie when there is one. Never rejects. */
  loadSession = async (req: Request, _res: Response, next: NextFunction) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string" && token.length < 200) {
      const rows = await this.services.deps.db.query<{ user_id: string; csrf: string }>(
        "SELECT user_id, csrf FROM sessions WHERE token_hash = $1 AND expires_at > now()",
        [sha256(token)],
      );
      const row = rows[0];
      if (row) {
        const user = await this.services.getUser(row.user_id);
        if (user) {
          req.user = user;
          req.via = "session";
          req.csrf = row.csrf;
        }
      }
    }
    next();
  };
}

/** Only same-site relative paths, so a crafted login link cannot bounce users elsewhere. */
export function safeNext(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return "/";
  }
  return value;
}

export function checkCsrf(req: Request, token: unknown): boolean {
  return typeof token === "string" && !!req.csrf && safeEqual(token, req.csrf);
}

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
}

/** Minimal server-rendered page for auth screens, styled to sit beside the Fluent UI app. */
export function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Passmint</title>
<style>
:root{color-scheme:light dark;--bg:#f5f5f5;--card:#fff;--fg:#242424;--muted:#616161;--brand:#0f6cbd;--warn:#bc4b09}
@media (prefers-color-scheme:dark){:root{--bg:#1f1f1f;--card:#292929;--fg:#fff;--muted:#adadad;--brand:#479ef5;--warn:#f7a35c}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 "Segoe UI Variable","Segoe UI",system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
main{background:var(--card);border-radius:8px;box-shadow:0 2px 4px rgba(0,0,0,.14),0 0 2px rgba(0,0,0,.12);padding:24px;max-width:440px;width:100%}
h1{font-size:20px;font-weight:600;margin:0 0 12px}p{margin:0 0 12px}.muted{color:var(--muted)}.warn{color:var(--warn)}
a{color:var(--brand)}code{font-family:ui-monospace,Consolas,monospace;font-size:13px}
.row{display:flex;gap:8px;margin-top:16px}
button{font:inherit;font-weight:600;border-radius:4px;padding:6px 16px;min-height:32px;cursor:pointer;border:1px solid #d1d1d1;background:var(--card);color:var(--fg)}
button.primary{background:var(--brand);border-color:var(--brand);color:#fff}
</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`;
}
