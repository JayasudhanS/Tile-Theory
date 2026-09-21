const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

const IMG = 'D:/Hybrid APP/Images';
const OUT = 'D:/Hybrid APP/frontend/src/assets/scene';

async function keyImage(src, dst, opts = {}) {
  const img = sharp(src).ensureAlpha();
  const meta = await sharp(src).metadata();
  const width = meta.width, height = meta.height;
  const channels = 4;
  const px = await img.raw().toBuffer();

  for (let i = 0; i < width * height; i++) {
    const off = i * channels;
    const r = px[off], g = px[off+1], b = px[off+2];

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const lum = (r + g + b) / 3;

    const isBlack = lum < 15;
    const isCheckerboard = sat < 0.08 && (
      (lum > 180 && lum < 210) ||
      (lum > 140 && lum < 175)
    );

    if (isBlack || isCheckerboard) {
      px[off + 3] = 0;
    }
  }

  let pipeline = sharp(px, { raw: { width, height, channels } });
  if (opts.width) pipeline = pipeline.resize(opts.width);
  await pipeline.webp({ quality: opts.quality || 85 }).toFile(dst);

  const stat = fs.statSync(dst);
  console.log(`  ${path.basename(dst)}: ${(stat.size/1024).toFixed(1)} KB`);
}

async function convertImage(src, dst, opts = {}) {
  let pipeline = sharp(src);
  if (opts.width) pipeline = pipeline.resize(opts.width);
  await pipeline.webp({ quality: opts.quality || 82 }).toFile(dst);

  const stat = fs.statSync(dst);
  console.log(`  ${path.basename(dst)}: ${(stat.size/1024).toFixed(1)} KB`);
}

async function main() {
  console.log('Processing logos...');
  for (let i = 1; i <= 6; i++) {
    await keyImage(
      path.join(IMG, `logo ${i}.png`),
      path.join(OUT, `logo-${i}.webp`),
      { width: 400, quality: 85 }
    );
  }

  console.log('\nProcessing wooden shelf...');
  await keyImage(
    path.join(IMG, 'wooden shelf.png'),
    path.join(OUT, 'shelf-wood.webp'),
    { quality: 88 }
  );

  console.log('\nProcessing ttcollection background...');
  await convertImage(
    path.join(IMG, 'ttcollection background image.png'),
    path.join(OUT, 'wall-ttcollection.webp'),
    { quality: 82 }
  );

  console.log('\nDone!');
}

main().catch(e => { console.error(e); process.exit(1); });
