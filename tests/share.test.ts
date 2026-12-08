import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SHARE_BYTES,
  decodeShareHash,
  encodeShareHash,
  hasShareHash,
} from "../src/ui/share.ts";

const sample = `// Midnight terrace — 4 bars
setcpm(112 / 4);
const changes = "<Cm7 Ab^7 Fm7 G7>";
kick: s("bd*4").gain(0.8);
keys: chord(changes).voicing().s("keys").gain(0.06).room(0.3);
song({ title: "Midnight terrace", bars: 4 });
`;

test("encodes and decodes a compressed #z= link with Unicode", async () => {
  const hash = await encodeShareHash(sample);
  const rawBase64Length = Buffer.from(sample, "utf8").toString(
    "base64url",
  ).length;
  assert.match(hash, /^#z=[A-Za-z0-9_-]+$/);
  assert.ok(hasShareHash(hash));
  assert.ok(hash.length < rawBase64Length);
  assert.equal(await decodeShareHash(hash), sample);
});

test("decodes #code= percent-encoded payloads", async () => {
  const code = encodeURIComponent(sample);
  assert.equal(await decodeShareHash(`#code=${code}`), sample);
  assert.equal(await decodeShareHash(`code=${code}`), sample);
});

test("ignores empty or unrelated hashes", async () => {
  for (const hash of ["", "#", "#section", "#z=", "#code="]) {
    assert.equal(hasShareHash(hash), false, hash);
    assert.equal(await decodeShareHash(hash), undefined, hash);
  }
});

test("rejects malformed payloads and oversized inputs", async () => {
  await assert.rejects(() => decodeShareHash("#z=not valid!"), /base64url/);
  await assert.rejects(() => decodeShareHash("#z=AAAA"), /decompressed/);
  await assert.rejects(() => decodeShareHash("#code=%E0%A4%A"), /URL encoding/);

  const huge = "a".repeat(MAX_SHARE_BYTES + 1);
  await assert.rejects(() => encodeShareHash(huge), /too large/);

  // Highly compressible payload exceeding MAX_SHARE_BYTES must be rejected on inflate.
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const write = writer
    .write(new TextEncoder().encode(huge))
    .then(() => writer.close());
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  await write;
  const compressed = Buffer.concat(chunks).toString("base64url");
  await assert.rejects(() => decodeShareHash(`#z=${compressed}`), /too large/);
});
