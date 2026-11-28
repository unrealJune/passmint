import { unzipSync } from "fflate";

/** Files the signer always regenerates, so any copy in an upload is dropped. */
const GENERATED = new Set(["manifest.json", "signature"]);

/** pass.json, images and localizations: icon.png, logo@2x.png, en.lproj/pass.strings, ... */
const ALLOWED_NAME = /^(?:[a-zA-Z0-9_-]+\.lproj\/)?[a-zA-Z0-9_@.+-]+\.(?:png|json|strings)$/;

export const BUNDLE_LIMITS = { maxFiles: 120, maxFileBytes: 4 * 1024 * 1024 };

export class BundleError extends Error {}

/**
 * Unpacks an uploaded pass bundle: a zip of a .pass folder or of its contents, or a previously
 * signed .pkpass to re-stamp. Returns the files keyed by their path inside the bundle.
 */
export function unpackBundle(zip: Buffer, maxTotalBytes: number): Record<string, Buffer> {
  let entries: Record<string, Uint8Array>;
  let total = 0;
  try {
    entries = unzipSync(new Uint8Array(zip), {
      filter(file) {
        total += file.originalSize;
        if (total > maxTotalBytes)
          throw new BundleError(`bundle unpacks to more than ${maxTotalBytes} bytes`);
        if (file.originalSize > BUNDLE_LIMITS.maxFileBytes) {
          throw new BundleError(`${file.name} is larger than ${BUNDLE_LIMITS.maxFileBytes} bytes`);
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof BundleError) throw error;
    throw new BundleError("not a readable zip file");
  }

  const names = Object.keys(entries).filter(
    (n) =>
      !n.endsWith("/") &&
      !n.startsWith("__MACOSX/") &&
      !n.split("/").some((p) => p === ".DS_Store"),
  );
  const passJsonPath = names.find((n) => n === "pass.json" || /^[^/]+\/pass\.json$/.test(n));
  if (!passJsonPath)
    throw new BundleError("bundle has no pass.json at its root or in one top-level folder");
  const prefix = passJsonPath.slice(0, passJsonPath.length - "pass.json".length);

  const files: Record<string, Buffer> = {};
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const rel = name.slice(prefix.length);
    if (GENERATED.has(rel)) continue;
    if (!ALLOWED_NAME.test(rel)) throw new BundleError(`unexpected file in bundle: ${rel}`);
    const data = entries[name];
    if (data) files[rel] = Buffer.from(data);
  }
  if (Object.keys(files).length > BUNDLE_LIMITS.maxFiles) {
    throw new BundleError(`bundle has more than ${BUNDLE_LIMITS.maxFiles} files`);
  }
  return files;
}

export function isAllowedBundleName(name: string): boolean {
  return ALLOWED_NAME.test(name) && !GENERATED.has(name);
}

/** Parses pass.json from a bundle, with a readable error. */
export function readPassJson(files: Record<string, Buffer>): Record<string, unknown> {
  const raw = files["pass.json"];
  if (!raw) throw new BundleError("missing pass.json");
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    throw new BundleError(`pass.json is not valid JSON: ${(error as Error).message}`);
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    throw new BundleError("pass.json must be a JSON object");
  }
  return json as Record<string, unknown>;
}
