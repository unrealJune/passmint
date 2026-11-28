/**
 * Local dev without Authentik or an Apple cert: starts a mock OIDC provider (logs you straight
 * in as "dev-user") and signs with a throwaway certificate chain. Wallet will refuse these
 * passes; everything else behaves like production.
 *
 *   npx tsx scripts/dev-stack.ts        then open http://localhost:8080
 */
import { existsSync, mkdirSync } from "node:fs";
import { OAuth2Server } from "oauth2-mock-server";
import { makeTestCertificates, TEST_PASS_TYPE_ID, TEST_TEAM_ID } from "../test/helpers.js";

const port = Number(process.env.PORT ?? 8080);
const idp = new OAuth2Server();
await idp.issuer.keys.generate("RS256");
await idp.start(9400, "127.0.0.1");
idp.service.on("beforeTokenSigning", (token) => {
  token.payload.sub = "dev-user";
  token.payload.preferred_username = "dev-user";
  token.payload.name = "Dev User";
  token.payload.email = "dev@example.com";
  token.payload.groups = ["passmint-users"];
});

const certDir = ".data/dev-certs";
mkdirSync(certDir, { recursive: true });
const certs = existsSync(`${certDir}/signer.p12`)
  ? { p12Path: `${certDir}/signer.p12`, wwdrPath: `${certDir}/wwdr.pem`, password: "test-password" }
  : makeTestCertificates(certDir);

Object.assign(process.env, {
  PORT: String(port),
  PUBLIC_URL: process.env.PUBLIC_URL ?? `http://localhost:${port}`,
  DATA_DIR: ".data",
  SECRET_KEY: "dev-secret-dev-secret-dev-secret-dev",
  OIDC_ISSUER: idp.issuer.url,
  OIDC_CLIENT_ID: "passmint-dev",
  OIDC_CLIENT_SECRET: "dev",
  OIDC_ALLOW_INSECURE: "true",
  OIDC_ALLOWED_GROUPS: "passmint-users",
  APPLE_TEAM_ID: TEST_TEAM_ID,
  APPLE_PASS_TYPE_ID: TEST_PASS_TYPE_ID,
  SIGNER_P12_PATH: certs.p12Path,
  SIGNER_P12_PASSWORD: certs.password,
  WWDR_CERT_PATH: certs.wwdrPath,
});
await import("../src/main.js");
