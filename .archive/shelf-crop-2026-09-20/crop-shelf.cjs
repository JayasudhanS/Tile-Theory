const sharp = require('sharp');
const src = 'D:/Hybrid APP/.archive/shelf-crop-2026-09-20/shelf-wood-original.webp';
const dst = 'D:/Hybrid APP/frontend/src/assets/scene/shelf-wood.webp';

(async () => {
  const meta = await sharp(src).metadata();
  console.log('source:', meta.width + 'x' + meta.height);
  const top = 308, height = 220;
  await sharp(src)
    .extract({ left: 0, top, width: meta.width, height })
    .webp({ quality: 90 })
    .toFile(dst);
  const out = await sharp(dst).metadata();
  console.log('cropped:', out.width + 'x' + out.height);
})();
