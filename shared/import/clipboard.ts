// Miro and UniDraw both copy boards as HTML carrying an obfuscated base64 JSON payload:
// a marker, base64, then every byte shifted by a fixed offset. Pure, no DOM.

import { decodeEntities } from "./entities";

export interface DecodedClipboard {
  payload: unknown;
  /** The additive byte shift that produced valid JSON (Miro: 197, UniDraw: 59). */
  shift: number;
}

function strictBase64Decode(raw: string): Uint8Array | null {
  const cleaned = raw.replace(/\s+/g, "");
  if (cleaned.length === 0 || !/^[A-Za-z0-9+/]+=*$/.test(cleaned)) return null;
  const unpadded = cleaned.replace(/=+$/, "");
  const padded = unpadded + "=".repeat((4 - (unpadded.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function shifted(bytes: Uint8Array, shift: number): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[i] = ((bytes[i] ?? 0) + shift) & 0xff;
  return out;
}

function tryParseJson(bytes: Uint8Array): unknown {
  try {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Extracts the payload between `<--(marker)...(/marker)-->`. Entity-encoded HTML is decoded first,
 * and a truncated payload (missing the closing marker) still yields whatever base64 is present.
 */
export function extractClipboardPayload(source: string, marker: string): string | null {
  const decoded = decodeEntities(source);
  const open = `<--(${marker})`;
  const start = decoded.indexOf(open);
  if (start === -1) {
    // Some copies place the base64 right after the marker without the opening comment dashes.
    const bare = decoded.indexOf(`(${marker})`);
    if (bare === -1) return null;
    const rest = decoded.slice(bare + marker.length + 2);
    return rest.split(`(/${marker})`)[0]?.replace(/-->/g, "").trim() ?? null;
  }
  const afterOpen = decoded.slice(start + open.length);
  const close = afterOpen.indexOf(`(/${marker})`);
  const body = close === -1 ? afterOpen : afterOpen.slice(0, close);
  return body.replace(/-->/g, "").trim();
}

/** Decodes a clipboard payload; the encoder added `step`, so decoding adds `256 - step` to every byte. */
export function decodeClipboardPayload(
  base64: string,
  expectedShift: number,
  isValid: (value: unknown) => boolean,
): DecodedClipboard | null {
  const bytes = strictBase64Decode(base64);
  if (bytes === null) return null;
  const candidates = [expectedShift, ...Array.from({ length: 256 }, (_, i) => i).filter((i) => i !== expectedShift)];
  for (const shift of candidates) {
    const payload = tryParseJson(shifted(bytes, shift));
    if (payload !== null && isValid(payload)) return { payload, shift };
  }
  return null;
}
