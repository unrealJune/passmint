/** Types mirrored from the server's JSON, and a fetch wrapper that adds the CSRF header. */

export type PassStyle = "generic" | "storeCard" | "eventTicket" | "coupon" | "boardingPass";
export type ImageSlot = "icon" | "logo" | "strip" | "thumbnail" | "background" | "footer";
export type FieldSection =
  | "headerFields"
  | "primaryFields"
  | "secondaryFields"
  | "auxiliaryFields"
  | "backFields";

export interface Field {
  key?: string;
  label?: string;
  value: string;
  textAlignment?: "left" | "center" | "right" | "natural";
}

export interface PassSpec {
  style: PassStyle;
  transitType?: "air" | "boat" | "bus" | "train" | "generic";
  organizationName: string;
  description: string;
  logoText?: string;
  foregroundColor?: string;
  backgroundColor?: string;
  labelColor?: string;
  headerFields?: Field[];
  primaryFields?: Field[];
  secondaryFields?: Field[];
  auxiliaryFields?: Field[];
  backFields?: Field[];
  barcode?: { format: "qr" | "pdf417" | "aztec" | "code128"; message: string; altText?: string };
  locations?: { latitude: number; longitude: number; relevantText?: string }[];
  relevantDate?: string;
  expirationDate?: string;
  sharingProhibited?: boolean;
  serialNumber?: string;
  images: Partial<Record<ImageSlot, string>>;
}

export interface Asset {
  id: string;
  kind: "image" | "bundle";
  filename: string;
  size: number | null;
  width: number | null;
  height: number | null;
  created_at: string;
}

export interface PassRecord {
  id: string;
  name: string;
  spec: PassSpec;
  created_at: string;
  updated_at: string;
  mint_count?: number;
}

export interface Mint {
  id: string;
  pass_id: string | null;
  source: "spec" | "stamp";
  serial: string;
  description: string;
  size: number;
  created_at: string;
  download_url?: string;
  download_expires_at?: string;
  warnings?: string[];
}

export interface Me {
  user: { id: string; username: string; email: string | null; name: string | null };
  csrf?: string;
  signer: { pass_type_id: string; team_id: string; certificate: string; expires_at: string };
  mcp_url: string;
}

export interface ApiToken {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: { path?: string; message?: string }[] | string[],
  ) {
    super(message);
  }
}

let csrf = "";

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.method && init.method !== "GET") headers.set("x-passmint-csrf", csrf);
  if (typeof init.body === "string") headers.set("content-type", "application/json");
  const res = await fetch(`/api/v1${path}`, { ...init, headers, credentials: "same-origin" });
  if (res.status === 401) {
    window.location.href = `/auth/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new ApiError("signed out", 401);
  }
  const body = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw new ApiError(body?.error ?? res.statusText, res.status, body?.details);
  return body as T;
}

export async function loadMe(): Promise<Me> {
  const me = await api<Me>("/me");
  csrf = me.csrf ?? "";
  return me;
}

export function uploadImage(file: File | Blob, filename: string) {
  return api<{ asset: Asset }>(`/assets?kind=image&filename=${encodeURIComponent(filename)}`, {
    method: "POST",
    body: file,
    headers: { "content-type": file.type || "application/octet-stream" },
  });
}

export function assetUrl(id: string) {
  return `/api/v1/assets/${encodeURIComponent(id)}/content`;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    const details = (error.details ?? [])
      .map((d) => (typeof d === "string" ? d : `${d.path ? `${d.path}: ` : ""}${d.message ?? ""}`))
      .filter(Boolean);
    return details.length ? `${error.message}: ${details.join("; ")}` : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

export function emptySpec(): PassSpec {
  return {
    style: "generic",
    organizationName: "",
    description: "",
    foregroundColor: "#f2f5ec",
    backgroundColor: "#112e3f",
    labelColor: "#a8ddd2",
    primaryFields: [{ label: "Name", value: "" }],
    secondaryFields: [],
    auxiliaryFields: [],
    headerFields: [],
    backFields: [],
    images: {},
  };
}
