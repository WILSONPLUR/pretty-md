import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const canonicalSvgPath = resolve(root, 'assets/logo.svg');
const logoPngPath = resolve(root, 'assets/logo.png');
const mcpIconPath = resolve(root, 'assets/logo-icon.png');

const svgBuffer = await readFile(canonicalSvgPath);

// Render the canonical 512x512 SVG proportionally with no cropping,
// recoloring, or border additions, then derive the 64x64 MCP icon from it.
const png512 = await sharp(svgBuffer, { density: 72 })
  .resize(512, 512, { fit: 'contain' })
  .png({ compressionLevel: 9, palette: false })
  .toBuffer();

const png64 = await sharp(png512)
  .resize(64, 64, { kernel: 'lanczos3', fit: 'contain' })
  .png({ compressionLevel: 9, palette: false })
  .toBuffer();

await Promise.all([
  writeFile(logoPngPath, png512),
  writeFile(mcpIconPath, png64),
]);

console.log(`Exported assets/logo.png (512x512, ${png512.byteLength} bytes) and assets/logo-icon.png (64x64, ${png64.byteLength} bytes) from assets/logo.svg.`);
