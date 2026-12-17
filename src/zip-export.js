import { zipSync, strToU8 } from 'fflate';

export function buildZipArchive(filename, markdown, assets, decodeBase64) {
  const files = { [filename]: strToU8(markdown) };
  for (const [path, asset] of Object.entries(assets)) {
    if (markdown.includes(path)) {
      files[path] = Uint8Array.from(decodeBase64(asset.data), (char) => char.charCodeAt(0));
    }
  }
  return zipSync(files);
}
