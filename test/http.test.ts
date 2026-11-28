import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { strToU8, zipSync } from "fflate";
import { OAuth2Server } from "oauth2-mock-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { type Db, migrate, openDb } from "../src/db/index.js";
import { loadSigner } from "../src/passes/signer.js";
import { Services } from "../src/services.js";
import { fsStore } from "../src/storage.js";
import { climbingSpec, testConfig, testImage } from "./helpers.js";

// biome-ignore lint/suspicious/noExplicitAny: test responses are checked field by field
const json = (res: Response): Promise<any> => res.json();

let base: string;
let server: Server;
let oidc: OAuth2Server;
let db: Db;
let groups: string[] = ["passmint-users"];
let sub = "authentik-user-1";

/** A tiny cookie jar over fetch, with redirects handled by the caller. */
class Browser {
  cookies = new Map<string, string>();
  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (url.startsWith(base) && this.cookies.size) {
      headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const res = await fetch(url, { ...init, headers, redirect: "manual" });
    if (url.startsWith(base)) {
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const [name, ...rest] = (pair ?? "").split("=");
        const value = rest.join("=");
        if (!name) continue;
        if (value === "" || /expires=Thu, 01 Jan 1970/i.test(line)) this.cookies.delete(name);
        else this.cookies.set(name, value);
      }
    }
    return res;
  }
  /** Follows redirects across passmint and the mock IdP, returning the final response. */
  async follow(url: string, init?: RequestInit): Promise<Response> {
    let res = await this.fetch(url, init);
    for (let i = 0; i < 10 && res.status >= 300 && res.status < 400; i++) {
      const next = new URL(res.headers.get("location") ?? "", url).href;
      url = next;
      res = await this.fetch(next);
    }
    return res;
  }
}

async function login(browser = new Browser()) {
  const res = await browser.follow(`${base}/auth/login?next=/hello`);
  return { browser, res };
}

beforeAll(async () => {
  oidc = new OAuth2Server();
  await oidc.issuer.keys.generate("RS256");
  await oidc.start(0, "127.0.0.1");
  oidc.service.on("beforeTokenSigning", (token) => {
    token.payload.sub = sub;
    token.payload.preferred_username = `user-${sub}`;
    token.payload.email = `${sub}@example.com`;
    token.payload.groups = groups;
  });

  server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const config = testConfig({ publicUrl: base });
  config.oidc = { ...config.oidc, issuer: oidc.issuer.url!, allowedGroups: ["passmint-users"] };
  db = await openDb("", ":memory:");
  await migrate(db);
  const storage = config.storage as { kind: "fs"; dir: string };
  const services = new Services({
    config,
    db,
    store: fsStore(storage.dir),
    signer: loadSigner(config.signing),
  });
  server.on("request", createApp({ services }));
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  await oidc.stop();
  await db.close();
});

describe("web login", () => {
  it("signs in through the OIDC provider and lands on the requested page", async () => {
    const { browser, res } = await login();
    expect(res.url ?? "").not.toContain("error");
    expect(browser.cookies.has("pm_session")).toBe(true);
    const me = await json(await browser.fetch(`${base}/api/v1/me`));
    expect(me.user.username).toBe("user-authentik-user-1");
    expect(me.signer.pass_type_id).toBe("pass.test.passmint");
    expect(me.csrf).toBeTypeOf("string");
  });

  it("refuses users outside the allowed group", async () => {
    groups = ["someone-else"];
    sub = "outsider";
    try {
      const { browser, res } = await login();
      expect(res.status).toBe(403);
      expect(browser.cookies.has("pm_session")).toBe(false);
    } finally {
      groups = ["passmint-users"];
      sub = "authentik-user-1";
    }
  });

  it("rejects a callback without the login cookie", async () => {
    const res = await fetch(`${base}/auth/callback?code=x&state=y`, { redirect: "manual" });
    expect(res.status).toBe(400);
  });
});

describe("REST API", () => {
  it("requires auth, and CSRF header for cookie writes", async () => {
    expect((await fetch(`${base}/api/v1/passes`)).status).toBe(401);
    const { browser } = await login();
    const res = await browser.fetch(`${base}/api/v1/passes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(403);
  });

  it("uploads, saves, mints and downloads with an API token", async () => {
    const { browser } = await login();
    const { csrf } = await json(await browser.fetch(`${base}/api/v1/me`));
    const created = await browser.fetch(`${base}/api/v1/tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-passmint-csrf": csrf },
      body: JSON.stringify({ name: "cli" }),
    });
    const { token } = await json(created);
    expect(token).toMatch(/^pm_/);
    const auth = { authorization: `Bearer ${token}` };

    const upload = await fetch(`${base}/api/v1/assets?kind=image&filename=icon.png`, {
      method: "POST",
      headers: { ...auth, "content-type": "image/png" },
      body: new Uint8Array(await testImage(300, 300)),
    });
    expect(upload.status).toBe(200);
    const { asset } = await json(upload);

    const badSpec = await fetch(`${base}/api/v1/passes`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ name: "x", spec: { style: "nope" } }),
    });
    expect(badSpec.status).toBe(400);
    expect((await json(badSpec)).details.length).toBeGreaterThan(0);

    const saved = await fetch(`${base}/api/v1/passes`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ name: "Gym card", spec: climbingSpec({ icon: asset.id }) }),
    });
    const { pass } = await json(saved);
    const minted = await fetch(`${base}/api/v1/passes/${pass.id}/mint`, {
      method: "POST",
      headers: auth,
    });
    const { mint } = await json(minted);
    // Download links need the owner's login: no session bounces to Authentik first.
    const anonymous = await fetch(mint.download_url, { redirect: "manual" });
    expect(anonymous.status).toBe(302);
    expect(anonymous.headers.get("location")).toContain("/auth/login?next=%2Fd%2F");
    expect((await browser.fetch(mint.download_url)).status).toBe(200);
    sub = "someone-else";
    try {
      const { browser: stranger } = await login();
      expect((await stranger.fetch(mint.download_url)).status).toBe(404);
    } finally {
      sub = "authentik-user-1";
    }
    expect(
      (await fetch(mint.download_url, { headers: { authorization: "Bearer pm_wrong" } })).status,
    ).toBe(401);

    const download = await fetch(mint.download_url, { headers: auth });
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/vnd.apple.pkpass");
    expect(download.headers.get("content-disposition")).toContain("Climbing-gym-membership.pkpass");
    expect((await download.arrayBuffer()).byteLength).toBe(mint.size);

    const tampered = await fetch(`${mint.download_url.slice(0, -2)}xx`, { headers: auth });
    expect(tampered.status).toBe(403);

    // Assets are served sandboxed, so an uploaded SVG cannot script our origin.
    const content = await fetch(`${base}/api/v1/assets/${asset.id}/content`, { headers: auth });
    expect(content.headers.get("content-security-policy")).toContain("sandbox");

    // API tokens cannot mint more API tokens.
    const nested = await fetch(`${base}/api/v1/tokens`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: "{}",
    });
    expect(nested.status).toBe(403);
  });

  it("stamps a zip posted as the request body", async () => {
    const { browser } = await login();
    const { csrf } = await json(await browser.fetch(`${base}/api/v1/me`));
    const zip = zipSync({
      "pass.json": strToU8(
        JSON.stringify({
          formatVersion: 1,
          serialNumber: "zip-1",
          organizationName: "Friends",
          description: "Party",
          generic: { primaryFields: [{ key: "a", value: "b" }] },
        }),
      ),
      "icon.png": new Uint8Array(await testImage(29, 29)),
    });
    const res = await browser.fetch(`${base}/api/v1/stamp`, {
      method: "POST",
      headers: { "content-type": "application/zip", "x-passmint-csrf": csrf },
      body: zip,
    });
    expect(res.status).toBe(200);
    expect((await json(res)).mint.serial).toBe("zip-1");
  });
});

describe("MCP over OAuth", () => {
  async function connect(): Promise<{
    client: Client;
    accessToken: string;
    refreshToken: string;
    clientId: string;
  }> {
    const meta = await json(await fetch(`${base}/.well-known/oauth-protected-resource/mcp`));
    expect(meta.resource).toBe(`${base}/mcp`);
    const as = await json(await fetch(`${base}/.well-known/oauth-authorization-server`));
    expect(as.registration_endpoint).toBe(`${base}/register`);

    const redirectUri = "http://127.0.0.1:33418/callback";
    const reg = await fetch(as.registration_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Test Agent",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
      }),
    });
    expect(reg.status).toBe(201);
    const { client_id: clientId } = await json(reg);

    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authorize = new URL(as.authorization_endpoint);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "st4te",
      resource: `${base}/mcp`,
    }).toString();

    // Not signed in yet: /authorize → consent → Authentik login → back to consent.
    const browser = new Browser();
    const consent = await browser.follow(authorize.href);
    expect(consent.status).toBe(200);
    const html = await consent.text();
    expect(html).toContain("Test Agent");
    const request = /name="request" value="([^"]+)"/.exec(html)?.[1];
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1];
    expect(request && csrf).toBeTruthy();

    const approved = await browser.fetch(`${base}/oauth/consent`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ request: request!, csrf: csrf!, action: "approve" }).toString(),
    });
    expect(approved.status).toBe(302);
    const back = new URL(approved.headers.get("location")!);
    expect(back.origin + back.pathname).toBe(redirectUri);
    expect(back.searchParams.get("state")).toBe("st4te");
    const code = back.searchParams.get("code")!;

    const tokenRes = await fetch(as.token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: redirectUri,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokens = await json(tokenRes);

    // Codes are single use.
    const replay = await fetch(as.token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: redirectUri,
      }).toString(),
    });
    expect(replay.status).toBe(400);

    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } },
      }),
    );
    return {
      client,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      clientId,
    };
  }

  function parse(result: Awaited<ReturnType<Client["callTool"]>>) {
    const content = result.content as { type: string; text: string }[];
    if (result.isError) throw new Error(content[0]?.text);
    return JSON.parse(content[0]?.text ?? "null");
  }

  it("rejects unauthenticated MCP requests with resource metadata", async () => {
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("oauth-protected-resource/mcp");
  });

  it("registers, consents, and mints a pass through the tools", async () => {
    const { client, accessToken, refreshToken, clientId } = await connect();
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      "delete",
      "list_assets",
      "list_passes",
      "mint_pass",
      "save_pass",
      "stamp_pass",
      "upload_file",
    ]);

    // Out-of-band upload via the generated command's URL.
    const upload = parse(
      await client.callTool({
        name: "upload_file",
        arguments: { kind: "image", filename: "icon.png" },
      }),
    );
    expect(upload.command).toContain("curl");
    const put = await fetch(upload.upload_url, {
      method: "PUT",
      body: new Uint8Array(await testImage(256, 256)),
    });
    expect(put.status).toBe(200);

    // Inline base64 upload.
    const logo = parse(
      await client.callTool({
        name: "upload_file",
        arguments: {
          kind: "image",
          filename: "logo.png",
          data_base64: (await testImage(640, 200, "#ffffff")).toString("base64"),
        },
      }),
    );

    const saved = parse(
      await client.callTool({
        name: "save_pass",
        arguments: {
          name: "Gym card",
          spec: climbingSpec({ icon: upload.asset_id, logo: logo.asset.id }),
        },
      }),
    );
    const minted = parse(
      await client.callTool({ name: "mint_pass", arguments: { pass_id: saved.pass.id } }),
    );
    expect(minted.download_url).toContain("/d/");
    expect(
      (await fetch(minted.download_url, { headers: { authorization: `Bearer ${accessToken}` } }))
        .status,
    ).toBe(200);

    const listed = parse(
      await client.callTool({ name: "list_passes", arguments: { pass_id: saved.pass.id } }),
    );
    expect(listed.mints).toHaveLength(1);

    const stamped = parse(
      await client.callTool({
        name: "stamp_pass",
        arguments: {
          pass_json: {
            serialNumber: "s1",
            organizationName: "Friends",
            description: "Card",
            storeCard: { primaryFields: [{ key: "b", label: "Balance", value: "$20" }] },
          },
          files: { "icon@2x.png": upload.asset_id },
        },
      }),
    );
    expect(stamped.serial).toBe("s1");

    const bad = await client.callTool({ name: "mint_pass", arguments: { pass_id: "pass_nope" } });
    expect(bad.isError).toBe(true);

    // Refresh tokens rotate.
    const refreshed = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
      }).toString(),
    });
    expect(refreshed.status).toBe(200);
    const again = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
      }).toString(),
    });
    expect(again.status).toBe(400);
    await client.close();
  });

  it("keeps each user's passes private", async () => {
    const first = await connect();
    const theirs = parse(await first.client.callTool({ name: "list_passes", arguments: {} }));
    expect(theirs.passes.length).toBeGreaterThan(0);
    sub = "authentik-user-2";
    try {
      const second = await connect();
      const mine = parse(await second.client.callTool({ name: "list_passes", arguments: {} }));
      expect(mine.passes).toEqual([]);
      const peek = await second.client.callTool({
        name: "list_passes",
        arguments: { pass_id: theirs.passes[0].id },
      });
      expect(peek.isError).toBe(true);
    } finally {
      sub = "authentik-user-1";
    }
  });
});
