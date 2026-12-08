// Encodes and decodes Walzer source code in URL hashes so a song can be shared or linked
// from any chat or document without a server.
//
// Two hash prefixes are accepted on read:
//   #z=<base64url>   deflate-raw compressed UTF-8 (produced by encodeShareHash)
//   #code=<text>     percent-encoded UTF-8 (writable without encoding tools)

/** Largest decoded source accepted from a URL hash (bytes). */
export const MAX_SHARE_BYTES = 64 * 1024;

const HASH_PATTERN = /^#?(z|code)=([\s\S]+)$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** True when `hash` carries a shared composition (`#z=` or `#code=`). */
export function hasShareHash(hash: string): boolean {
  return HASH_PATTERN.test(hash);
}

/** Encodes source code into a compact `#z=<base64url>` hash. */
export async function encodeShareHash(source: string): Promise<string> {
  const bytes = encoder.encode(source);
  if (bytes.byteLength > MAX_SHARE_BYTES)
    throw new Error("Composition is too large for a share link.");
  const compressed = await compressRaw(bytes);
  return `#z=${toBase64Url(compressed)}`;
}

/**
 * Decodes a shared composition from `hash`. Returns `undefined` when the hash does not
 * carry one, and throws when a `#z=` or `#code=` payload is malformed or oversized.
 */
export async function decodeShareHash(
  hash: string,
): Promise<string | undefined> {
  const match = HASH_PATTERN.exec(hash);
  if (!match) return undefined;
  const [, kind, payload] = match;
  if (kind === "code") {
    let text: string;
    try {
      text = decodeURIComponent(payload!);
    } catch {
      throw new Error("Share link has invalid URL encoding.");
    }
    if (encoder.encode(text).byteLength > MAX_SHARE_BYTES)
      throw new Error("Share link composition is too large.");
    return text;
  }
  const raw = fromBase64Url(payload!);
  const inflated = await decompressRaw(raw, MAX_SHARE_BYTES);
  return decodeUtf8(inflated);
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes);
  } catch {
    throw new Error("Share link does not contain valid UTF-8 text.");
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++)
    binary += String.fromCharCode(bytes[i]!);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const clean = text.trim();
  if (!clean || !BASE64URL_PATTERN.test(clean))
    throw new Error("Share link is not valid base64url.");
  const padded =
    clean.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (clean.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("Share link is not valid base64url.");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function compressRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const write = writer.write(bytes as BufferSource).then(() => writer.close());
  const read = readBounded(stream.readable, MAX_SHARE_BYTES * 2);
  const [out] = await Promise.all([read, write]);
  return out;
}

async function decompressRaw(
  bytes: Uint8Array,
  limit: number,
): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const write = writer
    .write(bytes as BufferSource)
    .then(() => writer.close())
    .catch(() => {});
  try {
    const out = await readBounded(stream.readable, limit);
    await write;
    return out;
  } catch (error) {
    if (error instanceof Error && error.message.includes("too large"))
      throw error;
    throw new Error("Share link could not be decompressed.");
  }
}

async function readBounded(
  readable: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array> {
  const reader = readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("Share link composition is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}
