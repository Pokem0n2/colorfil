// 从 colorfil.html 抽出「取色替换核」原样执行，校验色差度量与替换公式的数值行为。
// 用法：node tests/metric.js
'use strict';
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(process.env.CF_HTML || path.join(__dirname, '..', 'colorfil.html'), 'utf8');   // CF_HTML：指向别处的副本（如并入 Tookies 后）
const begin = html.indexOf('/*== kernels');
const end = html.indexOf('/* ---------- 小工具 ---------- */');
if (begin < 0 || end < 0 || end <= begin) throw new Error('没找到核代码段的起止标记');

const K = new Function(html.slice(begin, end) + [
  ';return { colorDistance: colorDistance, sampleOf: sampleOf, distanceRGB: distanceRGB,',
  '  maskOf: maskOf, bandOf: bandOf, dmaxOf: dmaxOf, makeXfer: makeXfer, ycutPass: ycutPass, ycutStrength: ycutStrength, whitePointOf: whitePointOf, fillDist: fillDist, blendPass: blendPass, D_MAX: D_MAX, DEFAULT_TOL: DEFAULT_TOL };'
].join(' '))();

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? '  ' + detail : '')); }
}

const T30 = K.dmaxOf(K.DEFAULT_TOL);   // 默认容差对应的色差阈值
const tolOf = d => Math.round(d / K.D_MAX * 1000) / 10;   // 把色差换算成「至少需要多大容差」

// ---------- 1. 色差：红衣服样本 ----------
console.log('--- 色差（样本 = 红衣服中间调 (200,30,30)，默认容差 ' + K.DEFAULT_TOL + ' → 色差阈值 ' + T30.toFixed(3) + '）---');
const shirt = { r: 200, g: 30, b: 30 };
const cases = [
  ['暗部红 (120,15,15)', { r: 120, g: 15, b: 15 }, true],
  ['亮部粉 (250,150,150)', { r: 250, g: 150, b: 150 }, true],
  ['高光粉 (252,190,190)', { r: 252, g: 190, b: 190 }, true],
  ['暗红 (60,8,8)', { r: 60, g: 8, b: 8 }, true],
  ['肤色 (230,180,150)', { r: 230, g: 180, b: 150 }, false],
  ['橙色 (255,140,0)', { r: 255, g: 140, b: 0 }, false],
  ['米色墙 (230,215,185)', { r: 230, g: 215, b: 185 }, false],
  ['白色 (245,245,245)', { r: 245, g: 245, b: 245 }, false],
  ['藏青 (20,30,90)', { r: 20, g: 30, b: 90 }, false],
  ['印刷黑字 (25,25,25)', { r: 25, g: 25, b: 25 }, false],
  ['中灰 (128,128,128)', { r: 128, g: 128, b: 128 }, false]
];
const shirtRows = [];
cases.forEach(([label, c, expectIn]) => {
  const d = K.distanceRGB(c, shirt);
  shirtRows.push([label, d, expectIn]);
  console.log('  ' + label.padEnd(24) + ' d=' + d.toFixed(3) + '  至少容差 ' + tolOf(d));
});
check('自身色差为 0', K.distanceRGB(shirt, shirt) === 0);
check('红衣服的暗部/暗红/亮部/高光在默认容差内', shirtRows.slice(0, 4).every(r => r[1] <= T30));
check('肤色/橙/米墙/白/藏青在默认容差外', shirtRows.slice(4).every(r => r[1] > T30));
check('印刷黑字 / 中灰 / 白相对红墨样本：容差 50 以内都不入选（换红色不会误伤黑字）', [7, 9, 10].every(i => shirtRows[i][1] > K.dmaxOf(50) + K.bandOf(20) / 2), '白 ' + tolOf(shirtRows[7][1]) + ' / 黑 ' + tolOf(shirtRows[9][1]) + ' / 中灰 ' + tolOf(shirtRows[10][1]) + ' 才会入选');
// 余量：最远的「该选」与最近的「不该选」之间要留得出容差档位
const farIn = Math.max(...shirtRows.slice(0, 4).map(r => r[1]));
const nearOut = Math.min(...shirtRows.slice(4).map(r => r[1]));
check('选/不选之间有 ≥5 档容差余量', nearOut - farIn >= 0.05, '容差窗口 ' + tolOf(farIn) + ' ~ ' + tolOf(nearOut));

// ---------- 2. 色差：灰色样本 ----------
console.log('--- 色差（样本 = 中灰 (128,128,128)）---');
const gray = { r: 128, g: 128, b: 128 };
const grays = [
  ['浅灰 (190,190,190)', { r: 190, g: 190, b: 190 }, true],
  ['暖灰 (170,160,150)', { r: 170, g: 160, b: 150 }, true],
  ['冷灰 (150,160,175)', { r: 150, g: 160, b: 175 }, true],
  ['白 (240,240,240)', { r: 240, g: 240, b: 240 }, false],
  ['黑 (20,20,20)', { r: 20, g: 20, b: 20 }, false],
  ['大红 (220,30,30)', { r: 220, g: 30, b: 30 }, false]
];
const grayRows = grays.map(([label, c]) => [label, K.distanceRGB(c, gray)]);
grayRows.forEach(([label, d]) => console.log('  ' + label.padEnd(24) + ' d=' + d.toFixed(3) + '  至少容差 ' + tolOf(d)));
check('灰样本：深浅灰在默认容差内', grayRows.slice(0, 3).every(r => r[1] <= T30));
check('灰样本：白/黑/大红在默认容差外', grayRows.slice(3).every(r => r[1] > T30));
check('灰样本不受「无彩色推远」影响（白 / 黑距离与之前一致，灰换灰仍靠深浅区分）', Math.abs(grayRows[3][1] - 0.338) < 0.005 && Math.abs(grayRows[4][1] - 0.326) < 0.005 && grayRows[0][1] < 0.2, '白 ' + grayRows[3][1].toFixed(3) + ' 黑 ' + grayRows[4][1].toFixed(3));

// ---------- 3. 替换公式 ----------
// 单像素跑一遍真实的 blendPass：dist=0（全选）、near=0
function recolor(pixel, sample, target, light, whiteY) {
  const src = new Uint8ClampedArray([pixel.r, pixel.g, pixel.b, pixel.a === undefined ? 255 : pixel.a]);
  const dst = new Uint8ClampedArray(4);
  const xf = K.makeXfer(K.sampleOf(sample), target, light || 0, whiteY);
  const n = K.blendPass(src, dst, 0, 1, new Float32Array([0]), new Uint8Array([0]), [xf], 0.5, 0.01, null);
  return { r: dst[0], g: dst[1], b: dst[2], a: dst[3], n };
}
const maxDiff = (a, b) => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));
function ycc(c) { const s = K.sampleOf(c); return s; }
function hueOf(c) { const s = ycc(c); return Math.atan2(s.Cr, s.Cb) * 180 / Math.PI; }

console.log('--- 替换：取样点原样变成目标色 ---');
[['红→蓝', { r: 200, g: 30, b: 30 }, { r: 30, g: 80, b: 220 }],
 ['藏青→黄', { r: 20, g: 30, b: 90 }, { r: 255, g: 230, b: 60 }],
 ['灰→红', { r: 128, g: 128, b: 128 }, { r: 220, g: 40, b: 40 }],
 ['红→灰', { r: 200, g: 30, b: 30 }, { r: 150, g: 150, b: 150 }],
 ['白→黑', { r: 250, g: 250, b: 250 }, { r: 0, g: 0, b: 0 }],
 ['绿→粉', { r: 40, g: 170, b: 70 }, { r: 240, g: 120, b: 190 }],
 ['灰蓝→鲜绿(色度23→136)', { r: 114, g: 120, b: 163 }, { r: 0, g: 255, b: 0 }],
 ['暗红→白', { r: 120, g: 15, b: 15 }, { r: 255, g: 255, b: 255 }],
 ['中灰→黑', { r: 128, g: 128, b: 128 }, { r: 0, g: 0, b: 0 }]
].forEach(([label, s, t]) => {
  const out = recolor(s, s, t);
  const diff = maxDiff(out, t);
  check(label + ' 取样点输出 = 目标色', diff <= 2, '最大通道差 ' + diff + ' → rgb(' + out.r + ',' + out.g + ',' + out.b + ')');
});

console.log('--- 替换：明暗次序保持、色相对到目标 ---');
const sRed = { r: 200, g: 30, b: 30 }, tBlue = { r: 30, g: 80, b: 220 };
const dark = recolor({ r: 120, g: 15, b: 15 }, sRed, tBlue);
const mid = recolor(sRed, sRed, tBlue);
const light = recolor({ r: 250, g: 150, b: 150 }, sRed, tBlue);
check('暗部 < 中间调 < 亮部（输出亮度次序不变）', ycc(dark).Y < ycc(mid).Y && ycc(mid).Y < ycc(light).Y,
  'Y=' + ycc(dark).Y.toFixed(1) + ' / ' + ycc(mid).Y.toFixed(1) + ' / ' + ycc(light).Y.toFixed(1));
let dh = Math.abs(hueOf(mid) - hueOf(tBlue)); if (dh > 180) dh = 360 - dh;
check('输出色相 = 目标色相', dh < 0.5, '色相差 ' + dh.toFixed(3) + '°');
// 像素相对样本偏 10° 色相 → 输出相对目标也偏 10°（保留材质自身的色相渐变）
const sY = ycc(sRed), rot = 10 * Math.PI / 180;
const shifted = { r: Math.round(sRed.r), g: Math.round(sRed.g), b: Math.round(sRed.b) };
{
  const cb = sY.Cb * Math.cos(rot) - sY.Cr * Math.sin(rot);
  const cr = sY.Cb * Math.sin(rot) + sY.Cr * Math.cos(rot);
  const rgb = { r: sY.Y + 1.402 * cr, g: sY.Y - 0.344136 * cb - 0.714136 * cr, b: sY.Y + 1.772 * cb };
  shifted.r = Math.round(Math.min(255, Math.max(0, rgb.r)));
  shifted.g = Math.round(Math.min(255, Math.max(0, rgb.g)));
  shifted.b = Math.round(Math.min(255, Math.max(0, rgb.b)));
}
const shiftedOut = recolor(shifted, sRed, tBlue);
let dh2 = Math.abs((hueOf(shiftedOut) - hueOf(mid)) * 1) ; 
{
  const a = hueOf(shiftedOut), b = hueOf(mid);
  dh2 = Math.abs(a - b); if (dh2 > 180) dh2 = 360 - dh2;
}
check('像素色相偏移 10° 在输出里保留为约 10°', Math.abs(dh2 - 10) < 1.5, '输出色相偏移 ' + dh2.toFixed(2) + '°');

console.log('--- 替换：明度滑杆 ---');
const brighter = recolor(sRed, sRed, tBlue, 50), darker = recolor(sRed, sRed, tBlue, -50);
// 近无彩色样本（灰墙 c≈3）换饱和红：邻近的低色度噪点不能变成杂色相的彩斑
console.log('--- 替换：近无彩色样本不放大色度噪声 ---');
{
  const wall = { r: 150, g: 149, b: 151 }, red = { r: 235, g: 40, b: 40 };
  const wallYcc = ycc(wall);
  let maxHueErr = 0, maxChroma = 0;
  for (const n of [[152, 148, 150], [148, 151, 152], [151, 150, 148], [149, 147, 153]]) {
    const o = recolor({ r: n[0], g: n[1], b: n[2] }, wall, red);
    const oc = ycc(o);
    let de = Math.abs(hueOf(o) - hueOf(red)); if (de > 180) de = 360 - de;
    maxHueErr = Math.max(maxHueErr, de);
    maxChroma = Math.max(maxChroma, oc.c);
  }
  check('噪点像素输出色相贴目标色相（偏差 < 12°）', maxHueErr < 12, '最大色相偏差 ' + maxHueErr.toFixed(1) + '°，墙色度 ' + wallYcc.c.toFixed(1));
  check('输出色度不超过目标的 1.25 倍 + 6', maxChroma <= 1.25 * ycc(red).c + 6.001, '最大输出色度 ' + maxChroma.toFixed(1) + ' / 上限 ' + (1.25 * ycc(red).c + 6).toFixed(1));
  check('墙样本取样点 = 目标红', maxDiff(recolor(wall, wall, red), red) <= 2);
}
// 低色度样本（灰紫，色度≈14）：邻域像素带 ±40° 色相噪声，输出不能跑偏成别的色相
console.log('--- 替换：低色度样本的邻域不跑色 ---');
{
  const mauve = { r: 152, g: 140, b: 138 }, magenta = { r: 255, g: 0, b: 255 };
  const m = ycc(mauve);
  let worst = 0;
  for (const deg of [-40, -20, 20, 40]) {
    const r = deg * Math.PI / 180, k = 1.4;     // 色度放大 1.4 倍并转 deg 度
    const cb = (m.Cb * Math.cos(r) - m.Cr * Math.sin(r)) * k, cr = (m.Cb * Math.sin(r) + m.Cr * Math.cos(r)) * k;
    const rgb = { r: m.Y + 1.402 * cr, g: m.Y - 0.344136 * cb - 0.714136 * cr, b: m.Y + 1.772 * cb };
    const px = { r: Math.round(Math.min(255, Math.max(0, rgb.r))), g: Math.round(Math.min(255, Math.max(0, rgb.g))), b: Math.round(Math.min(255, Math.max(0, rgb.b))) };
    const o = recolor(px, mauve, magenta);
    let de = Math.abs(hueOf(o) - hueOf(magenta)); if (de > 180) de = 360 - de;
    worst = Math.max(worst, de);
  }
  check('样本色度 14、邻域色相噪声 ±40°：输出色相偏差 < 15°', worst < 15, '最大偏差 ' + worst.toFixed(1) + '°');
  check('该样本取样点仍 = 目标色', maxDiff(recolor(mauve, mauve, magenta), magenta) <= 2);
}
check('明度 +50 更亮 / −50 更暗', ycc(brighter).Y > ycc(mid).Y && ycc(darker).Y < ycc(mid).Y,
  'Y=' + ycc(darker).Y.toFixed(1) + ' / ' + ycc(mid).Y.toFixed(1) + ' / ' + ycc(brighter).Y.toFixed(1));

// ---------- 4. 选区软边与逐像素循环 ----------
console.log('--- 选区：色差图 / 软边 / 透明像素 ---');
const px = [
  200, 30, 30, 255,     // 0 红衣服 = 样本 A
  30, 80, 220, 255,     // 1 蓝 = 样本 B
  245, 245, 245, 255,   // 2 白（都不像）
  200, 30, 30, 0        // 3 全透明的红
];
const data = new Uint8ClampedArray(px), n = 4;
const pY = new Float32Array(n), pCb = new Float32Array(n), pCr = new Float32Array(n), pC = new Float32Array(n);
for (let i = 0; i < n; i++) {
  const s = K.sampleOf({ r: px[i * 4], g: px[i * 4 + 1], b: px[i * 4 + 2] });
  pY[i] = s.Y; pCb[i] = s.Cb; pCr[i] = s.Cr; pC[i] = s.c;
}
const samples = [K.sampleOf({ r: 200, g: 30, b: 30 }), K.sampleOf({ r: 30, g: 80, b: 220 })];
const dist = new Float32Array(n), near = new Uint8Array(n);
K.fillDist(pY, pCb, pCr, pC, data, 0, n, samples, dist, near, 255);
// 白色离哪个样本近由公式决定：测试里独立按 distanceRGB 求 argmin 对照
const wantNear = [0, 1, 2, 3].map(i => {
  const c = { r: px[i * 4], g: px[i * 4 + 1], b: px[i * 4 + 2] };
  const d0 = K.distanceRGB(c, { r: 200, g: 30, b: 30 }), d1 = K.distanceRGB(c, { r: 30, g: 80, b: 220 });
  return d0 <= d1 ? 0 : 1;
});
check('色差图取到最近样本（逐像素与标量公式一致）', [0, 1, 2].every(i => near[i] === wantNear[i]) && near[3] === 0,
  'near=' + Array.from(near) + ' 期望=' + wantNear);
check('样本点色差为 0', dist[0] < 1e-6 && dist[1] < 1e-6, 'dist=' + dist[0] + ' / ' + dist[1]);
check('全透明像素不参与选择', dist[3] >= K.D_MAX);
const xfers = [K.makeXfer(samples[0], { r: 43, g: 160, b: 71 }, 0), K.makeXfer(samples[1], { r: 250, g: 215, b: 0 }, 0)];
const out = new Uint8ClampedArray(data), mask = new Uint8Array(n);
const dmax = T30, band = K.bandOf(20);
const count = K.blendPass(data, out, 0, n, dist, near, xfers, dmax, band, mask);
check('选中像素数 = 红 + 蓝（白不选、透明不选）', count === 2, 'count=' + count);
check('红样本 → 目标绿', out[1] > out[0] + 30 && out[1] > out[2] + 30, 'rgb(' + out[0] + ',' + out[1] + ',' + out[2] + ')');
check('蓝样本 → 目标黄', out[4] > out[5] + 30 && out[4] > out[6] + 150, 'rgb(' + out[4] + ',' + out[5] + ',' + out[6] + ')');
check('未选中的白像素原样不动', out[8] === 245 && out[9] === 245 && out[10] === 245);
check('透明像素与 alpha 原样保留', out[15] === 0 && out[12] === 200 && out[3] === 255);
check('选区强度写入蒙版', mask[0] === 255 && mask[2] === 0);

// 软边：手造一个落在过渡带里的色差，输出应介于原色与目标色之间
const dSoft = new Float32Array([dmax]);   // 恰在带宽中心 → 强度 0.5
const outSoft = new Uint8ClampedArray([200, 30, 30, 255]);
K.blendPass(new Uint8ClampedArray([200, 30, 30, 255]), outSoft, 0, 1, dSoft, new Uint8Array([0]), [xfers[0]], dmax, band, null);
const full = recolor({ r: 200, g: 30, b: 30 }, { r: 200, g: 30, b: 30 }, { r: 43, g: 160, b: 71 });
check('过渡带中心的选区强度为 0.5', Math.abs(K.maskOf(dmax, dmax, band) - 0.5) < 1e-6);
check('半选像素 = 原色与目标色各一半', Math.abs(outSoft[1] - (30 + (full.g - 30) * 0.5)) <= 1,
  'G=' + outSoft[1] + ' 期望≈' + (30 + (full.g - 30) * 0.5).toFixed(1));
check('容差拉满是全选：dmax(100) 超过任何两色可达的最大色差', K.dmaxOf(100) >= 2 && K.dmaxOf(90) > 1.2 && Math.abs(K.dmaxOf(80) - (0.004 + 0.64)) < 1e-9,
  'dmax(80)=' + K.dmaxOf(80).toFixed(3) + ' dmax(90)=' + K.dmaxOf(90).toFixed(3) + ' dmax(100)=' + K.dmaxOf(100).toFixed(3));
check('容差 0 且不羽化时：原色本身全选，色差 0.01 以外不选', K.maskOf(0.01, K.dmaxOf(0), K.bandOf(0)) === 0 && K.maskOf(0, K.dmaxOf(0), K.bandOf(0)) === 1);

// ---------- 5. 亮度上限（Y_cut）：对原图的预处理，去掉「只有颜色、没有墨」的渗色 ----------
console.log('--- 亮度上限（Y_cut）：JPEG 色度渗色 → 预处理原图 ---');
{
  // 场景取自 Curie 的红墨字改色 + 三张真实扫描图实测（色度一律是 YCbCr 的 hypot(Cb,Cr)）：
  // 渗色像素亮度中位 232~234、色度中位 11~12（p10≈6）；格线色度中位 1.4~3.6；纸色度中位 1.4
  const ink = [190, 25, 25], bleed = [250, 230, 226], edge = [210, 80, 80], paper = [251, 249, 245];
  const grid = [234, 231, 227], black = [30, 30, 30], faint = [251, 246, 244];   // faint：亮度过了上限但色度不足 4
  const rows = [ink, bleed, edge, paper, grid, black, faint];
  const src = new Uint8ClampedArray(rows.length * 4);
  rows.forEach((c, i) => { src[i * 4] = c[0]; src[i * 4 + 1] = c[1]; src[i * 4 + 2] = c[2]; src[i * 4 + 3] = 255; });
  const luma = (d, i) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const chroma = (d, i) => {
    const cb = -0.168736 * d[i * 4] - 0.331264 * d[i * 4 + 1] + 0.5 * d[i * 4 + 2];
    const cr = 0.5 * d[i * 4] - 0.418688 * d[i * 4 + 1] - 0.081312 * d[i * 4 + 2];
    return Math.sqrt(cb * cb + cr * cr);
  };
  const same = (a, b, i) => a[i * 4] === b[i * 4] && a[i * 4 + 1] === b[i * 4 + 1] && a[i * 4 + 2] === b[i * 4 + 2] && a[i * 4 + 3] === b[i * 4 + 3];

  const off = new Uint8ClampedArray(src.length);
  K.ycutPass(src, off, 0, rows.length, 255);
  check('关闭（255）：输出与输入逐字节一致', off.every((v, i) => v === src[i]));

  const cut = new Uint8ClampedArray(src.length);
  K.ycutPass(src, cut, 0, rows.length, 190);
  console.log('  渗色像素 ' + Array.from(src.slice(4, 7)) + '（亮度 ' + luma(src, 1).toFixed(1) + ' 色度 ' + chroma(src, 1).toFixed(1) + '）→ ' +
    Array.from(cut.slice(4, 7)) + '（色度 ' + chroma(cut, 1).toFixed(1) + '）');
  check('渗色像素：亮度 ≥ 上限且有色度 → 去色', chroma(cut, 1) <= 1.2, '色度 ' + chroma(src, 1).toFixed(1) + ' → ' + chroma(cut, 1).toFixed(1));
  check('渗色像素：去色后亮度不变（误差 ≤ 1 级）', Math.abs(luma(cut, 1) - luma(src, 1)) <= 1,
    luma(src, 1).toFixed(1) + ' → ' + luma(cut, 1).toFixed(1));
  check('真墨 / 淡墨边缘 / 纸 / 黑字：亮度低于上限，逐字节不动', [0, 2, 3, 5].every(i => same(src, cut, i)));
  check('格线：亮度过了上限但色度 3.2（< 4）算无彩 → 逐字节不动', same(src, cut, 4), '色度 ' + chroma(src, 4).toFixed(1));
  check('色度不足 4 的淡粉同样不动', same(src, cut, 6), '亮度 ' + luma(src, 6).toFixed(1) + ' 色度 ' + chroma(src, 6).toFixed(1));

  // 强度曲线：亮度到上限 → 1（上限以下 2 级开始渐强），再按色度 4→6 线性放大
  // （门槛按真实渗色在 YCbCr 尺上的分布定：中位 11~12、p10≈6；v0.3.0 误用另一把尺的实测值定了 8→16，
  //   真实渗色只有三成被完全去色，其余只是变闷——看着像「原图亮度变了」而不是灰色斑块）
  const S = K.ycutStrength;
  check('强度：255 关闭；上限以下 2 级开始、到上限满额；单调不减',
    S(200, 30, 255) === 0 && S(187.9, 30, 190) === 0 && S(189, 30, 190) === 0.5 && S(190, 30, 190) === 1 && S(250, 30, 190) === 1 &&
    S(188, 30, 190) <= S(188.5, 30, 190) && S(188.5, 30, 190) <= S(189, 30, 190),
    '187.9→' + S(187.9, 30, 190) + ' 189→' + S(189, 30, 190) + ' 190→' + S(190, 30, 190));
  check('强度：色度 ≤ 4 为 0，5 为一半，≥ 6 满额（真实渗色中位 11~12 → 满额）', S(200, 4, 190) === 0 && S(200, 3, 190) === 0 && S(200, 5, 190) === 0.5 && S(200, 6, 190) === 1 && S(200, 12, 190) === 1);

  // 半去色的像素：色度减半、亮度不变
  const half = new Uint8ClampedArray(src.length);
  K.ycutPass(src, half, 0, rows.length, 190);
  const mid = [252, 243, 241];   // 亮度 245.4、色度约 5.3（4 与 6 之间）
  const one = new Uint8ClampedArray([mid[0], mid[1], mid[2], 255]), oneOut = new Uint8ClampedArray(4);
  K.ycutPass(one, oneOut, 0, 1, 190);
  const cIn = chroma(one, 0), cWant = cIn * (1 - (cIn - 4) / 2);   // 强度 = (色度 − 4) / 2
  console.log('  色度 ' + cIn.toFixed(1) + ' 的像素 ' + mid + ' → ' + Array.from(oneOut) + '，色度 ' + chroma(oneOut, 0).toFixed(1));
  check('色度处于 4~6 之间的像素被按比例去掉一部分颜色（色度 5.3 → 约三成半留下）', Math.abs(cIn - 5.3) < 0.6 && Math.abs(chroma(oneOut, 0) - cWant) <= 1.2 &&
    Math.abs(luma(oneOut, 0) - luma(one, 0)) <= 1, chroma(one, 0).toFixed(1) + ' → ' + chroma(oneOut, 0).toFixed(1) + ' 期望 ' + cWant.toFixed(1));

  // 分块与整图一致；块外字节不许动；就地处理结果相同
  const chunked = new Uint8ClampedArray(src.length).fill(9);
  K.ycutPass(src, chunked, 0, 3, 190);
  K.ycutPass(src, chunked, 3, rows.length - 3, 190);
  check('预处理：分两块与整图一次算逐字节一致', chunked.every((v, i) => v === cut[i]));
  const part = new Uint8ClampedArray(src.length).fill(9);
  K.ycutPass(src, part, 2, 3, 190);
  check('预处理：只写块内字节，块外保持原值', same(cut, part, 2) && same(cut, part, 3) && same(cut, part, 4) &&
    part[0] === 9 && part[3] === 9 && part[rows.length * 4 - 1] === 9);
  const inPlace = new Uint8ClampedArray(src);
  K.ycutPass(inPlace, inPlace, 0, rows.length, 190);
  check('预处理：src 与 dst 同一块（就地）结果相同', inPlace.every((v, i) => v === cut[i]));

  // 预处理后的像素再进替换：渗色成了灰色，被「无彩色推远」挡掉；墨与淡墨边缘照常入选
  const samples = [K.sampleOf({ r: 190, g: 25, b: 25 })];
  const n = rows.length, pY = new Float32Array(n), pCb = new Float32Array(n), pCr = new Float32Array(n), pC = new Float32Array(n);
  const dist = new Float32Array(n), near = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const o = K.sampleOf({ r: cut[i * 4], g: cut[i * 4 + 1], b: cut[i * 4 + 2] }); pY[i] = o.Y; pCb[i] = o.Cb; pCr[i] = o.Cr; pC[i] = o.c; }
  K.fillDist(pY, pCb, pCr, pC, cut, 0, n, samples, dist, near);
  const tol45 = K.dmaxOf(45), tol80 = K.dmaxOf(80), band = K.bandOf(20);
  console.log('  预处理后到墨的色差：墨 ' + dist[0].toFixed(3) + ' 渗色 ' + dist[1].toFixed(3) + '（原为 ' + K.distanceRGB({ r: bleed[0], g: bleed[1], b: bleed[2] }, { r: 190, g: 25, b: 25 }).toFixed(3) + '）淡墨边缘 ' + dist[2].toFixed(3) + ' 格线 ' + dist[4].toFixed(3));
  check('渗色像素：预处理前容差 45 就能选中，预处理后默认 / 45 容差都选不中',
    K.distanceRGB({ r: bleed[0], g: bleed[1], b: bleed[2] }, { r: 190, g: 25, b: 25 }) < tol45 &&
    K.maskOf(dist[1], K.dmaxOf(K.DEFAULT_TOL), band) === 0 && K.maskOf(dist[1], tol45, band) === 0,
    '色差 ' + K.distanceRGB({ r: bleed[0], g: bleed[1], b: bleed[2] }, { r: 190, g: 25, b: 25 }).toFixed(3) + ' → ' + dist[1].toFixed(3) + '（容差 45 阈值 ' + tol45.toFixed(3) + '）');
  const hazeOut = recolor({ r: 234, g: 234, b: 234 }, { r: 190, g: 25, b: 25 }, { r: 30, g: 30, b: 30 }, 0, 255);
  check('容差拉到 80 以上时去色后的灰也会入选，但输出仍是等亮度的中性灰（看不出来）',
    K.maskOf(dist[1], tol80, band) === 1 && hazeOut.n === 1 && Math.max(hazeOut.r, hazeOut.g, hazeOut.b) - Math.min(hazeOut.r, hazeOut.g, hazeOut.b) <= 1 && hazeOut.r >= 222,
    '输出 (' + hazeOut.r + ',' + hazeOut.g + ',' + hazeOut.b + ')');
  check('墨本体与淡墨边缘：预处理后仍全部入选', K.maskOf(dist[0], tol45, band) === 1 && K.maskOf(dist[2], tol45, band) === 1);
  check('纸 / 格线 / 黑字在默认与 45 容差下都不入选', [3, 4, 5].every(i => K.maskOf(dist[i], tol45, band) === 0 && K.maskOf(dist[i], K.dmaxOf(K.DEFAULT_TOL), band) === 0),
    '色差 纸 ' + dist[3].toFixed(3) + ' 格线 ' + dist[4].toFixed(3) + ' 黑字 ' + dist[5].toFixed(3) + '（容差 45 阈值 ' + tol45.toFixed(3) + '）');
  check('选区环节不再带亮度参数（fillDist 共 10 个形参）', K.fillDist.length === 10, 'length=' + K.fillDist.length);
}

// ---------- 6. 亮度映射：背景白点锚定 ----------
console.log('--- 亮度映射：背景白点锚定（红墨换黑的边缘阶梯） ---');
{
  // 灰像素进替换：输出色度为 0，输出的 R=G=B 就是映射后的亮度 T(Y)，单独考亮度这一维
  const T = (Y, sample, target, whiteY) => {
    const out = recolor({ r: Y, g: Y, b: Y }, sample, target, 0, whiteY);
    return out.r;
  };
  const ink = { r: 190, g: 25, b: 25 }, blackT = { r: 30, g: 30, b: 30 };
  const sY = ycc(ink).Y, tY = ycc(blackT).Y;
  const slope = (255 - tY) / (255 - sY), icpt = tY - slope * sY;
  console.log('  红墨（亮度 ' + sY.toFixed(1) + '）→ 黑（亮度 ' + tY.toFixed(1) + '），背景白点 255：斜率 ' + slope.toFixed(3));
  [100, 150, 200, 248].forEach(Y => console.log('    T(' + Y + ') = ' + T(Y, ink, blackT, 255) + '   旧映射 = ' + T(Y, ink, blackT)));
  check('锚定后：T(Y) = 斜率×Y + 截距，斜率 = (白点 − 目标)/(白点 − 样本)', Math.abs(slope - 1.237) < 0.01);
  check('锚定后：笔画边缘的中间调按同一斜率走，不被压黑',
    [100, 150, 200].every(Y => Math.abs(T(Y, ink, blackT, 255) - (slope * Y + icpt)) <= 1.5),
    'T(100)=' + T(100, ink, blackT, 255) + ' T(150)=' + T(150, ink, blackT, 255) + ' T(200)=' + T(200, ink, blackT, 255) + ' 期望 ' + (slope * 100 + icpt).toFixed(1) + ' / ' + (slope * 150 + icpt).toFixed(1) + ' / ' + (slope * 200 + icpt).toFixed(1));
  check('锚定后：接近白点的边缘像素保持接近白（248 → 246 左右），旧映射会压到 102',
    Math.abs(T(248, ink, blackT, 255) - 248) <= 3 && T(248, ink, blackT) <= 105, '新 ' + T(248, ink, blackT, 255) + ' / 旧 ' + T(248, ink, blackT));
  const exact = recolor(ink, ink, blackT, 0, 255);
  check('锚定不影响「取样点 = 目标色」', maxDiff(exact, blackT) <= 1, maxDiff(exact, blackT) + ' / 255');
  check('白点 235（偏黄的扫描纸）：T(235) 保持 235', Math.abs(T(235, ink, blackT, 235) - 235) <= 1.5, 'T(235)=' + T(235, ink, blackT, 235));

  // 样本亮度逼近白点（跨度 < 24）→ 退回旧映射，不放大近白的噪点
  const pale = { r: 250, g: 236, b: 236 };
  const paleY = ycc(pale).Y;
  check('样本离白点不足 24 级：退回旧映射（与不传白点逐像素一致），不放大近白的噪点',
    paleY > 255 - 24 && [100, 200, 250].every(Y => T(Y, pale, blackT, 255) === T(Y, pale, blackT)), '样本亮度 ' + paleY.toFixed(1));
  check('不传白点（旧调用方式）：结果与旧映射一致', T(248, ink, blackT) === T(248, ink, blackT, undefined));

  // 斜率护栏：亮墨（亮度 150）换黑时 (225/105) = 2.14，压到 1.6；T(样本) 仍 = 目标亮度
  const light = { r: 240, g: 100, b: 100 }, lY = ycc(light).Y;
  const capped = T(lY, light, blackT, 255);
  check('斜率超过 1.6 被压住（防噪点放大），T(样本) 仍等于目标亮度 30', (255 - tY) / (255 - lY) > 1.6 && Math.abs(capped - 30) <= 1,
    '样本亮度 ' + lY.toFixed(1) + ' 理论斜率 ' + ((255 - tY) / (255 - lY)).toFixed(2) + ' T(样本)=' + capped);
  check('压住斜率后白点仍基本保持：T(250) = 1.6×250 + 30 − 1.6×样本亮度', Math.abs(T(250, light, blackT, 255) - (1.6 * 250 + tY - 1.6 * lY)) <= 1.5 && T(250, light, blackT, 255) >= 195,
    'T(250)=' + T(250, light, blackT, 255) + ' 期望 ' + (1.6 * 250 + tY - 1.6 * lY).toFixed(1));
}

console.log('--- 分块：全分辨率按行分块与整图一次算一致 ---');
{
  // 造 12×10 的图：左半红右半蓝，再撒几行过渡色；按 3 行一块调用 fillDist + blendPass
  const W = 12, H = 10, N = W * H;
  const data = new Uint8ClampedArray(N * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, red = x < 6;
    data[i] = red ? 200 : 30; data[i + 1] = red ? 30 + y * 12 : 80; data[i + 2] = red ? 30 + y * 12 : 220; data[i + 3] = 255;   // 红块向下渐成粉色
  }
  const samples = [K.sampleOf({ r: 200, g: 30, b: 30 })];
  const xf = [K.makeXfer(samples[0], { r: 43, g: 160, b: 71 }, 0)];
  function run(rows, base) {
    const src = base || data, out = new Uint8ClampedArray(src);
    let selected = 0;
    for (let y0 = 0; y0 < H; y0 += rows) {
      const cnt = W * Math.min(rows, H - y0), i0 = y0 * W;
      const tY = new Float32Array(cnt), tCb = new Float32Array(cnt), tCr = new Float32Array(cnt), tC = new Float32Array(cnt);
      const dist = new Float32Array(cnt), near = new Uint8Array(cnt);
      for (let i = 0; i < cnt; i++) {
        const s = K.sampleOf({ r: src[(i0 + i) * 4], g: src[(i0 + i) * 4 + 1], b: src[(i0 + i) * 4 + 2] });
        tY[i] = s.Y; tCb[i] = s.Cb; tCr[i] = s.Cr; tC[i] = s.c;
      }
      K.fillDist(tY, tCb, tCr, tC, src, i0, cnt, samples, dist, near);
      selected += K.blendPass(src, out, i0, cnt, dist, near, xf, K.dmaxOf(35), K.bandOf(20), null);
    }
    return { out, selected };
  }
  const whole = run(H), chunked = run(3);
  let diff = 0;
  for (let i = 0; i < whole.out.length; i++) if (whole.out[i] !== chunked.out[i]) diff++;
  check('按 3 行分块与整图一次算逐字节一致', diff === 0 && whole.selected === chunked.selected, '不同字节 ' + diff + '，选中 ' + whole.selected + ' / ' + chunked.selected);
  check('红块 60 个像素全部入选（含末块第 6~9 行的粉色阶）', whole.selected === 60, 'selected=' + whole.selected);
  check('分块路径后续块确实被替换（末块第 9 行粉色阶变绿）', whole.out[(9 * W + 5) * 4 + 1] > data[(9 * W + 5) * 4 + 1] + 20 && whole.out[(9 * W + 5) * 4] < data[(9 * W + 5) * 4] - 40, '末行 G: ' + data[(9 * W + 5) * 4 + 1] + ' → ' + whole.out[(9 * W + 5) * 4 + 1] + '，R: 200 → ' + whole.out[(9 * W + 5) * 4]);
  check('未被选中的蓝块逐字节不变', Array.from(whole.out.slice(6 * 4, 6 * 4 + 4)).every((v, k) => v === data[6 * 4 + k]));
  // 亮度上限是预处理：红块向下渐亮（亮度 81 → 157），上限 120 → 第 5~10 行（亮度 ≥ 123）先被去色成灰，再进替换
  const pre = new Uint8ClampedArray(N * 4), preChunked = new Uint8ClampedArray(N * 4);
  K.ycutPass(data, pre, 0, N, 120);
  for (let y0 = 0; y0 < H; y0 += 3) K.ycutPass(data, preChunked, y0 * W, W * Math.min(3, H - y0), 120);
  check('亮度上限预处理：按 3 行分块与整图逐字节一致', preChunked.every((v, i) => v === pre[i]));
  const preWhole = run(H, pre), preChunked2 = run(3, pre);
  let diffCut = 0;
  for (let i = 0; i < preWhole.out.length; i++) if (preWhole.out[i] !== preChunked2.out[i]) diffCut++;
  check('预处理后的替换：分块与整图逐字节一致', diffCut === 0 && preWhole.selected === preChunked2.selected, '不同字节 ' + diffCut + '，选中 ' + preWhole.selected + ' / ' + preChunked2.selected);
  check('亮度上限 120：第 5~10 行（36 像素）去色后成了灰，相对红样本被推远 → 不入选；前 5 行（30 像素）照常替换', preWhole.selected === 30, 'selected=' + preWhole.selected);
  const g9 = (9 * W + 5) * 4, lumaIn = 0.299 * data[g9] + 0.587 * data[g9 + 1] + 0.114 * data[g9 + 2], lumaOut = 0.299 * preWhole.out[g9] + 0.587 * preWhole.out[g9 + 1] + 0.114 * preWhole.out[g9 + 2];
  console.log('  末行像素 ' + Array.from(data.slice(g9, g9 + 3)) + '（亮度 ' + lumaIn.toFixed(1) + '）→ ' + Array.from(preWhole.out.slice(g9, g9 + 3)) + '（亮度 ' + lumaOut.toFixed(1) + '）');
  check('被去色的行：输出 R=G=B 的灰，亮度不变', Math.max(preWhole.out[g9], preWhole.out[g9 + 1], preWhole.out[g9 + 2]) - Math.min(preWhole.out[g9], preWhole.out[g9 + 1], preWhole.out[g9 + 2]) <= 1 && Math.abs(lumaOut - lumaIn) <= 1);
  check('未到上限的行仍被替换成绿', preWhole.out[(0 * W + 5) * 4 + 1] !== data[(0 * W + 5) * 4 + 1] && preWhole.out[(0 * W + 5) * 4 + 1] > 100, '首行 G: ' + data[(0 * W + 5) * 4 + 1] + ' → ' + preWhole.out[(0 * W + 5) * 4 + 1]);
}

// ---------- 7. 背景白点：亮度映射的锚点 ----------
console.log('--- 背景白点（亮度映射的锚点） ---');
{
  // 独立实现一份（排序 + 累计）当参照：累计到 97% 的那一档亮度
  const expect = (arr) => {
    const lumas = [];
    for (let i = 0; i < arr.length; i += 4) {
      if (arr[i + 3] < 8) continue;
      lumas.push(Math.min(255, (0.299 * arr[i] + 0.587 * arr[i + 1] + 0.114 * arr[i + 2]) | 0));
    }
    lumas.sort((a, b) => a - b);
    return lumas[Math.ceil(lumas.length * 0.97) - 1];
  };
  const put = (buf, i, r, g, b, a) => { buf[i * 4] = r; buf[i * 4 + 1] = g; buf[i * 4 + 2] = b; buf[i * 4 + 3] = a === undefined ? 255 : a; };
  // 200 个像素：一半中性（亮度 100~199 各一个），一半有彩（亮度约 237）→ 只看中性那半
  const mixed = new Uint8ClampedArray(200 * 4), neutralOnly = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < 100; i++) {
    put(mixed, i, 100 + i, 100 + i, 100 + i); put(neutralOnly, i, 100 + i, 100 + i, 100 + i);
    put(mixed, 100 + i, 255, 250, 120);   // 色度约 67
  }
  console.log('  中性一半的白点 ' + K.whitePointOf(neutralOnly) + '，混入一半亮的有彩像素后 ' + K.whitePointOf(mixed));
  check('白点只看近无彩像素：亮的有彩像素（如黄色墨迹）不把白点拉高',
    K.whitePointOf(mixed) === K.whitePointOf(neutralOnly) && K.whitePointOf(mixed) === expect(neutralOnly) && K.whitePointOf(mixed) < 200,
    '白点 ' + K.whitePointOf(mixed) + ' / 参照 ' + expect(neutralOnly) + '（全图 97 分位会是 ' + expect(mixed) + '）');
  // 中性像素不足 1% → 退回全图
  const colorful = new Uint8ClampedArray(300 * 4);
  for (let i = 0; i < 300; i++) put(colorful, i, 60 + (i % 3) * 60, 20, 200);   // 全是有彩的紫红
  put(colorful, 299, 250, 250, 250);                                                    // 只有 1 个中性像素
  check('中性像素不足 1% 时退回全图 97 分位', K.whitePointOf(colorful) === expect(colorful), K.whitePointOf(colorful) + ' / 参照 ' + expect(colorful));
  // 全透明像素不参与；空图返回 255
  const trans = new Uint8ClampedArray(50 * 4);
  for (let i = 0; i < 50; i++) put(trans, i, 255, 0, 0, 0);
  check('全透明像素不参与统计（没有可统计的像素 → 255）', K.whitePointOf(trans) === 255, '白点 ' + K.whitePointOf(trans));
  // 纸面亮度 200~254 大致均匀的扫描图：白点落在靠纸面最亮的一档
  const scan = new Uint8ClampedArray(1000 * 4);
  for (let i = 0; i < 1000; i++) { const L = 200 + (i % 55); put(scan, i, L, L, L); }
  put(scan, 500, 190, 25, 25);
  console.log('  扫描纸（亮度 200~254 均匀分布）的白点 ' + K.whitePointOf(scan) + ' / 参照 ' + expect(scan));
  check('扫描纸（亮度 200~254 均匀分布）：白点落在最亮的一两档，与参照一致', K.whitePointOf(scan) >= 251 && K.whitePointOf(scan) === expect(scan), '白点 ' + K.whitePointOf(scan) + ' / 参照 ' + expect(scan));
}

console.log('\n' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
