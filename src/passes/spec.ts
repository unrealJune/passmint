import { z } from "zod";

/**
 * The "simple" pass description: everything a person or agent fills in field by field.
 * The server turns it into pass.json, resizes the images and signs it.
 * For anything this does not cover, use the stamp path with a hand-written pass.json.
 */

export const PASS_STYLES = [
  "generic",
  "storeCard",
  "eventTicket",
  "coupon",
  "boardingPass",
] as const;
export type PassStyle = (typeof PASS_STYLES)[number];

export const IMAGE_SLOTS = ["icon", "logo", "strip", "thumbnail", "background", "footer"] as const;
export type ImageSlot = (typeof IMAGE_SLOTS)[number];

/** Which optional images Apple renders for each style (icon is always required). */
export const SLOTS_BY_STYLE: Record<PassStyle, ImageSlot[]> = {
  generic: ["icon", "logo", "thumbnail"],
  storeCard: ["icon", "logo", "strip"],
  coupon: ["icon", "logo", "strip"],
  eventTicket: ["icon", "logo", "strip", "thumbnail", "background"],
  boardingPass: ["icon", "logo", "footer"],
};

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "use a hex color like #1a2b3c")
  .describe("Hex color, e.g. #1a2b3c");

const field = z.object({
  key: z
    .string()
    .regex(/^[A-Za-z0-9_.-]{1,64}$/)
    .optional()
    .describe("Unique key within the pass; generated from the label when omitted"),
  label: z.string().max(100).optional(),
  value: z.string().max(2000),
  textAlignment: z
    .enum(["left", "center", "right", "natural"])
    .optional()
    .describe("Not used on primary fields"),
  changeMessage: z.string().max(200).optional(),
});
export type FieldInput = z.infer<typeof field>;

const fields = (max: number, what: string) =>
  z.array(field).max(max).optional().describe(`${what}; at most ${max}`);

export const BARCODE_FORMATS = ["qr", "pdf417", "aztec", "code128"] as const;

export const passSpecSchema = z.object({
  style: z
    .enum(PASS_STYLES)
    .describe(
      "generic (memberships, IDs), storeCard (loyalty/gift cards), eventTicket, coupon, boardingPass",
    ),
  transitType: z
    .enum(["air", "boat", "bus", "train", "generic"])
    .optional()
    .describe("Required for boardingPass, ignored otherwise"),
  organizationName: z.string().min(1).max(100).describe("Shown on the lock screen and in Wallet"),
  description: z
    .string()
    .min(1)
    .max(200)
    .describe("Accessibility description of the pass, e.g. 'Climbing gym membership'"),
  logoText: z.string().max(60).optional().describe("Text shown beside the logo"),
  foregroundColor: hexColor.optional(),
  backgroundColor: hexColor.optional(),
  labelColor: hexColor.optional(),
  headerFields: fields(3, "Small fields at the top right, visible when stacked"),
  primaryFields: fields(3, "The most important information; boardingPass needs two (from, to)"),
  secondaryFields: fields(4, "Under the primary fields"),
  auxiliaryFields: fields(5, "Under the secondary fields"),
  backFields: fields(20, "On the back of the pass; values may contain URLs and phone numbers"),
  barcode: z
    .object({
      format: z.enum(BARCODE_FORMATS),
      message: z.string().min(1).max(2000).describe("The encoded payload"),
      altText: z.string().max(100).optional().describe("Human-readable text under the code"),
    })
    .optional(),
  locations: z
    .array(
      z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        relevantText: z.string().max(200).optional().describe("Lock-screen text near this spot"),
      }),
    )
    .max(10)
    .optional(),
  relevantDate: z.iso.datetime({ offset: true }).optional().describe("ISO 8601, e.g. event start"),
  expirationDate: z.iso.datetime({ offset: true }).optional(),
  sharingProhibited: z.boolean().optional(),
  serialNumber: z
    .string()
    .regex(/^[A-Za-z0-9_.-]{1,64}$/)
    .optional()
    .describe("Generated per mint when omitted"),
  images: z
    .object(
      Object.fromEntries(
        IMAGE_SLOTS.map((slot) => [slot, z.string().optional().describe(`Asset id for ${slot}`)]),
      ) as Record<ImageSlot, z.ZodOptional<z.ZodString>>,
    )
    .describe(
      "Asset ids of uploaded images. icon is required. Upload one large image per slot; the server makes @1x/@2x/@3x.",
    ),
});

export type PassSpec = z.infer<typeof passSpecSchema>;

export interface SpecProblem {
  path: string;
  message: string;
}

/** Checks the rules zod cannot express on its own. */
export function specProblems(spec: PassSpec): SpecProblem[] {
  const problems: SpecProblem[] = [];
  if (!spec.images.icon) problems.push({ path: "images.icon", message: "an icon is required" });
  const allowed = SLOTS_BY_STYLE[spec.style];
  for (const slot of IMAGE_SLOTS) {
    if (spec.images[slot] && !allowed.includes(slot)) {
      problems.push({
        path: `images.${slot}`,
        message: `${spec.style} passes do not show a ${slot} image (allowed: ${allowed.join(", ")})`,
      });
    }
  }
  if (
    spec.style === "eventTicket" &&
    spec.images.strip &&
    (spec.images.background || spec.images.thumbnail)
  ) {
    problems.push({
      path: "images.strip",
      message: "eventTicket can use a strip image or background/thumbnail, not both",
    });
  }
  if (spec.style === "boardingPass" && !spec.transitType) {
    problems.push({ path: "transitType", message: "boardingPass needs a transitType" });
  }
  const keys = new Set<string>();
  for (const section of [
    "headerFields",
    "primaryFields",
    "secondaryFields",
    "auxiliaryFields",
    "backFields",
  ] as const) {
    for (const [i, f] of (spec[section] ?? []).entries()) {
      const key = fieldKey(f, section, i);
      if (keys.has(key))
        problems.push({ path: `${section}[${i}].key`, message: `duplicate field key ${key}` });
      keys.add(key);
    }
  }
  return problems;
}

export function fieldKey(f: FieldInput, section: string, index: number): string {
  if (f.key) return f.key;
  const slug = (f.label ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);
  return `${section.replace("Fields", "")}_${slug || index}`;
}

const BARCODE_FORMAT_NAMES: Record<(typeof BARCODE_FORMATS)[number], string> = {
  qr: "PKBarcodeFormatQR",
  pdf417: "PKBarcodeFormatPDF417",
  aztec: "PKBarcodeFormatAztec",
  code128: "PKBarcodeFormatCode128",
};

function rgb(hex: string | undefined): string | undefined {
  if (!hex) return undefined;
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** Builds pass.json (without signing identifiers, which the signer adds). */
export function specToPassJson(spec: PassSpec, serialNumber: string): Record<string, unknown> {
  const section = (
    name: "headerFields" | "primaryFields" | "secondaryFields" | "auxiliaryFields" | "backFields",
  ) =>
    (spec[name] ?? []).map((f, i) => {
      const out: Record<string, unknown> = { key: fieldKey(f, name, i), value: f.value };
      if (f.label) out.label = f.label;
      if (f.textAlignment && name !== "primaryFields") {
        out.textAlignment = `PKTextAlignment${f.textAlignment[0]?.toUpperCase()}${f.textAlignment.slice(1)}`;
      }
      if (f.changeMessage) out.changeMessage = f.changeMessage;
      return out;
    });

  const structure: Record<string, unknown> = {
    headerFields: section("headerFields"),
    primaryFields: section("primaryFields"),
    secondaryFields: section("secondaryFields"),
    auxiliaryFields: section("auxiliaryFields"),
    backFields: section("backFields"),
  };
  if (spec.style === "boardingPass") {
    structure.transitType = `PKTransitType${spec.transitType === "generic" ? "Generic" : spec.transitType?.[0]?.toUpperCase() + (spec.transitType?.slice(1) ?? "")}`;
  }

  const json: Record<string, unknown> = {
    formatVersion: 1,
    serialNumber,
    organizationName: spec.organizationName,
    description: spec.description,
    [spec.style]: structure,
  };
  if (spec.logoText) json.logoText = spec.logoText;
  if (spec.foregroundColor) json.foregroundColor = rgb(spec.foregroundColor);
  if (spec.backgroundColor) json.backgroundColor = rgb(spec.backgroundColor);
  if (spec.labelColor) json.labelColor = rgb(spec.labelColor);
  if (spec.barcode) {
    const barcode = {
      format: BARCODE_FORMAT_NAMES[spec.barcode.format],
      message: spec.barcode.message,
      messageEncoding: "iso-8859-1",
      ...(spec.barcode.altText ? { altText: spec.barcode.altText } : {}),
    };
    json.barcodes = [barcode];
    // iOS 8 and older read only the singular key, which cannot hold code128.
    if (spec.barcode.format !== "code128") json.barcode = barcode;
  }
  if (spec.locations?.length) json.locations = spec.locations;
  if (spec.relevantDate) json.relevantDate = spec.relevantDate;
  if (spec.expirationDate) json.expirationDate = spec.expirationDate;
  if (spec.sharingProhibited) json.sharingProhibited = true;
  return json;
}
