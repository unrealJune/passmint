import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { type Db, migrate, openDb } from "../src/db/index.js";
import { loadSigner } from "../src/passes/signer.js";
import { Services } from "../src/services.js";
import { fsStore } from "../src/storage.js";
import { testConfig } from "./helpers.js";

let db: Db;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  const dist = mkdtempSync(join(tmpdir(), "passmint-web-"));
  mkdirSync(join(dist, "icons"));
  writeFileSync(join(dist, "index.html"), "<!doctype html><title>Passmint</title>");
  writeFileSync(join(dist, "manifest.webmanifest"), '{"name":"Passmint"}');
  writeFileSync(join(dist, "sw.js"), "self.addEventListener('fetch', () => {});");
  writeFileSync(join(dist, "icons", "icon-192.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  const config = testConfig({ publicUrl: "http://127.0.0.1:1" });
  db = await openDb("", ":memory:");
  await migrate(db);
  const storage = config.storage as { kind: "fs"; dir: string };
  const services = new Services({
    config,
    db,
    store: fsStore(storage.dir),
    signer: loadSigner(config.signing),
  });
  app = createApp({ services, webDist: dist });
});

afterAll(async () => {
  await db.close();
});

describe("installable web app", () => {
  // Browsers fetch the manifest without cookies, and the worker before anyone signs in.
  it("serves the manifest, worker and icons without a session", async () => {
    const manifest = await request(app).get("/manifest.webmanifest").expect(200);
    expect(manifest.headers["content-type"]).toMatch(/application\/manifest\+json/);
    const sw = await request(app).get("/sw.js").expect(200);
    expect(sw.headers["content-type"]).toMatch(/javascript/);
    await request(app)
      .get("/icons/icon-192.png")
      .expect(200)
      .expect("content-type", /image\/png/);
  });

  it("still sends signed-out visitors to sign in for app pages", async () => {
    const res = await request(app).get("/passes/new").expect(302);
    expect(res.headers.location).toMatch(/^\/auth\/login\?next=/);
  });
});
