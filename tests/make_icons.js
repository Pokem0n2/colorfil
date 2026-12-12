// 生成安卓 API 21-25 用的旧版启动图标（PNG，圆角底 + 吸管）。
// API 26+ 走 apk/res/mipmap-anydpi-v26 的自适应矢量图标，不需要 PNG。
// 做法：Chromium 渲染一张 768px 透明底大图，再用 PIL LANCZOS 缩到各密度（过采样抗锯齿）。
// 用法：node tests/make_icons.js   （需要 /tmp/node_modules/playwright 与 chromium-browser）
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('/tmp/node_modules/playwright');

const HERE = __dirname;
const RES = path.join(HERE, '..', 'apk', 'res');
const BIG = 768;   // 192px @xxxhdpi 的 4 倍
const SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };

const PIPETTE = [
  'm12 9-8.414 8.414A2 2 0 0 0 3 18.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 3.828 21h1.344a2 2 0 0 0 1.414-.586L15 12',
  'm18 9 .4.4a1 1 0 1 1-3 3l-3.8-3.8a1 1 0 1 1 3-3l.4.4 3.4-3.4a1 1 0 1 1 3 3z',
  'm2 22 .414-.414'
].map(d => `<path d="${d}"/>`).join('');

// 旧版图标不套遮罩：圆角底占满，吸管占 76%，四周留 12%
const inner = BIG * 0.76, off = BIG * 0.12;
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent}
#ic{position:relative;width:${BIG}px;height:${BIG}px;background:#F5EDDF;border-radius:${Math.round(BIG * 0.14)}px}
svg{position:absolute;left:${off}px;top:${off}px;width:${inner}px;height:${inner}px}
</style></head><body><div id="ic">
<svg viewBox="0 0 24 24" fill="none" stroke="#B45309" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PIPETTE}</svg>
</div></body></html>`;

(async () => {
  fs.mkdirSync(path.join(HERE, 'tmp'), { recursive: true });
  const bigPng = path.join(HERE, 'tmp', 'icon-768.png');
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox', '--disable-gpu'],
    pipe: true
  });
  const ctx = await browser.newContext({ viewport: { width: BIG, height: BIG }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.setContent(html);
  await p.screenshot({ path: bigPng, omitBackground: true, clip: { x: 0, y: 0, width: BIG, height: BIG }, timeout: 60000 });
  await browser.close();

  const py = `
from PIL import Image
im = Image.open(${JSON.stringify(bigPng)}).convert('RGBA')
sizes = ${JSON.stringify(SIZES)}
import os
for dpi, n in sizes.items():
    d = os.path.join(${JSON.stringify(RES)}, 'mipmap-' + dpi)
    os.makedirs(d, exist_ok=True)
    out = os.path.join(d, 'ic_launcher.png')
    im.resize((n, n), Image.LANCZOS).save(out, optimize=True)
    print('icon', dpi, n, os.path.getsize(out))
a = im.getpixel((2, 2))
assert a[3] == 0, a            # 圆角外是透明
c = im.getpixel((384, 384))
assert abs(c[0]-0xF5) <= 2 and abs(c[1]-0xED) <= 2 and abs(c[2]-0xDF) <= 2, c   # 底色
print('alpha corner + bg color OK', a, c)
`;
  console.log(execFileSync('/home/spark/comfyui-env/bin/python3', ['-c', py]).toString());
})().catch(e => { console.error(e); process.exit(1); });
