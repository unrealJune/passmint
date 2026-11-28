import sharp, { type Metadata } from "sharp";
import type { ImageSlot, PassStyle } from "./spec.js";

interface SlotSize {
  width: number;
  height: number;
  /** cover crops to fill the box exactly; inside keeps the whole image within it. */
  fit: "cover" | "inside";
}

/** Point sizes from Apple's Wallet design guidelines. Rendered at @1x, @2x and @3x. */
export function slotSize(slot: ImageSlot, style: PassStyle): SlotSize {
  switch (slot) {
    case "icon":
      return { width: 29, height: 29, fit: "cover" };
    case "logo":
      return { width: 160, height: 50, fit: "inside" };
    case "strip":
      if (style === "eventTicket") return { width: 375, height: 98, fit: "cover" };
      if (style === "coupon" || style === "storeCard")
        return { width: 375, height: 144, fit: "cover" };
      return { width: 375, height: 123, fit: "cover" };
    case "thumbnail":
      return { width: 90, height: 90, fit: "inside" };
    case "background":
      return { width: 180, height: 220, fit: "cover" };
    case "footer":
      return { width: 286, height: 15, fit: "inside" };
  }
}

export interface ImageInfo {
  width: number;
  height: number;
  format: string;
}

const ACCEPTED = new Set(["png", "jpeg", "webp", "gif", "avif", "heif", "tiff", "svg"]);

/** Reads an upload's dimensions; throws a readable error for anything that is not an image. */
export async function inspectImage(data: Buffer): Promise<ImageInfo> {
  let meta: Metadata;
  try {
    meta = await sharp(data, { limitInputPixels: 64_000_000 }).metadata();
  } catch {
    throw new Error("not a readable image (use PNG, JPEG, WebP, HEIC or SVG)");
  }
  if (!meta.format || !ACCEPTED.has(meta.format) || !meta.width || !meta.height) {
    throw new Error(`unsupported image format ${meta.format ?? "unknown"}`);
  }
  return { width: meta.width, height: meta.height, format: meta.format };
}

/** Produces slot.png, slot@2x.png and slot@3x.png for the pass bundle. */
export async function renderSlot(
  slot: ImageSlot,
  style: PassStyle,
  source: Buffer,
): Promise<Record<string, Buffer>> {
  const size = slotSize(slot, style);
  const out: Record<string, Buffer> = {};
  for (const scale of [1, 2, 3]) {
    const name = scale === 1 ? `${slot}.png` : `${slot}@${scale}x.png`;
    out[name] = await sharp(source, { limitInputPixels: 64_000_000 })
      .rotate()
      .resize({
        width: size.width * scale,
        height: size.height * scale,
        fit: size.fit,
        withoutEnlargement: size.fit === "inside",
      })
      .png({ compressionLevel: 9 })
      .toBuffer();
  }
  return out;
}
