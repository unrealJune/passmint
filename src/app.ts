import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter,
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import cookieParser from "cookie-parser";
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { PassmintOAuth, SCOPE } from "./auth/oauth.js";
import { WebAuth } from "./auth/web.js";
import { log } from "./lib/log.js";
import { createMcpServer } from "./mcp/server.js";
import { type Services, UserError } from "./services.js";

type Handler = (req: Request, res: Response) => Promise<unknown>;

/** Wraps an async handler: JSON-serializes its return value and maps UserError to 4xx. */
function json(fn: Handler): RequestHandler {
  return (req, res, next) => {
    fn(req, res)
      .then((value) => {
        if (!res.headersSent && value !== undefined) res.json(value);
      })
      .catch(next);
  };
}

function wrap(fn: Handler): RequestHandler {
  return (req, res, next) => {
    fn(req, res).catch(next);
  };
}

function userId(req: Request): string {
  if (!req.user) throw new UserError("not signed in", 401);
  return req.user.id;
}

function param(req: Request, name: string): string {
  return String(req.params[name] ?? "");
}

function pkpassFilename(description: string): string {
  const base = description
    .replace(/[^A-Za-z0-9 _-]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return `${base || "pass"}.pkpass`;
}

/** Headers for user-supplied files served from our origin, so an uploaded SVG cannot run script. */
function sandboxHeaders(res: Response) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  );
}

export interface AppOptions {
  services: Services;
  /** Built web UI. Omitted in tests. */
  webDist?: string;
}

export function createApp({ services, webDist }: AppOptions) {
  const config = services.config;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  const oauth = new PassmintOAuth(services);
  const web = new WebAuth(config, services);
  const mcpUrl = new URL(`${config.publicUrl}/mcp`);
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(mcpUrl);

  app.use((_req, res, next) => {
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  app.get("/healthz", (_req, res) => {
    res.json({ ok: true });
  });

  // OAuth 2.1 authorization server for MCP clients: metadata, /authorize, /token, /register, /revoke.
  app.use(
    mcpAuthRouter({
      provider: oauth,
      issuerUrl: new URL(config.publicUrl),
      resourceServerUrl: mcpUrl,
      scopesSupported: [SCOPE],
      resourceName: "Passmint",
    }),
  );

  app.use(cookieParser(config.secret));
  app.use(web.loadSession);

  app.get("/auth/login", wrap(web.login));
  app.get("/auth/callback", wrap(web.callback));
  app.post("/auth/logout", wrap(web.logout));
  app.get("/oauth/consent", wrap(oauth.showConsent));
  app.post(
    "/oauth/consent",
    express.urlencoded({ extended: false, limit: "8kb" }),
    wrap(oauth.submitConsent),
  );

  // ------------------------------------------------ token-addressed links (no login needed)

  const rawBody = express.raw({
    type: () => true,
    limit: Math.max(config.limits.maxBundleBytes, config.limits.maxImageBytes) + 1024,
  });

  app.put(
    "/u/:token",
    rawBody,
    json(async (req) => ({ asset: await services.completeUpload(param(req, "token"), body(req)) })),
  );
  app.post(
    "/u/:token",
    rawBody,
    json(async (req) => ({ asset: await services.completeUpload(param(req, "token"), body(req)) })),
  );

  app.get(
    "/d/:token",
    wrap(async (req, res) => {
      let userId = req.user?.id;
      if (req.headers.authorization?.toLowerCase().startsWith("bearer ")) {
        try {
          const auth = await oauth.verifyAccessToken(req.headers.authorization.slice(7).trim());
          userId = typeof auth.extra?.userId === "string" ? auth.extra.userId : undefined;
        } catch {
          res.status(401).json({ error: "invalid bearer token" });
          return;
        }
      }
      if (!userId) {
        // Safari on the phone signs in through Authentik, then lands back here and gets the pass.
        res.redirect(302, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
        return;
      }
      const { mint, data } = await services.readMintByToken(param(req, "token"), userId);
      res.setHeader("Content-Type", "application/vnd.apple.pkpass");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${pkpassFilename(mint.description)}"`,
      );
      res.setHeader("Cache-Control", "private, no-store");
      res.send(data);
    }),
  );

  // ------------------------------------------------------------------ REST API

  const api = express.Router();
  const bearer = requireBearerAuth({ verifier: oauth, resourceMetadataUrl });

  // Session cookie (the web UI) or Bearer token (API tokens and OAuth access tokens).
  api.use((req, res, next) => {
    if (req.headers.authorization) {
      bearer(req, res, async () => {
        const id = req.auth?.extra?.userId;
        const user = typeof id === "string" ? await services.getUser(id) : null;
        if (!user) {
          res.status(401).json({ error: "unknown user" });
          return;
        }
        req.user = user;
        req.via = req.auth?.extra?.via === "api-token" ? "api-token" : "oauth";
        next();
      });
      return;
    }
    if (!req.user) {
      res.status(401).json({ error: "sign in, or send Authorization: Bearer <token>" });
      return;
    }
    // Cookie-authenticated writes must carry a header that only same-origin script can set.
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.get("x-passmint-csrf") !== req.csrf
    ) {
      res.status(403).json({ error: "missing or wrong X-Passmint-CSRF header" });
      return;
    }
    next();
  });

  const jsonBody = express.json({ limit: "2mb" });

  api.get(
    "/me",
    json(async (req) => ({
      user: req.user,
      csrf: req.via === "session" ? req.csrf : undefined,
      signer: {
        pass_type_id: services.deps.signer.passTypeId,
        team_id: services.deps.signer.teamId,
        certificate: services.deps.signer.subject,
        expires_at: services.deps.signer.notAfter.toISOString(),
      },
      mcp_url: mcpUrl.href,
      limits: config.limits,
    })),
  );

  api.get(
    "/assets",
    json(async (req) => ({
      assets: await services.listAssets(userId(req), assetKind(req.query.kind)),
    })),
  );
  api.post(
    "/assets",
    rawBody,
    json(async (req) => {
      const kind = assetKind(req.query.kind) ?? "image";
      const filename = String(req.query.filename ?? (kind === "image" ? "image" : "bundle.zip"));
      return { asset: await services.storeAsset(userId(req), kind, filename, body(req)) };
    }),
  );
  api.get(
    "/assets/:id/content",
    wrap(async (req, res) => {
      const { asset, data } = await services.readAsset(userId(req), param(req, "id"));
      sandboxHeaders(res);
      res.setHeader("Content-Type", asset.content_type ?? "application/octet-stream");
      res.setHeader("Cache-Control", "private, max-age=86400, immutable");
      res.send(data);
    }),
  );
  api.delete(
    "/assets/:id",
    json(async (req) => {
      if (!(await services.deleteAsset(userId(req), param(req, "id"))))
        throw new UserError("not found", 404);
      return { deleted: param(req, "id") };
    }),
  );
  api.post(
    "/uploads",
    jsonBody,
    json(async (req) =>
      services.createUpload(
        userId(req),
        assetKind(req.body?.kind) ?? "image",
        String(req.body?.filename ?? ""),
      ),
    ),
  );

  api.get(
    "/passes",
    json(async (req) => ({ passes: await services.listPasses(userId(req)) })),
  );
  api.post(
    "/passes",
    jsonBody,
    json(async (req) => ({
      pass: await services.savePass(userId(req), {
        name: String(req.body?.name ?? ""),
        spec: req.body?.spec,
      }),
    })),
  );
  api.get(
    "/passes/:id",
    json(async (req) => ({
      pass: await services.getPass(userId(req), param(req, "id")),
      mints: await services.listMints(userId(req), param(req, "id")),
    })),
  );
  api.put(
    "/passes/:id",
    jsonBody,
    json(async (req) => ({
      pass: await services.savePass(userId(req), {
        id: param(req, "id"),
        name: String(req.body?.name ?? ""),
        spec: req.body?.spec,
      }),
    })),
  );
  api.delete(
    "/passes/:id",
    json(async (req) => {
      if (!(await services.deletePass(userId(req), param(req, "id"))))
        throw new UserError("not found", 404);
      return { deleted: param(req, "id") };
    }),
  );
  api.post(
    "/passes/:id/mint",
    json(async (req) => ({ mint: await services.mintPass(userId(req), param(req, "id")) })),
  );

  api.post(
    "/stamp",
    express.raw({
      type: ["application/zip", "application/octet-stream", "application/vnd.apple.pkpass"],
      limit: config.limits.maxBundleBytes + 1024,
    }),
    jsonBody,
    json(async (req) => {
      const uid = userId(req);
      if (Buffer.isBuffer(req.body)) return { mint: await services.stamp(uid, { zip: req.body }) };
      const b = req.body ?? {};
      if (typeof b.bundle_asset_id === "string")
        return { mint: await services.stamp(uid, { bundleAssetId: b.bundle_asset_id }) };
      if (b.pass_json && typeof b.pass_json === "object") {
        return { mint: await services.stamp(uid, { passJson: b.pass_json, files: b.files ?? {} }) };
      }
      throw new UserError("send a zip body, or JSON with bundle_asset_id, or pass_json and files");
    }),
  );

  api.get(
    "/mints",
    json(async (req) => ({
      mints: await services.listMints(userId(req), optional(req.query.pass_id)),
    })),
  );
  api.post(
    "/mints/:id/link",
    json(async (req) => {
      const { mint } = await services.readMint(userId(req), param(req, "id"));
      return services.downloadLink(userId(req), mint.id);
    }),
  );
  api.get(
    "/mints/:id/pkpass",
    wrap(async (req, res) => {
      const { mint, data } = await services.readMint(userId(req), param(req, "id"));
      res.setHeader("Content-Type", "application/vnd.apple.pkpass");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${pkpassFilename(mint.description)}"`,
      );
      res.send(data);
    }),
  );
  api.delete(
    "/mints/:id",
    json(async (req) => {
      if (!(await services.deleteMint(userId(req), param(req, "id"))))
        throw new UserError("not found", 404);
      return { deleted: param(req, "id") };
    }),
  );

  api.get(
    "/tokens",
    json(async (req) => ({ tokens: await services.listApiTokens(userId(req)) })),
  );
  api.post(
    "/tokens",
    jsonBody,
    json(async (req) => {
      if (req.via !== "session")
        throw new UserError("API tokens can only be created from the web UI", 403);
      return services.createApiToken(userId(req), String(req.body?.name ?? "token"));
    }),
  );
  api.delete(
    "/tokens/:id",
    json(async (req) => {
      if (!(await services.deleteApiToken(userId(req), param(req, "id"))))
        throw new UserError("not found", 404);
      return { deleted: param(req, "id") };
    }),
  );

  app.use("/api/v1", api);

  // ---------------------------------------------------------------------- MCP

  app.post(
    "/mcp",
    requireBearerAuth({ verifier: oauth, resourceMetadataUrl }),
    express.json({ limit: "12mb" }),
    wrap(async (req, res) => {
      const id = req.auth?.extra?.userId;
      if (typeof id !== "string" || !(await services.getUser(id))) {
        res.status(401).json({ error: "unknown user" });
        return;
      }
      const server = createMcpServer(services, id);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        transport.close();
        server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    }),
  );
  const methodNotAllowed: RequestHandler = (_req, res) => {
    res
      .status(405)
      .set("Allow", "POST")
      .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
  };
  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  // ------------------------------------------------------------------- web UI

  if (webDist && existsSync(join(webDist, "index.html"))) {
    const root = resolve(webDist);
    app.use("/assets", express.static(join(root, "assets"), { immutable: true, maxAge: "1y" }));
    app.use(express.static(root, { index: false }));
    app.get(/^\/(?!api\/|mcp|auth\/|oauth\/|u\/|d\/|\.well-known\/).*/, (req, res) => {
      if (!req.user) {
        res.redirect(302, `/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(join(root, "index.html"));
    });
  }

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof UserError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    const status =
      (err as { status?: number; statusCode?: number }).status ??
      (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: (err as Error).message });
      return;
    }
    log.error({ err, path: req.path }, "request failed");
    res.status(500).json({ error: "internal error" });
  });

  return app;
}

function body(req: Request): Buffer {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new UserError("empty upload body");
  return req.body;
}

function assetKind(value: unknown): "image" | "bundle" | undefined {
  return value === "image" || value === "bundle" ? value : undefined;
}

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}
