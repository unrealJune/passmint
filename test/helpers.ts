import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import forge from "node-forge";
import sharp from "sharp";
import type { Config } from "../src/config.js";

export const TEST_PASS_TYPE_ID = "pass.test.passmint";
export const TEST_TEAM_ID = "TESTTEAM01";

function makeCert(
  subject: forge.pki.CertificateField[],
  issuer: forge.pki.CertificateField[],
  publicKey: forge.pki.PublicKey,
  signingKey: forge.pki.rsa.PrivateKey,
  ca: boolean,
) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = `0${forge.util.bytesToHex(forge.random.getBytesSync(8))}`;
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  cert.setSubject(subject);
  cert.setIssuer(issuer);
  cert.setExtensions([{ name: "basicConstraints", cA: ca }]);
  cert.sign(signingKey, forge.md.sha256.create());
  return cert;
}

/**
 * A throwaway certificate chain shaped like Apple's: a "WWDR" CA and a Pass Type ID cert it
 * issued, exported as a password-protected .p12. Wallet will not accept passes signed with it,
 * but the signature and manifest are structurally identical.
 */
export function makeTestCertificates(dir = mkdtempSync(join(tmpdir(), "passmint-certs-"))) {
  const caKeys = forge.pki.rsa.generateKeyPair(2048);
  const caSubject = [{ name: "commonName", value: "Test WWDR CA" }];
  const ca = makeCert(caSubject, caSubject, caKeys.publicKey, caKeys.privateKey, true);
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const signer = makeCert(
    [
      { name: "commonName", value: `Pass Type ID: ${TEST_PASS_TYPE_ID}` },
      { type: "0.9.2342.19200300.100.1.1", value: TEST_PASS_TYPE_ID },
      { name: "organizationalUnitName", value: TEST_TEAM_ID },
    ],
    caSubject,
    keys.publicKey,
    caKeys.privateKey,
    false,
  );
  const password = "test-password";
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [signer, ca], password, {
    algorithm: "3des",
  });
  const p12Path = join(dir, "signer.p12");
  const wwdrPath = join(dir, "wwdr.pem");
  writeFileSync(p12Path, Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary"));
  writeFileSync(wwdrPath, forge.pki.certificateToPem(ca));
  return { dir, p12Path, wwdrPath, password };
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  const certs = makeTestCertificates();
  const dir = mkdtempSync(join(tmpdir(), "passmint-data-"));
  return {
    publicUrl: "http://passmint.test",
    port: 0,
    databaseUrl: "",
    dataDir: ":memory:",
    secret: "test-secret-test-secret-test-secret",
    oidc: {
      issuer: "http://127.0.0.1:1/",
      clientId: "passmint",
      clientSecret: "secret",
      allowedGroups: [],
      allowInsecure: true,
    },
    storage: { kind: "fs", dir: join(dir, "blobs") },
    signing: {
      teamId: TEST_TEAM_ID,
      passTypeId: TEST_PASS_TYPE_ID,
      p12Path: certs.p12Path,
      p12Password: certs.password,
      certPath: "",
      keyPath: "",
      keyPassphrase: "",
      wwdrPath: certs.wwdrPath,
    },
    limits: {
      maxImageBytes: 8 * 1024 * 1024,
      maxBundleBytes: 20 * 1024 * 1024,
      uploadTtlSeconds: 900,
      downloadTtlSeconds: 3600,
    },
    secureCookies: false,
    ...overrides,
  };
}

export function testImage(width = 600, height = 600, color = "#d0336c"): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: color } })
    .png()
    .toBuffer();
}

export function climbingSpec(images: Record<string, string>) {
  return {
    style: "generic",
    organizationName: "Example Climbing Gym",
    description: "Climbing gym membership",
    logoText: "ECG",
    foregroundColor: "#ffffff",
    backgroundColor: "#1d1d1f",
    labelColor: "#f5a623",
    primaryFields: [{ label: "Member", value: "Alex" }],
    secondaryFields: [{ label: "Member ID", value: "MEM-000123" }],
    backFields: [{ label: "Locations", value: "North, South" }],
    barcode: { format: "code128", message: "MEM-000123", altText: "MEM-000123" },
    locations: [{ latitude: 37.3349, longitude: -122.009, relevantText: "North: show your card" }],
    images,
  };
}
