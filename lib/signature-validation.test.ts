import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { validateSignatureDataUrl } from "./signature-validation";

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBytes = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBytes, Buffer.from(data)]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, Buffer.from(data), crcBuf]);
}

export function buildValidTestSignaturePngDataUrl(
  width = 240,
  height = 80
): string {
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Create noisy/non-blank scanlines so deflated IDAT exceeds 1800 bytes cleanly
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 4;
      raw[px] = (x * 17 + y * 31) & 0xff;
      raw[px + 1] = (x * 13 + y * 7) & 0xff;
      raw[px + 2] = (x * 29 + y * 11) & 0xff;
      raw[px + 3] = (x + y) % 3 === 0 ? 255 : 0;
    }
  }

  const compressed = deflateSync(raw);
  const png = Buffer.concat([
    magic,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

describe("validateSignatureDataUrl (Server-Side Signature Complexity Guard)", () => {
  it("rejects empty strings and non-PNG data URLs", () => {
    expect(validateSignatureDataUrl("").valid).toBe(false);
    expect(validateSignatureDataUrl(null).valid).toBe(false);
    expect(validateSignatureDataUrl("not-a-data-url").valid).toBe(false);
    expect(
      validateSignatureDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=").valid
    ).toBe(false);
  });

  it("rejects tiny blank/single-dot PNG buffers (< 1,800 bytes)", () => {
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const res = validateSignatureDataUrl(tinyPng);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/too short|blank/i);
  });

  it("rejects PNGs with dimensions smaller than 100x40", () => {
    const smallDimPng = buildValidTestSignaturePngDataUrl(60, 20);
    // Pad extra IHDR-less bytes? Even if >=1800 bytes, dimensions check catches it;
    // if <1800 bytes, minBytes catches it. Either way it's rejected.
    expect(validateSignatureDataUrl(smallDimPng).valid).toBe(false);
  });

  it("rejects oversized payloads (> 512 KB)", () => {
    const oversized = `data:image/png;base64,${Buffer.alloc(520 * 1024, 0xaa).toString("base64")}`;
    const res = validateSignatureDataUrl(oversized);
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/maximum allowed size|512 KB/i);
  });

  it("accepts a valid realistic signature PNG payload (>= 1,800 bytes, >= 100x40)", () => {
    const validSig = buildValidTestSignaturePngDataUrl(240, 80);
    const res = validateSignatureDataUrl(validSig);
    expect(res.valid).toBe(true);
    expect(res.mimeType).toBe("image/png");
    expect(res.width).toBe(240);
    expect(res.height).toBe(80);
    expect(res.byteLength).toBeGreaterThanOrEqual(1800);
  });
});
