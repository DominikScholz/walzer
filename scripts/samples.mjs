// Original synthesized samples. No downloaded sound banks or third-party recordings.
import { mkdirSync, writeFileSync } from "node:fs";
const sr = 24000;
let seed = 21973;
const noise = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return ((seed >>> 0) / 4294967296) * 2 - 1;
};
const samples = {
  rim: [
    0.13,
    (t) =>
      (Math.sin(2 * Math.PI * 810 * t) * 0.7 +
        Math.sin(2 * Math.PI * 1710 * t) * 0.3) *
      Math.exp(-t * 65),
  ],
  shaker: [0.22, (t) => noise() * Math.exp(-t * 32) * Math.min(1, t * 500)],
  glass: [
    1.6,
    (t) =>
      (Math.sin(2 * Math.PI * 261.6256 * t) * 0.5 +
        Math.sin(2 * Math.PI * 261.6256 * 2.76 * t) * 0.25 +
        Math.sin(2 * Math.PI * 261.6256 * 5.4 * t) * 0.12) *
      Math.exp(-t * 3.2) *
      Math.min(1, t * 500),
  ],
  kalimba: [
    1.1,
    (t) =>
      (Math.sin(2 * Math.PI * 261.6256 * t) * 0.6 +
        Math.sin(2 * Math.PI * 523.2512 * t) * 0.22 * Math.exp(-t * 10) +
        noise() * 0.04 * Math.exp(-t * 90)) *
      Math.exp(-t * 4.8) *
      Math.min(1, t * 800),
  ],
};
mkdirSync("public/audio", { recursive: true });
for (const [id, [seconds, fn]] of Object.entries(samples)) {
  const length = Math.ceil(sr * seconds),
    bytes = length * 2,
    out = Buffer.alloc(44 + bytes);
  out.write("RIFF");
  out.writeUInt32LE(36 + bytes, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sr, 24);
  out.writeUInt32LE(sr * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(bytes, 40);
  for (let i = 0; i < length; i++)
    out.writeInt16LE(
      Math.round(Math.max(-1, Math.min(1, fn(i / sr))) * 30000),
      44 + i * 2,
    );
  writeFileSync(`public/audio/${id}.wav`, out);
  console.log(`${id}: ${length} samples`);
}
