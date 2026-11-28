/**
 * Renders the PWA icons from web/public/icons/icon.svg. Run after changing the SVG:
 *   npx tsx scripts/make-icons.ts
 */
import { readFileSync } from "node:fs";
import sharp from "sharp";

const dir = new URL("../web/public/icons/", import.meta.url);
const svg = readFileSync(new URL("icon.svg", dir));

// The artwork already keeps its content inside the maskable safe zone (the middle 80%).
const outputs: [string, number][] = [
  ["icon-192.png", 192],
  ["icon-512.png", 512],
  ["maskable-512.png", 512],
  ["apple-touch-icon.png", 180],
];

for (const [name, size] of outputs) {
  await sharp(svg, { density: 300 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(new URL(name, dir).pathname);
  console.log(`wrote ${name}`);
}
