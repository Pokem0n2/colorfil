// 从 colorfil.html 抽出「取色替换核」原样执行，校验色差度量与替换公式的数值行为。
// 用法：node tests/metric.js
'use strict';
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'colorfil.html'), 'utf8');
const begin = html.indexOf('/*== kernels');
const end = html.indexOf('/* ---------- 小工具 ---------- */');
if (begin < 0 || end < 0 || end <= begin) throw new Error('没找到核代码段的起止标记');

const K = new Function(html.slice(begin, end) + [
  ';return { colorDistance: colorDistance, sampleOf: sampleOf, distanceRGB: distanceRGB,',
  '  maskOf: maskOf, bandOf: bandOf, dmaxOf: dmaxOf, makeXfer: makeXfer, ycutPenalty: ycutPenalty, fillDist: fillDist, blendPass: blendPass, D_MAX: D_MAX, DEFAULT_TOL: DEFAULT_TOL };'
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
function recolor(pixel, sample, target, light) {
  const src = new Uint8ClampedArray([pixel.r, pixel.g, pixel.b, pixel.a === undefined ? 255 : pixel.a]);
  const dst = new Uint8ClampedArray(4);
  const xf = K.makeXfer(K.sampleOf(sample), target, light || 0);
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

// 亮度上限的「关闭」参照：手算不带惩罚的色差（旧版行为）
var distanceNoCut = (function () {
  const cs = [{ r: 190, g: 25, b: 25 }, { r: 248, g: 228, b: 226 }, { r: 210, g: 80, b: 80 }, { r: 250, g: 246, b: 240 }].map(K.sampleOf);
  return cs.map(c => K.distanceRGB({ r: c.r, g: c.g, b: c.b }, { r: 190, g: 25, b: 25 }));
})();

// ---------- 5. 亮度上限（Y_cut）：挡掉「只有颜色、没有墨」的渗色像素 ----------
console.log('--- 亮度上限（Y_cut）：JPEG 色度渗色 ---');
{
  // 场景取自 Curie 的红墨字改色：色度渗到笔画周围纸面，亮度还是纸的亮度
  const ink = { r: 190, g: 25, b: 25 }, bleed = { r: 248, g: 228, b: 226 }, edge = { r: 210, g: 80, b: 80 }, paper = { r: 250, g: 246, b: 240 };
  const Y = c => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  const yccs = [ink, bleed, edge, paper].map(c => { const o = K.sampleOf(c); return o; });
  const d0 = new Float32Array(4), d210 = new Float32Array(4), d100 = new Float32Array(4), near0 = new Uint8Array(4);
  const pY = new Float32Array(yccs.map(o => o.Y)), pCb = new Float32Array(yccs.map(o => o.Cb)), pCr = new Float32Array(yccs.map(o => o.Cr)), pC = new Float32Array(yccs.map(o => o.c));
  const alpha = new Uint8ClampedArray(16).fill(255), samples = [K.sampleOf(ink)];
  const band = K.bandOf(20), tol45 = K.dmaxOf(45), tol80 = K.dmaxOf(80);
  K.fillDist(pY, pCb, pCr, pC, alpha, 0, 4, samples, d0, near0, 255);
  K.fillDist(pY, pCb, pCr, pC, alpha, 0, 4, samples, d210, near0, 210);
  K.fillDist(pY, pCb, pCr, pC, alpha, 0, 4, samples, d100, near0, 100);
  check('渗色像素：亮度≈纸（>225）但色度不小（>8），颜色上确实像墨', Y(bleed) > 225 && yccs[1].c > 8 && K.distanceRGB(bleed, ink) < tol45,
    'Y=' + Y(bleed).toFixed(1) + ' 色度=' + yccs[1].c.toFixed(1) + ' 到墨的色差=' + K.distanceRGB(bleed, ink).toFixed(3) + '（容差 45 阈值 ' + tol45.toFixed(3) + '）');
  check('关闭时（255）：容差 45 下渗色像素被选中（就是灰雾 / 色雾的来源）', K.maskOf(d0[1], tol45, band) >= 0.5, 'm=' + K.maskOf(d0[1], tol45, band).toFixed(2));
  check('Y_cut=210：渗色像素被挡掉（容差 80 也选不中）', K.maskOf(d210[1], tol80, band) === 0, '色差 ' + d0[1].toFixed(3) + ' → ' + d210[1].toFixed(3));
  check('Y_cut=210：墨本体与淡墨边缘（亮度 119）不受影响', Math.abs(d210[0] - d0[0]) < 1e-6 && Math.abs(d210[2] - d0[2]) < 1e-6,
    '墨 ' + d210[0].toFixed(4) + ' / 淡墨 ' + d210[2].toFixed(4));
  check('Y_cut=100：连淡墨边缘（亮度 119）也被挡掉，墨本体仍在', K.maskOf(d100[2], tol45, band) === 0 && d100[0] < 1e-6);
  check('纯纸怎么都不入选', K.maskOf(d0[3], tol45, band) === 0 && K.maskOf(d210[3], tol80, band) === 0);
  check('惩罚函数：255 关闭、低于上限 8 级开始渐强、到上限满额、单调', K.ycutPenalty(255, 255) === 0 && K.ycutPenalty(202, 210) === 0 && K.ycutPenalty(206, 210) > 0 && K.ycutPenalty(206, 210) < K.ycutPenalty(209, 210) && K.ycutPenalty(210, 210) === K.D_MAX * 2 && K.ycutPenalty(250, 210) === K.D_MAX * 2);
  check('关着时色差与不带惩罚一致（误差来自预存 Float32，< 1e-5）', Array.from(d0).every((v, i) => Math.abs(v - distanceNoCut[i]) < 1e-5), Array.from(d0).map(v => v.toExponential(2)).join(' '));
  check('同色比较不被 Float32 量化放大（墨到自身的色差 < 1e-6）', d0[0] < 1e-6, 'd=' + d0[0].toExponential(2));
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
  function run(rows, yCut) {
    const out = new Uint8ClampedArray(data);
    let selected = 0;
    for (let y0 = 0; y0 < H; y0 += rows) {
      const cnt = W * Math.min(rows, H - y0), i0 = y0 * W;
      const tY = new Float32Array(cnt), tCb = new Float32Array(cnt), tCr = new Float32Array(cnt), tC = new Float32Array(cnt);
      const dist = new Float32Array(cnt), near = new Uint8Array(cnt);
      for (let i = 0; i < cnt; i++) {
        const s = K.sampleOf({ r: data[(i0 + i) * 4], g: data[(i0 + i) * 4 + 1], b: data[(i0 + i) * 4 + 2] });
        tY[i] = s.Y; tCb[i] = s.Cb; tCr[i] = s.Cr; tC[i] = s.c;
      }
      K.fillDist(tY, tCb, tCr, tC, data, i0, cnt, samples, dist, near, yCut === undefined ? 255 : yCut);
      selected += K.blendPass(data, out, i0, cnt, dist, near, xf, K.dmaxOf(35), K.bandOf(20), null);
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
  // 带亮度上限再对照：红块向下渐亮（亮度 81 → 157），上限 120 应只留前 4 行
  const cutWhole = run(H, 120), cutChunked = run(3, 120);
  let diffCut = 0;
  for (let i = 0; i < cutWhole.out.length; i++) if (cutWhole.out[i] !== cutChunked.out[i]) diffCut++;
  check('带亮度上限：分块与整图逐字节一致', diffCut === 0 && cutWhole.selected === cutChunked.selected, '不同字节 ' + diffCut + '，选中 ' + cutWhole.selected + ' / ' + cutChunked.selected);
  check('亮度上限 120：亮度 ≥ 112 的第 5~10 行（36 像素）被挡掉，前 4 行照常替换', cutWhole.selected === 24, 'selected=' + cutWhole.selected);
  check('亮度上限只挡亮行：被挡行逐字节不变，暗行仍替换', Array.from(cutWhole.out.slice((9 * W + 5) * 4, (9 * W + 5) * 4 + 3)).every((v, k) => v === data[(9 * W + 5) * 4 + k]) && cutWhole.out[(0 * W + 5) * 4 + 1] !== data[(0 * W + 5) * 4 + 1]);
}

console.log('\n' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
