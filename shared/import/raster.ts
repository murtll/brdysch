// Reads pixel dimensions straight from PNG / JPEG / GIF / WebP headers. Pure, no DOM.

export interface ImageDimensions {
  width: number;
  height: number;
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}
function u16le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}
function u32be(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) << 24) |
    ((bytes[offset + 1] ?? 0) << 16) |
    ((bytes[offset + 2] ?? 0) << 8) |
    (bytes[offset + 3] ?? 0)
  ) >>> 0;
}
function u24le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && offset + i < bytes.length; i += 1) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
}

function pngSize(b: Uint8Array): ImageDimensions | null {
  if (b.length < 24 || (b[0] ?? 0) !== 0x89 || ascii(b, 1, 3) !== "PNG") return null;
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

function gifSize(b: Uint8Array): ImageDimensions | null {
  if (b.length < 10 || ascii(b, 0, 4) !== "GIF8") return null;
  return { width: u16le(b, 6), height: u16le(b, 8) };
}

function jpegSize(b: Uint8Array): ImageDimensions | null {
  if (b.length < 4 || (b[0] ?? 0) !== 0xff || (b[1] ?? 0) !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < b.length) {
    if ((b[offset] ?? 0) !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = b[offset + 1] ?? 0;
    while (marker === 0xff && offset + 2 < b.length) {
      offset += 1;
      marker = b[offset + 1] ?? 0;
    }
    offset += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > b.length) break;
    const length = u16be(b, offset);
    if (length < 2) break;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (offset + 7 >= b.length) break;
      return { height: u16be(b, offset + 3), width: u16be(b, offset + 5) };
    }
    offset += length;
  }
  return null;
}

function webpSize(b: Uint8Array): ImageDimensions | null {
  if (b.length < 30 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8X") {
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  if (chunk === "VP8 ") {
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

export function imageSize(bytes: Uint8Array): ImageDimensions | null {
  const size = pngSize(bytes) ?? gifSize(bytes) ?? jpegSize(bytes) ?? webpSize(bytes);
  if (!size || size.width <= 0 || size.height <= 0) return null;
  return size;
}

export function base64ToBytes(base64: string): Uint8Array | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** Splits a data URL into its mime type, base64 payload and decoded bytes. */
export function parseDataUrl(
  dataUrl: string,
): { mime: string; base64: string; bytes: Uint8Array } | null {
  if (!dataUrl.startsWith("data:")) return null;
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return null;
  const header = dataUrl.slice(5, comma);
  const payload = dataUrl.slice(comma + 1);
  if (!header.toLowerCase().includes(";base64")) return null;
  const mime = (header.split(";")[0] ?? "").trim().toLowerCase();
  if (mime.length === 0) return null;
  const bytes = base64ToBytes(payload.replace(/\s+/g, ""));
  if (bytes === null || bytes.length === 0) return null;
  return { mime, base64: payload.replace(/\s+/g, ""), bytes };
}
