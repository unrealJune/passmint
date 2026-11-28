import { readFileSync } from "node:fs";

/** Everything the server reads from its environment, resolved once at startup. */
export interface Config {
  /** Public origin, no trailing slash, e.g. https://pass.example.com */
  publicUrl: string;
  port: number;
  /** Postgres connection string. Empty means an in-process PGlite database at dataDir. */
  databaseUrl: string;
  dataDir: string;
  /** Secret for session cookies, login state and signed upload/download links. */
  secret: string;
  oidc: {
    issuer: string;
    clientId: string;
    clientSecret: string;
    /** Users must be in at least one of these Authentik groups. Empty allows every user. */
    allowedGroups: string[];
    /** Accept plain-http issuers (tests and local dev only). */
    allowInsecure: boolean;
  };
  storage:
    | { kind: "fs"; dir: string }
    | {
        kind: "s3";
        endpoint: string;
        region: string;
        bucket: string;
        accessKeyId: string;
        secretAccessKey: string;
        forcePathStyle: boolean;
      };
  signing: {
    teamId: string;
    passTypeId: string;
    /** PEM strings, resolved from the .p12 or PEM files at startup. */
    p12Path: string;
    p12Password: string;
    certPath: string;
    keyPath: string;
    keyPassphrase: string;
    wwdrPath: string;
  };
  limits: {
    maxImageBytes: number;
    maxBundleBytes: number;
    uploadTtlSeconds: number;
    downloadTtlSeconds: number;
  };
  secureCookies: boolean;
}

function env(name: string, fallback?: string): string {
  const value = process.env[name];
  if (value !== undefined && value !== "") return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name}`);
}

/** Reads NAME, or the contents of the file named by NAME_FILE (Kubernetes secret mounts). */
function secretEnv(name: string, fallback?: string): string {
  const file = process.env[`${name}_FILE`];
  if (file) return readFileSync(file, "utf8").trim();
  return env(name, fallback);
}

export function loadConfig(): Config {
  const publicUrl = env("PUBLIC_URL", "http://localhost:8080").replace(/\/+$/, "");
  const s3Bucket = process.env.S3_BUCKET;
  return {
    publicUrl,
    port: Number(env("PORT", "8080")),
    databaseUrl: secretEnv("DATABASE_URL", ""),
    dataDir: env("DATA_DIR", ".data"),
    secret: secretEnv("SECRET_KEY"),
    oidc: {
      issuer: env("OIDC_ISSUER"),
      clientId: env("OIDC_CLIENT_ID"),
      clientSecret: secretEnv("OIDC_CLIENT_SECRET"),
      allowedGroups: env("OIDC_ALLOWED_GROUPS", "")
        .split(",")
        .map((g) => g.trim())
        .filter(Boolean),
      allowInsecure: env("OIDC_ALLOW_INSECURE", "false") === "true",
    },
    storage: s3Bucket
      ? {
          kind: "s3",
          endpoint: env("S3_ENDPOINT"),
          region: env("S3_REGION", "us-east-1"),
          bucket: s3Bucket,
          accessKeyId: secretEnv("S3_ACCESS_KEY_ID"),
          secretAccessKey: secretEnv("S3_SECRET_ACCESS_KEY"),
          forcePathStyle: env("S3_FORCE_PATH_STYLE", "true") === "true",
        }
      : { kind: "fs", dir: `${env("DATA_DIR", ".data")}/blobs` },
    signing: {
      teamId: env("APPLE_TEAM_ID"),
      passTypeId: env("APPLE_PASS_TYPE_ID"),
      p12Path: env("SIGNER_P12_PATH", ""),
      p12Password: secretEnv("SIGNER_P12_PASSWORD", ""),
      certPath: env("SIGNER_CERT_PATH", ""),
      keyPath: env("SIGNER_KEY_PATH", ""),
      keyPassphrase: secretEnv("SIGNER_KEY_PASSPHRASE", ""),
      wwdrPath: env("WWDR_CERT_PATH", "certs/AppleWWDRCAG4.pem"),
    },
    limits: {
      maxImageBytes: Number(env("MAX_IMAGE_BYTES", String(8 * 1024 * 1024))),
      maxBundleBytes: Number(env("MAX_BUNDLE_BYTES", String(20 * 1024 * 1024))),
      uploadTtlSeconds: Number(env("UPLOAD_TTL_SECONDS", "900")),
      downloadTtlSeconds: Number(env("DOWNLOAD_TTL_SECONDS", String(7 * 24 * 3600))),
    },
    secureCookies: publicUrl.startsWith("https://"),
  };
}
