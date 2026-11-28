import { readFileSync } from "node:fs";
import forge from "node-forge";
import { PKPass } from "passkit-generator";
import type { Config } from "../config.js";

export interface SignerCertificates {
  wwdr: string;
  signerCert: string;
  signerKey: string;
}

export interface SignerIdentity {
  teamId: string;
  passTypeId: string;
  certificates: SignerCertificates;
  /** Subject common name of the signing certificate, for the UI ("Pass Type ID: pass.x.y"). */
  subject: string;
  notAfter: Date;
}

/** Converts a Pass Type ID .p12 (cert + private key) into the PEM pair the signer needs. */
export function pemFromP12(p12: Buffer, password: string): { cert: string; key: string } {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(p12.toString("binary")));
  const pkcs12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  const oids = forge.pki.oids as Record<string, string>;
  const certOid = oids.certBag as string;
  const shroudedOid = oids.pkcs8ShroudedKeyBag as string;
  const keyOid = oids.keyBag as string;
  const certBags: forge.pkcs12.Bag[] = pkcs12.getBags({ bagType: certOid })[certOid] ?? [];
  const keyBags: forge.pkcs12.Bag[] =
    pkcs12.getBags({ bagType: shroudedOid })[shroudedOid] ??
    pkcs12.getBags({ bagType: keyOid })[keyOid] ??
    [];
  const key = keyBags[0]?.key;
  if (!key)
    throw new Error("the .p12 has no private key; export it from 'My Certificates' in Keychain");
  // A .p12 can carry the chain too; pick the cert whose public key matches the private key.
  const keyModulus = (key as forge.pki.rsa.PrivateKey).n?.toString(16);
  const cert =
    certBags
      .map((b) => b.cert)
      .find(
        (c) =>
          (c?.publicKey as forge.pki.rsa.PublicKey | undefined)?.n?.toString(16) === keyModulus,
      ) ?? certBags[0]?.cert;
  if (!cert) throw new Error("the .p12 has no certificate");
  return { cert: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(key) };
}

export function loadSigner(config: Config["signing"]): SignerIdentity {
  let cert: string;
  let key: string;
  if (config.p12Path) {
    ({ cert, key } = pemFromP12(readFileSync(config.p12Path), config.p12Password));
  } else if (config.certPath && config.keyPath) {
    cert = readFileSync(config.certPath, "utf8");
    key = readFileSync(config.keyPath, "utf8");
    if (config.keyPassphrase) {
      const decrypted = forge.pki.decryptRsaPrivateKey(key, config.keyPassphrase);
      if (!decrypted) throw new Error("SIGNER_KEY_PASSPHRASE does not decrypt the signer key");
      key = forge.pki.privateKeyToPem(decrypted);
    }
  } else {
    throw new Error("Set SIGNER_P12_PATH (or SIGNER_CERT_PATH and SIGNER_KEY_PATH)");
  }
  const wwdr = readFileSync(config.wwdrPath, "utf8");
  const parsed = forge.pki.certificateFromPem(cert);
  const subject = String(parsed.subject.getField("CN")?.value ?? "unknown");
  const uid = parsed.subject.getField({ type: "0.9.2342.19200300.100.1.1" })?.value;
  if (uid && uid !== config.passTypeId) {
    throw new Error(
      `signing certificate is for ${uid}, but APPLE_PASS_TYPE_ID is ${config.passTypeId}`,
    );
  }
  return {
    teamId: config.teamId,
    passTypeId: config.passTypeId,
    certificates: { wwdr, signerCert: cert, signerKey: key },
    subject,
    notAfter: parsed.validity.notAfter,
  };
}

/** Top-level pass.json keys that would make Wallet call a web service this server does not run. */
const STRIPPED_KEYS = ["webServiceURL", "authenticationToken"];

export interface SignedPass {
  buffer: Buffer;
  serialNumber: string;
  description: string;
  /** Problems the pass library found and dropped (bad fields, missing icon, ...). */
  warnings: string[];
}

export class SigningError extends Error {
  constructor(
    message: string,
    readonly warnings: string[] = [],
  ) {
    super(message);
  }
}

/**
 * Signs a bundle. pass.json gets this server's team and pass type identifiers; everything else
 * in it is kept as given. The manifest and signature are always regenerated.
 */
export function signBundle(
  signer: SignerIdentity,
  files: Record<string, Buffer>,
  passJson: Record<string, unknown>,
): SignedPass {
  const json: Record<string, unknown> = { ...passJson };
  for (const key of STRIPPED_KEYS) delete json[key];
  json.formatVersion = 1;
  json.passTypeIdentifier = signer.passTypeId;
  json.teamIdentifier = signer.teamId;
  if (typeof json.serialNumber !== "string" || !json.serialNumber) {
    throw new SigningError("pass.json needs a serialNumber");
  }
  if (typeof json.description !== "string" || !json.description) {
    throw new SigningError("pass.json needs a description");
  }
  if (typeof json.organizationName !== "string" || !json.organizationName) {
    throw new SigningError("pass.json needs an organizationName");
  }
  if (!files["icon.png"] && !files["icon@2x.png"] && !files["icon@3x.png"]) {
    throw new SigningError("the pass needs an icon.png (Wallet refuses passes without one)");
  }

  const buffers: Record<string, Buffer> = {
    ...files,
    "pass.json": Buffer.from(JSON.stringify(json)),
  };
  const warnings: string[] = [];
  const originalWarn = console.warn;
  // The library reports dropped data through console.warn; collect it for the caller instead.
  // Everything below is synchronous, so no other request can log in between.
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "));
  };
  try {
    const pass = new PKPass(buffers, signer.certificates);
    if (!pass.type) {
      throw new SigningError(
        "pass.json has no style key (one of generic, storeCard, eventTicket, coupon, boardingPass)",
        warnings,
      );
    }
    const buffer = pass.getAsBuffer();
    return {
      buffer,
      serialNumber: json.serialNumber as string,
      description: json.description as string,
      warnings,
    };
  } catch (error) {
    if (error instanceof SigningError) throw error;
    throw new SigningError(`could not sign the pass: ${(error as Error).message}`, warnings);
  } finally {
    console.warn = originalWarn;
  }
}
