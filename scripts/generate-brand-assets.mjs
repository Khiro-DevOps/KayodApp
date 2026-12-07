import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "public/images/kayod-logo-source.png");

function createIcoFromPngs(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const headerSize = 6 + count * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  let offset = headerSize;
  const parts = [header];

  for (let i = 0; i < count; i++) {
    const { size, buffer } = pngBuffersWithSizes[i];
    const entryOffset = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entryOffset + 0);
    header.writeUInt8(size >= 256 ? 0 : size, entryOffset + 1);
    header.writeUInt8(0, entryOffset + 2);
    header.writeUInt8(0, entryOffset + 3);
    header.writeUInt16LE(1, entryOffset + 4);
    header.writeUInt16LE(32, entryOffset + 6);
    header.writeUInt32LE(buffer.length, entryOffset + 8);
    header.writeUInt32LE(offset, entryOffset + 12);
    offset += buffer.length;
    parts.push(buffer);
  }

  return Buffer.concat(parts);
}

async function main() {
  const { data, info } = await sharp(SRC)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = info;
  const bgR = data[0];
  const bgG = data[1];
  const bgB = data[2];

  const visited = new Uint8Array(width * height);
  const isExterior = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const colorDist = (idx) => {
    const p = idx * 4;
    const dr = data[p] - bgR;
    const dg = data[p + 1] - bgG;
    const db = data[p + 2] - bgB;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  const pushIfBg = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = y * width + x;
    if (visited[idx]) return;
    visited[idx] = 1;
    if (colorDist(idx) <= 55) {
      isExterior[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushIfBg(0, y);
    pushIfBg(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;
    pushIfBg(x + 1, y);
    pushIfBg(x - 1, y);
    pushIfBg(x, y + 1);
    pushIfBg(x, y - 1);
  }

  const transparent = Buffer.from(data);
  const whiteVariant = Buffer.from(data);
  let minX = width, minY = height, maxX = 0, maxY = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 4;
      if (isExterior[idx]) {
        transparent[p + 3] = 0;
        whiteVariant[p + 3] = 0;
      } else {
        const dist = colorDist(idx);
        if (dist < 90) {
          const alpha = Math.max(0, Math.min(255, Math.round(((dist - 40) / 50) * 255)));
          transparent[p + 3] = alpha;
          whiteVariant[p + 3] = alpha;
        }
        if (transparent[p + 3] > 20) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        if (lum < 140) {
          whiteVariant[p] = 255;
          whiteVariant[p + 1] = 255;
          whiteVariant[p + 2] = 255;
        } else {
          whiteVariant[p] = 200;
          whiteVariant[p + 1] = 196;
          whiteVariant[p + 2] = 240;
        }
      }
    }
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  console.log("Tight mark bounds:", { minX, minY, maxX, maxY, cropW, cropH });

  const croppedTransparent = await sharp(transparent, {
    raw: { width, height, channels: 4 },
  })
    .extract({ left: minX, top: minY, width: cropW, height: cropH })
    .extend({
      top: 16,
      bottom: 16,
      left: 16,
      right: 16,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  await sharp(croppedTransparent).toFile(path.join(ROOT, "public/images/kayod-logo.png"));

  const croppedWhite = await sharp(whiteVariant, {
    raw: { width, height, channels: 4 },
  })
    .extract({ left: minX, top: minY, width: cropW, height: cropH })
    .extend({
      top: 16,
      bottom: 16,
      left: 16,
      right: 16,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  await sharp(croppedWhite).toFile(path.join(ROOT, "public/images/kayod-logo-white.png"));

  async function renderSquareIcon(size, opaqueWhite = false) {
    const innerSize = Math.round(size * (opaqueWhite ? 0.78 : 0.88));
    const resizedMark = await sharp(croppedTransparent)
      .resize(innerSize, innerSize, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .toBuffer();

    return sharp({
      create: {
        width: size,
        height: size,
        channels: 4,
        background: opaqueWhite
          ? { r: 255, g: 255, b: 255, alpha: 1 }
          : { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([{ input: resizedMark, gravity: "center" }])
      .png()
      .toBuffer();
  }

  fs.mkdirSync(path.join(ROOT, "public/icons"), { recursive: true });

  const icon512 = await renderSquareIcon(512, false);
  const icon192 = await renderSquareIcon(192, false);
  const icon180 = await renderSquareIcon(180, true);
  const icon48 = await renderSquareIcon(48, false);
  const icon32 = await renderSquareIcon(32, false);
  const icon16 = await renderSquareIcon(16, false);

  fs.writeFileSync(path.join(ROOT, "app/icon.png"), icon512);
  fs.writeFileSync(path.join(ROOT, "app/apple-icon.png"), icon180);
  fs.writeFileSync(path.join(ROOT, "public/apple-touch-icon.png"), icon180);
  fs.writeFileSync(path.join(ROOT, "public/icons/icon-192x192.png"), icon192);
  fs.writeFileSync(path.join(ROOT, "public/icons/icon-512x512.png"), icon512);

  const icoBuffer = createIcoFromPngs([
    { size: 16, buffer: icon16 },
    { size: 32, buffer: icon32 },
    { size: 48, buffer: icon48 },
  ]);
  fs.writeFileSync(path.join(ROOT, "public/favicon.ico"), icoBuffer);

  const oldAppFavicon = path.join(ROOT, "app/favicon.ico");
  if (fs.existsSync(oldAppFavicon)) {
    fs.unlinkSync(oldAppFavicon);
    console.log("Removed old app/favicon.ico");
  }

  console.log("All brand icons and transparent logos generated successfully!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
