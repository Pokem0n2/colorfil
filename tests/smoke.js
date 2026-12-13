// Colorfil 端到端冒烟：无头 Chromium 里走完整流程，断言像素级结果。
// 用法：mkdir -p tests/tmp && TMPDIR=$PWD/tests/tmp node tests/smoke.js
//   （snap chromium 的 user-data-dir / 夹具路径都不能在隐藏目录或 /tmp 下）
'use strict';
const { chromium } = require('/tmp/node_modules/playwright');
const path = require('path');
const fs = require('fs');

const HERE = __dirname;
const FIX = path.join(HERE, 'fixtures');
const TMP = path.join(HERE, 'tmp');
// CF_PAGE 可指向别处的副本（如并入 Tookies 后的 apk/assets/colorfil.html），回归同一套断言
const PAGE = process.env.CF_PAGE || 'file://' + path.join(HERE, '..', 'colorfil.html');
const DEFAULT_TARGET = [33, 150, 243];   // #2196F3

fs.mkdirSync(TMP, { recursive: true });
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? '  ' + detail : '')); }
}
const near = (a, b, tol) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);
const same = (a, b) => near(a, b, 0);
const hex = c => '#' + [c.r, c.g, c.b].map(v => (v < 16 ? '0' : '') + v.toString(16)).join('');

(async () => {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    args: ['--no-sandbox'],
    pipe: true
  });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  // 原生桥 mock：记录导出分块
  await ctx.addInitScript(() => {
    window.__saved = { chunks: [], name: '', mime: '', done: false };
    window.Android = {
      beginImage(mime, name) { window.__saved = { chunks: [], name, mime, done: false }; return 'ok'; },
      appendImage(b64) { window.__saved.chunks.push(b64); return 'ok'; },
      finishImage() { window.__saved.done = true; return 'ok:' + window.__saved.name; },
      copyToClipboard(t) { window.__savedClip = t; return true; }
    };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  const st = () => page.evaluate(() => window.__cf.state());
  const px = (x, y) => page.evaluate(([a, b]) => window.__cf.pixel(a, b), [x, y]);
  const cpx = (x, y) => page.evaluate(([a, b]) => window.__cf.committedPixel(a, b), [x, y]);
  const dpx = (x, y) => page.evaluate(([a, b]) => window.__cf.displayPixel(a, b), [x, y]);
  const setP = (k, v) => page.evaluate(([a, b]) => window.__cf.setParam(a, b), [k, v]);
  const idle = () => page.waitForFunction(() => { const s = window.__cf.state(); return s.loaded && !s.busy; }, null, { timeout: 60000 });
  async function loadFixture(name) {
    await page.setInputFiles('#file', path.join(FIX, name));
    await page.waitForFunction(n => { const s = window.__cf.state(); return s.loaded && s.name === n && !s.busy; }, name, { timeout: 60000 });
  }
  async function stagePoint(sx, sy) {
    const [x, y] = await page.evaluate(([a, b]) => window.__cf.toStage(a, b), [sx, sy]);
    const box = await page.locator('#stage').boundingBox();
    return { x: box.x + x, y: box.y + y };
  }
  async function pickAt(sx, sy) {
    const p = await stagePoint(sx, sy);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.waitForTimeout(220);   // 按住不动 120ms 后才进入取色态（等双指捏合的第二根手指）
    const loupe = await page.evaluate(() => ({
      hex: document.getElementById('loupeHex').textContent,
      shown: !document.getElementById('loupe').hidden,
      state: window.__cf.state().mode
    }));
    await page.mouse.up();
    await page.waitForTimeout(80);
    return loupe;
  }
  // 把 mock 桥收到的分块拼回 PNG，在页面里解码读像素
  async function decodeSaved() {
    return page.evaluate(async () => {
      const s = window.__saved;
      const b64 = s.chunks.join('');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const sig = Array.from(bytes.slice(0, 8));
      const im = new Image();
      im.src = 'data:image/png;base64,' + b64;
      await im.decode();
      const c = document.createElement('canvas');
      c.width = im.naturalWidth; c.height = im.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      window.__dec = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data);
      return { sig, w: im.naturalWidth, h: im.naturalHeight, chunks: s.chunks.length, name: s.name, mime: s.mime, done: s.done, bytes: bytes.length };
    });
  }
  const savedPx = (x, y) => page.evaluate(([a, b]) => window.__dec(a, b), [x, y]);
  // 导出图的整幅指纹（FNV-1a）：两次导出是否逐字节相同
  const savedDigest = () => page.evaluate(async () => {
    const b64 = window.__saved.chunks.join(''), bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let h = 2166136261;
    for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619); }
    return c.width + 'x' + c.height + ':' + (h >>> 0).toString(16);
  });

  // ================= 空状态 =================
  await page.goto(PAGE);
  await page.waitForFunction(() => !!window.__cf);
  check('空状态：选择图片按钮可见、参数面板隐藏', await page.locator('#pickBtn').isVisible() && await page.locator('#panel').isHidden());
  const headerFits = () => page.evaluate(() => {
    const vw = document.documentElement.clientWidth, r = id => document.getElementById(id).getBoundingClientRect();
    const brand = document.querySelector('#bar .brand').getBoundingClientRect(), bs = ['btnOpen', 'btnUndo', 'btnSave'].map(r);
    return { vw, inside: bs.every(b => b.width > 0 && b.left >= -0.5 && b.right <= vw + 0.5),
      noOverlap: brand.right <= bs[0].left + 0.5 && bs[0].right <= bs[1].left + 0.5 && bs[1].right <= bs[2].left + 0.5,
      texts: ['btnOpen', 'btnUndo', 'btnSave'].map(id => document.getElementById(id).textContent).join('/') };
  });
  check('空状态：保存 / 应用不可点', await page.locator('#btnSave').isDisabled() && await page.locator('#btnApply').isDisabled());
  const cornerId = () => page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return document.elementFromPoint(r.x + 20, r.y + 20).id; });
  check('空状态：放大镜不显示，画布区左上角没有残留的黑色圆和色值条', await page.locator('#loupe').isHidden() && (await cornerId()) === 'empty',
    '左上角命中的元素 #' + (await cornerId()));
  await page.screenshot({ path: path.join(TMP, 'shot-empty.png') });

  // ================= 载入已知色块图 =================
  await loadFixture('basic.png');
  let s = await st();
  check('载入：尺寸与预览尺寸正确', s.w === 600 && s.h === 400 && s.pw === 600 && s.ph === 400, JSON.stringify([s.w, s.h, s.pw, s.ph]));
  check('载入：面板显示、空态隐藏', await page.locator('#panel').isVisible() && await page.locator('#empty').isHidden());
  check('载入：左上角不再显示文件名和尺寸（信息条已移除，放大镜也未出现）',
    (await page.$('#meta')) === null && await page.locator('#loupe').isHidden() && ['cv', 'stage'].indexOf(await cornerId()) >= 0,
    '信息条元素 ' + (await page.$('#meta') ? '还在' : '已无') + '，左上角命中的元素 #' + (await cornerId()));
  const cvBox = await page.locator('#cv').boundingBox(), stBox = await page.locator('#stage').boundingBox();
  check('载入：适应窗口（图像居中且不出画布区）',
    cvBox.width <= stBox.width + 0.5 && cvBox.height <= stBox.height + 0.5 &&
    Math.abs((cvBox.x - stBox.x) - (stBox.width - cvBox.width) / 2) <= 1 &&
    Math.abs((cvBox.y - stBox.y) - (stBox.height - cvBox.height) / 2) <= 1,
    'cv ' + Math.round(cvBox.width) + '×' + Math.round(cvBox.height) + ' in stage ' + Math.round(stBox.width) + '×' + Math.round(stBox.height));
  const hf0 = await headerFits();
  check('顶栏：换图 / 撤销 / 保存 三个按钮完整可见，与品牌名和彼此不重叠', hf0.inside && hf0.noOverlap && hf0.texts === '换图/撤销/保存' && await page.locator('#btnOpen').isEnabled(), JSON.stringify(hf0));
  check('载入：尚无样本，应用不可点', s.sample === null && await page.locator('#btnApply').isDisabled());
  check('载入后：没取样也没应用过 → 重置不可点', await page.locator('#btnReset').isDisabled());
  const wa0 = (await page.locator('#btnApply').boundingBox()).width, wr0 = (await page.locator('#btnReset').boundingBox()).width;
  check('应用与重置等宽', Math.abs(wa0 - wr0) <= 0.5, wa0.toFixed(1) + ' / ' + wr0.toFixed(1));
  const sliders = await page.evaluate(() => ['rTol', 'rFeather', 'rLight', 'rYcut'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.left * 10) / 10, Math.round(r.width * 10) / 10]; }));
  const slOrder = await page.evaluate(() => Array.from(document.querySelectorAll('#panel .sl')).map(l => [l.querySelector('span').textContent, l.querySelector('input').id]));
  check('滑杆顺序：限亮 → 容差 → 羽化 → 明度（「限亮」在容差上方）', JSON.stringify(slOrder) === JSON.stringify([['限亮', 'rYcut'], ['容差', 'rTol'], ['羽化', 'rFeather'], ['明度', 'rLight']]), JSON.stringify(slOrder));
  check('四行滑杆左缘对齐、等宽', sliders.every(a => Math.abs(a[0] - sliders[0][0]) <= 0.5 && Math.abs(a[1] - sliders[0][1]) <= 0.5), JSON.stringify(sliders));
  check('亮度上限：默认关闭（显示「关」）', s.yCut === 255 && (await page.locator('#vYcut').textContent()) === '关');

  // ================= 取色 =================
  const origin = await cpx(160, 200);
  const originDark = await cpx(45, 200);
  const loupe = await pickAt(160, 200);
  s = await st();
  check('取色：按住时放大镜显示且取到的颜色正确', loupe.shown && loupe.hex.toLowerCase() === hex({ r: origin[0], g: origin[1], b: origin[2] }), loupe.hex);
  check('取色：松手后成为原色样本', s.sample === hex({ r: origin[0], g: origin[1], b: origin[2] }), s.sample);
  check('取色：放大镜收起', await page.locator('#loupe').isHidden());
  check('取色：默认容差 / 羽化 / 明度', s.tol === 35 && s.feather === 20 && s.light === 0, JSON.stringify([s.tol, s.feather, s.light]));
  check('取色：有选区，应用可点', s.selCount > 0 && await page.locator('#btnApply').isEnabled(), 'selCount=' + s.selCount);
  check('取样后：有可丢弃的替换 → 重置可点', await page.locator('#btnReset').isEnabled());
  let p0 = await px(160, 200);
  check('预览：取样点 = 目标色', near(p0, DEFAULT_TARGET.concat([255]), 1), JSON.stringify(p0));
  const pRight = await px(270, 200), pLeft = await px(45, 200);
  check('预览：红块亮部 / 暗部一并替换为蓝色系', pRight[2] > pRight[0] + 40 && pLeft[2] > pLeft[0] + 40,
    '亮部 ' + pRight.slice(0, 3) + ' 暗部 ' + pLeft.slice(0, 3));
  check('预览：明暗纹理保留（暗部输出比亮部暗）', Math.round(pLeft[2] * 0.11 + pLeft[1] * 0.59 + pLeft[0] * 0.3) < Math.round(pRight[2] * 0.11 + pRight[1] * 0.59 + pRight[0] * 0.3));
  // 轻点：按下立刻松手（不进取色态、不出放大镜），同样取到色
  {
    const p = await stagePoint(200, 220);   // 渐变只沿横向：换个 x 才是另一种颜色
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    const early = await page.evaluate(() => ({ shown: !document.getElementById('loupe').hidden, sample: window.__cf.state().sample }));
    await page.mouse.up(); await page.waitForTimeout(80);
    const after = await st();
    check('轻点取色：不足 120ms 松手也取色，且按下瞬间不闪放大镜', early.shown === false && after.sample !== null && after.sample !== s.sample,
      '按下时放大镜=' + early.shown + ' 样本 ' + s.sample + ' → ' + after.sample);
    // 取回来，后面的断言沿用 (160,200) 的样本
    await pickAt(160, 200);
    s = await st();
    check('样本恢复为 (160,200)', s.sample === hex({ r: origin[0], g: origin[1], b: origin[2] }), s.sample);
  }
  const blue0 = await cpx(440, 200), bg0 = await cpx(590, 10);
  check('预览：蓝块与背景未被改动', same(await px(440, 200), blue0) && same(await px(590, 10), bg0));
  await page.screenshot({ path: path.join(TMP, 'shot-preview.png') });

  // ================= 容差 / 羽化 =================
  const sel35 = s.selCount;
  await setP('tol', 0); const sel0 = (await st()).selCount;
  await setP('tol', 100); const sel100 = (await st()).selCount;
  check('容差：0 < 35 < 100 选区单调扩大', sel0 < sel35 && sel35 < sel100, [sel0, sel35, sel100].join(' < '));
  check('容差 100：全图 24 万像素全部入选（含互补的蓝块）', sel100 === 240000, 'selCount=' + sel100);
  await setP('tol', 35);
  await setP('feather', 0);
  check('羽化 0：硬边，取样点仍完全替换', same(await px(160, 200), p0));
  check('羽化 0：滑杆数值同步显示', (await page.locator('#vFeather').textContent()) === '0');
  await setP('feather', 20);

  // ================= 选区视图 =================
  await page.click('#btnMask');
  check('选区视图：选中的红块为白、未选的蓝块与背景为黑',
    same(await dpx(160, 200), [255, 255, 255, 255]) && same(await dpx(440, 200), [0, 0, 0, 255]) && same(await dpx(590, 10), [0, 0, 0, 255]),
    JSON.stringify([await dpx(160, 200), await dpx(440, 200)]));
  check('选区视图：按钮高亮', (await page.locator('#btnMask').getAttribute('class')).includes('on'));
  await page.screenshot({ path: path.join(TMP, 'shot-mask.png') });
  await page.click('#btnMask');
  check('选区视图：关闭后回到替换预览', same(await dpx(160, 200), p0));

  // ================= 按住看原图 =================
  await page.hover('#btnCompare');
  await page.mouse.down();
  await page.waitForTimeout(50);
  check('原图：按住时显示未替换的当前结果', same(await dpx(160, 200), origin.slice(0, 3).concat([255])), JSON.stringify(await dpx(160, 200)));
  await page.mouse.up();
  await page.waitForTimeout(50);
  check('原图：松手恢复替换预览', same(await dpx(160, 200), p0));

  // ================= 颜色浮层改目标色 =================
  const dstBox = await page.locator('#boxDst').boundingBox();
  await page.mouse.click(dstBox.x + 15, dstBox.y + dstBox.height / 2);   // 点色块框左侧（色块处）
  check('浮层：点「替换为」色块框打开', await page.locator('#picker').isVisible() && (await page.locator('#pkTitle').textContent()) === '替换为');
  check('浮层：HEX 输入框带入当前目标色', (await page.inputValue('#pkHex')).toLowerCase() === '#2196f3');
  await page.screenshot({ path: path.join(TMP, 'shot-picker.png') });
  await page.fill('#pkHex', '#ffd600');
  await page.waitForTimeout(60);
  s = await st();
  check('浮层：输入 HEX 即时生效', s.target === '#ffd600' && near(await px(160, 200), [255, 214, 0, 255], 1), s.target + ' ' + JSON.stringify(await px(160, 200)));
  await page.click('#pkDone');
  check('浮层：完成后关闭', await page.locator('#picker').isHidden());
  check('面板：目标色色块与 HEX 同步', (await page.locator('#hexDst').textContent()) === '#FFD600' &&
    (await page.locator('#swDst').evaluate(e => getComputedStyle(e).backgroundColor)) === 'rgb(255, 214, 0)');

  // ================= 明度滑杆（真实 input 事件） =================
  const yOf = c => Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
  const setRange = async (id, v) => { await page.$eval(id, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, String(v)); await page.waitForTimeout(60); };
  // 目标换回较暗的蓝色再测（亮黄本来就接近白，提亮空间小）
  await page.evaluate(() => window.__cf.setTarget('#1e50dc'));
  const yMid = yOf(await px(160, 200));
  await setRange('#rLight', 50); const yUp = yOf(await px(160, 200));
  await setRange('#rLight', -50); const yDn = yOf(await px(160, 200));
  check('明度：+50 提亮、−50 压暗', yUp > yMid + 40 && yDn < yMid - 20, [yDn, yMid, yUp].join(' / '));
  await setRange('#rLight', 0);
  check('明度：回 0 复原、滑杆数值同步', yOf(await px(160, 200)) === yMid && (await page.locator('#vLight').textContent()) === '0');
  await page.evaluate(() => window.__cf.setTarget('#ffd600'));
  await page.waitForTimeout(60);
  check('目标色改回黄色', near(await px(160, 200), [255, 214, 0, 255], 1));

  // ================= 应用 / 撤销 / 重置：每按一下画面必有变化 =================
  const t0 = Date.now();
  const shownBeforeApply = await dpx(160, 200);
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  const applyMs = Date.now() - t0;
  s = await st();
  const afterApply = await cpx(160, 200);
  check('应用：全分辨率结果写入（取样点 = 目标色）', near(afterApply, [255, 214, 0, 255], 2), JSON.stringify(afterApply) + ' 耗时 ' + applyMs + 'ms');
  check('应用：未选中的蓝块原样', same(await cpx(440, 200), blue0));
  check('应用：红块整片已是黄色系', (await cpx(45, 200))[0] > 200 && (await cpx(270, 200))[0] > 200 && (await cpx(45, 200))[2] < 90,
    JSON.stringify([await cpx(45, 200), await cpx(270, 200)]));
  check('应用：画面即结果本身（应用前后屏幕像素相同）', same(await dpx(160, 200), shownBeforeApply));
  check('应用：选区清空（原色 —、应用禁用），重置与撤销可用',
    s.sample === null && s.extras.length === 0 && s.selCount === 0 && (await page.locator('#hexSrc').textContent()) === '—' &&
    await page.locator('#btnApply').isDisabled() && await page.locator('#btnReset').isEnabled() && await page.locator('#btnUndo').isEnabled());
  check('应用：提示已应用', (await page.locator('#toast').textContent()).indexOf('已应用') === 0, await page.locator('#toast').textContent());
  await page.click('#btnUndo');
  await page.waitForFunction(() => window.__cf.state().historyLen === 0 && !window.__cf.state().busy, null, { timeout: 30000 });
  check('撤销：画面回到应用前（屏幕像素 = 原图，肉眼可见）',
    same(await dpx(160, 200), origin.slice(0, 3).concat([255])) && same(await cpx(160, 200), origin) && same(await cpx(45, 200), originDark),
    JSON.stringify(await dpx(160, 200)));
  check('撤销：没有可撤销的步骤 → 撤销 / 重置都禁用', await page.locator('#btnUndo').isDisabled() && await page.locator('#btnReset').isDisabled());

  // 再应用一次然后重置：必须看到原图
  await pickAt(160, 200);
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  await page.click('#btnReset');
  await page.waitForFunction(() => window.__cf.state().historyLen === 2 && !window.__cf.state().busy, null, { timeout: 30000 });
  s = await st();
  check('重置：画面回到原图（屏幕像素 = 原图）、选区清空',
    same(await dpx(160, 200), origin.slice(0, 3).concat([255])) && same(await cpx(160, 200), origin) && s.sample === null && s.steps === 0);
  check('重置：没有可重置的内容 → 重置禁用，撤销可用', await page.locator('#btnReset').isDisabled() && await page.locator('#btnUndo').isEnabled());
  await page.click('#btnUndo');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  check('撤销重置：画面恢复成应用后的样子', near(await dpx(160, 200), [255, 214, 0, 255], 1) && (await st()).steps === 1, JSON.stringify(await dpx(160, 200)));
  await page.click('#btnUndo');
  await page.waitForFunction(() => window.__cf.state().historyLen === 0 && !window.__cf.state().busy, null, { timeout: 30000 });
  check('再撤销：退回原图，撤销禁用', same(await dpx(160, 200), origin.slice(0, 3).concat([255])) && await page.locator('#btnUndo').isDisabled());
  // 回到「红→黄待应用」的状态，供后面的用例继续
  await pickAt(160, 200);
  check('重新取样后回到待应用状态', near(await px(160, 200), [255, 214, 0, 255], 1) && await page.locator('#btnApply').isEnabled());

  // ================= 移动 / 缩放 / 适应 =================
  await page.click('#segMode button[data-mode="move"]');
  const v0 = (await st()).view;
  const a = await stagePoint(300, 200);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 30, { steps: 5 });
  await page.mouse.up();
  const v1 = (await st()).view;
  check('移动模式：单指拖动平移且不改样本', Math.abs(v1.tx - v0.tx - 40) <= 0.5 && Math.abs(v1.ty - v0.ty - 30) <= 0.5 && (await st()).sample !== null,
    'Δ=(' + (v1.tx - v0.tx).toFixed(1) + ',' + (v1.ty - v0.ty).toFixed(1) + ')');
  await page.mouse.move(a.x, a.y);
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(60);
  const v2 = (await st()).view;
  check('滚轮：向上滚放大', v2.s > v1.s * 1.2, v1.s.toFixed(3) + ' → ' + v2.s.toFixed(3));
  await page.click('#btnFit');
  const v3 = (await st()).view;
  check('适应：回到初始视图', same([v3.s, v3.tx, v3.ty], [v0.s, v0.tx, v0.ty]));
  await page.click('#segMode button[data-mode="pick"]');

  // ================= 加选 =================
  await page.click('#btnAdd');
  const extrasBefore = (await st()).extras.length;
  await pickAt(440, 200);
  s = await st();
  check('加选：第二个颜色进样本列表', s.extras.length === extrasBefore + 1 && s.sample !== null, JSON.stringify([s.sample, s.extras]));
  check('加选：红块蓝块同时被替换', near(await px(160, 200), [255, 214, 0, 255], 1) && near(await px(440, 200), [255, 214, 0, 255], 2), JSON.stringify([await px(440, 200)]));
  check('加选：面板上出现加选色点', (await page.locator('#chips .chip').count()) === s.extras.length);
  await page.click('#chips .chip');
  await page.waitForTimeout(60);
  check('加选：点色点移除，蓝块恢复', (await st()).extras.length === 0 && same(await px(440, 200), blue0));
  await page.click('#btnAdd');

  // ================= 用浮层直接改原色 =================
  const srcBox = await page.locator('#boxSrc').boundingBox();
  await page.mouse.click(srcBox.x + 15, srcBox.y + srcBox.height / 2);
  check('原色：点色块框打开的是「原色」浮层', (await page.locator('#pkTitle').textContent()) === '原色');
  await page.fill('#pkHex', '#1e50dc');
  await page.click('#pkDone');
  await page.waitForTimeout(60);
  check('原色：浮层改 HEX 后选区换到蓝块', (await st()).sample === '#1e50dc' && near(await px(440, 200), [255, 214, 0, 255], 1) && same(await px(160, 200), origin),
    JSON.stringify(await px(440, 200)));

  // ================= 导出（mock 桥，分块） =================
  await page.click('#btnSave');
  await page.waitForFunction(() => window.__saved.done, null, { timeout: 30000 });
  await idle();
  let out = await decodeSaved();
  check('导出：PNG 文件头 + 尺寸 = 全分辨率', out.sig.join(',') === '137,80,78,71,13,10,26,10' && out.w === 600 && out.h === 400, JSON.stringify(out));
  check('导出：文件名 = 原名_colorfil_时间戳.png、类型 image/png', /_colorfil_\d{8}_\d{6}\.png$/.test(out.name) && out.name.indexOf('basic') === 0 && out.mime === 'image/png', out.name);
  check('导出：含未应用的替换（蓝块黄、红块原样）', near(await savedPx(440, 200), [255, 214, 0, 255], 2) && same(await savedPx(160, 200), origin), JSON.stringify([await savedPx(440, 200), await savedPx(160, 200)]));
  const toast1 = await page.locator('#toast').textContent();
  check('导出：提示已保存 + 文件名', toast1.indexOf('已保存 ' + out.name) === 0, toast1);

  // ================= 返回手势钩子 =================
  const dstBox3 = await page.locator('#boxDst').boundingBox();
  await page.mouse.click(dstBox3.x + 15, dstBox3.y + dstBox3.height / 2);
  check('返回钩子：浮层开着 → 收起并返回 true', (await page.evaluate(() => window.__colorfilBack())) === true && await page.locator('#picker').isHidden());
  check('返回钩子：浮层关着 → 返回 false（交给系统）', (await page.evaluate(() => window.__colorfilBack())) === false);

  // ================= 复制 =================
  await page.click('#swDst');   // 先确认色块本身只是打开浮层
  const openedBySwatch = await page.locator('#picker').isVisible();
  await page.click('#pkDone');
  await page.click('#hexDst');
  const toast2 = await page.locator('#toast').textContent();
  check('复制：点 HEX 胶囊复制（execCommand 或原生桥），点色块只开浮层', toast2.indexOf('#FFD600') >= 0 && openedBySwatch, toast2);

  // ================= 限亮（亮度上限 Y_cut）：原图的预处理 → 再叠加取色替换 =================
  // 两段式：原图 → [亮度上限预处理] → 处理后的图 → [取样 / 容差 / 羽化 / 明度 / 替换（可多步）]
  await loadFixture('ink.png');
  s = await st();
  check('亮度上限：换图后仍是关闭', s.yCut === 255 && (await page.locator('#vYcut').textContent()) === '关');
  const inkPt = [205, 50], haloPt = [205, 63], printPt = [125, 256], gridPt = [250, 150];
  const Yof = c => Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
  const isGray = (c, tol) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) <= tol;
  const settled = () => page.waitForFunction(() => { const t = window.__cf.state(); return t.loaded && !t.srcDirty && !t.busy; }, null, { timeout: 30000 });
  const inkOrig = await cpx(inkPt[0], inkPt[1]), haloOrig = await cpx(haloPt[0], haloPt[1]);
  const printOrig = await cpx(printPt[0], printPt[1]), gridOrig = await cpx(gridPt[0], gridPt[1]);
  check('夹具：渗色带亮度≈纸（>225）且带红色度（真实扫描图的中位水平），印刷黑字与近无彩的浅灰格线各有其色',
    haloOrig[0] > 240 && Yof(haloOrig) > 225 && haloOrig[0] - haloOrig[2] > 18 && printOrig[0] < 40 &&
    Yof(gridOrig) < Yof([251, 249, 245]) - 14 && gridOrig[0] - gridOrig[2] < 14,
    JSON.stringify([haloOrig, printOrig, gridOrig]));

  // ---- 关闭时：渗色带颜色上像墨，容差 45 下连它一起替换（色雾）----
  await pickAt(inkPt[0], inkPt[1]);
  await setP('tol', 45);
  const selNoCut = (await st()).selCount, haloNoCut = await px(haloPt[0], haloPt[1]);
  check('亮度上限关闭 + 容差 45：渗色带被当成墨一起替换（色雾）', !near(haloNoCut, haloOrig, 6), JSON.stringify([haloOrig, haloNoCut]));

  // ---- 拉到 210：先对原图预处理（渗色去色、保留亮度），替换只作用在处理后的图上 ----
  await setRange('#rYcut', 210);
  s = await st();
  const haloPre = await px(haloPt[0], haloPt[1]);
  check('亮度上限 210：画面 = 预处理后的原图 + 替换——渗色带变成等亮度的灰，不再是黄色雾',
    s.yCut === 210 && s.steps === 0 && isGray(haloPre, 1) && Math.abs(Yof(haloPre) - Yof(haloOrig)) <= 1 && (await page.locator('#vYcut').textContent()) === '210',
    JSON.stringify([haloOrig, haloPre]) + ' 亮度 ' + Yof(haloOrig) + ' → ' + Yof(haloPre));
  check('亮度上限 210：墨条本体照常替换，渗色带不再入选（实选像素变少）',
    near(await px(inkPt[0], inkPt[1]), [255, 214, 0, 255], 1) && s.selCount > 0 && s.selCount < selNoCut, '实选 ' + selNoCut + ' → ' + s.selCount);
  check('亮度上限 210：印刷黑字与近无彩的格线不受预处理影响',
    same(await px(printPt[0], printPt[1]), printOrig) && same(await px(gridPt[0], gridPt[1]), gridOrig));
  check('刚拖完滑杆：预览已更新，全分辨率结果标记为待重算', s.srcDirty === true);
  await settled();
  const haloC = await cpx(haloPt[0], haloPt[1]);
  check('松手 350ms 后全分辨率跟上：当前结果 = 预处理后的原图（渗色带灰、墨条原色、黑字与格线原样），与预览一致',
    isGray(haloC, 1) && near(haloC, haloPre, 1) && same(await cpx(inkPt[0], inkPt[1]), inkOrig) &&
    same(await cpx(gridPt[0], gridPt[1]), gridOrig) && same(await cpx(printPt[0], printPt[1]), printOrig),
    JSON.stringify([haloC, await cpx(inkPt[0], inkPt[1])]));

  // ---- 取样读的是处理后的图 ----
  await pickAt(haloPt[0], haloPt[1]);
  s = await st();
  check('亮度上限处理后取样：在渗色带上取到的是去色后的灰；红色墨条相对灰样本很远，不会被改',
    s.sample === hex({ r: haloC[0], g: haloC[1], b: haloC[2] }) && same(await px(inkPt[0], inkPt[1]), inkOrig), s.sample);

  // ---- 亮度上限 0：有颜色的像素全部去色（连墨条本身），红色样本的选区随之消失 ----
  await pickAt(inkPt[0], inkPt[1]);
  const sel210 = (await st()).selCount;
  await setRange('#rYcut', 0);
  const inkAt0 = await px(inkPt[0], inkPt[1]);
  check('亮度上限 0：有颜色的像素全部去色（墨条也变成等亮度的灰）→ 红色样本选不中任何像素，应用禁用',
    (await st()).selCount === 0 && await page.locator('#btnApply').isDisabled() && isGray(inkAt0, 1) && Math.abs(Yof(inkAt0) - Yof(inkOrig)) <= 1,
    JSON.stringify([inkOrig, inkAt0]));
  await setRange('#rYcut', 210);
  check('拉回 210：墨条恢复红色、选区恢复（与之前同一数值）', near(await px(inkPt[0], inkPt[1]), [255, 214, 0, 255], 1) && (await st()).selCount === sel210 && await page.locator('#btnApply').isEnabled());
  await settled();

  // ---- 关回 255：预处理完全可逆，原图没有被改动 ----
  await setRange('#rYcut', 255);
  await settled();
  check('亮度上限关回 255：渗色带回到原始的粉、墨条原色（预处理没有动原图）', same(await cpx(haloPt[0], haloPt[1]), haloOrig) && same(await cpx(inkPt[0], inkPt[1]), inkOrig));

  // ---- 先替换、后改亮度上限：结果必须等于「先对原图预处理、再叠加替换」----
  await pickAt(inkPt[0], inkPt[1]);       // 亮度上限关闭：先应用一步（墨条 → 黄，渗色带被连带替换成黄色雾）
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  const haloApplied = await cpx(haloPt[0], haloPt[1]), inkApplied = await cpx(inkPt[0], inkPt[1]);
  check('第 1 步（亮度上限关闭）：应用后墨条变黄，渗色带被一起替换成黄色雾',
    near(inkApplied, [255, 214, 0, 255], 2) && !isGray(haloApplied, 6) && !near(haloApplied, haloOrig, 6), JSON.stringify([inkApplied, haloApplied]));
  await setRange('#rYcut', 210);          // 现在才改亮度上限
  const haloRe = await px(haloPt[0], haloPt[1]), inkRe = await px(inkPt[0], inkPt[1]);
  check('先替换、后改亮度上限：渗色带 = 预处理后的灰（不是第 1 步留下的黄色雾，也不是原始的粉），墨条仍是黄色，步骤数不变',
    isGray(haloRe, 1) && Math.abs(Yof(haloRe) - Yof(haloOrig)) <= 1 && near(inkRe, [255, 214, 0, 255], 1) && (await st()).steps === 1,
    JSON.stringify([haloRe, inkRe]));
  await settled();
  check('…全分辨率重算后与预览一致', near(await cpx(haloPt[0], haloPt[1]), haloRe, 1) && near(await cpx(inkPt[0], inkPt[1]), [255, 214, 0, 255], 2));
  await page.click('#btnSave');
  await page.waitForFunction(() => window.__saved.done, null, { timeout: 30000 });
  await idle();
  out = await decodeSaved();
  const digestA = await savedDigest();
  check('导出（先替换后改亮度上限）：400×300，渗色带是灰、墨条是黄', out.w === 400 && out.h === 300 && isGray(await savedPx(205, 63), 1) && near(await savedPx(205, 50), [255, 214, 0, 255], 2),
    digestA + ' ' + JSON.stringify([await savedPx(205, 63), await savedPx(205, 50)]));

  // ---- 另一种顺序：先设亮度上限、再应用同一替换 → 与上面逐字节相同 ----
  await page.click('#btnUndo');
  await page.waitForFunction(() => window.__cf.state().historyLen === 0 && !window.__cf.state().busy, null, { timeout: 30000 });
  check('撤销第 1 步：回到预处理后的原图（渗色带灰、墨条原色）', isGray(await cpx(haloPt[0], haloPt[1]), 1) && same(await cpx(inkPt[0], inkPt[1]), inkOrig));
  await pickAt(inkPt[0], inkPt[1]);
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  await page.click('#btnSave');
  await page.waitForFunction(() => window.__saved.done, null, { timeout: 30000 });
  await idle();
  const digestB = await savedDigest();
  check('先设亮度上限再应用 ↔ 先应用再设亮度上限：两次导出逐字节相同', digestA === digestB, digestA + ' / ' + digestB);

  // ---- 再改回去：第 1 步的黄色雾原样回来（操作记录还在，只是换了底图）----
  await setRange('#rYcut', 255);
  await settled();
  check('亮度上限改回 255：第 1 步的结果原样回来（黄色雾、黄色墨条，与应用当时逐字节相同）',
    same(await cpx(haloPt[0], haloPt[1]), haloApplied) && same(await cpx(inkPt[0], inkPt[1]), inkApplied));
  await page.click('#btnUndo');
  await page.waitForFunction(() => window.__cf.state().historyLen === 0 && !window.__cf.state().busy, null, { timeout: 30000 });
  check('撤销：回到原图（渗色带 / 墨条 / 黑字 / 格线逐字节相同）',
    same(await cpx(haloPt[0], haloPt[1]), haloOrig) && same(await cpx(inkPt[0], inkPt[1]), inkOrig) &&
    same(await cpx(printPt[0], printPt[1]), printOrig) && same(await cpx(gridPt[0], gridPt[1]), gridOrig));

  // ---- 改完亮度上限立刻取色：必须读到重算后的全分辨率结果 ----
  await pickAt(inkPt[0], inkPt[1]);
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  await setRange('#rYcut', 210);
  await pickAt(haloPt[0], haloPt[1]);     // 不等 350ms 防抖，直接在渗色带上取色
  s = await st();
  const haloNow = await cpx(haloPt[0], haloPt[1]);
  check('改完亮度上限立刻取色：取到的是重算后的结果（渗色带的灰），不是旧结果里的黄色雾',
    isGray(haloNow, 1) && s.sample === hex({ r: haloNow[0], g: haloNow[1], b: haloNow[2] }) && s.srcDirty === false,
    s.sample + ' / 当前结果 ' + JSON.stringify(haloNow));
  await setRange('#rYcut', 255);
  await settled();
  check('亮度上限拉满 = 关闭（显示「关」）', (await st()).yCut === 255 && (await page.locator('#vYcut').textContent()) === '关');
  await setP('tol', 35);

  // ================= 透明 PNG =================
  await loadFixture('alpha.png');
  await pickAt(100, 75);
  await page.evaluate(() => window.__cf.setTarget('#ff0000'));
  await page.waitForTimeout(60);
  check('透明图：绿圆换成红色', near(await px(100, 75), [255, 0, 0, 255], 1) && (await px(10, 10))[3] === 0, JSON.stringify([await px(100, 75), await px(10, 10)]));
  await page.click('#btnSave');
  await page.waitForFunction(() => window.__saved.done, null, { timeout: 30000 });
  await idle();
  out = await decodeSaved();
  check('透明图：导出 PNG 保留 alpha（圆内不透明红、圆外全透明）', out.w === 200 && out.h === 150 && near(await savedPx(100, 75), [255, 0, 0, 255], 1) && (await savedPx(10, 10))[3] === 0,
    JSON.stringify([await savedPx(100, 75), await savedPx(10, 10)]));

  // ================= 换图：选错了随时换；有已应用但没保存的修改先确认 =================
  await loadFixture('basic.png');
  await pickAt(160, 200);
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  s = await st();
  check('换图：应用后没保存 → 记为「有没保存的修改」，换图按钮可点', s.unsaved === true && await page.locator('#btnOpen').isEnabled());
  await page.click('#btnOpen');
  check('换图：有没保存的修改 → 先弹确认层，图没换',
    await page.locator('#confirm').isVisible() && (await st()).name === 'basic.png' && (await page.locator('#confirm .cf-text').textContent()).indexOf('还没保存') >= 0);
  const cfBox = await page.locator('#confirm .cf-card').boundingBox();
  check('换图：确认卡片完整落在屏幕内', cfBox.x >= 0 && cfBox.x + cfBox.width <= 390.5 && cfBox.y >= 0 && cfBox.y + cfBox.height <= 844.5,
    'card ' + Math.round(cfBox.width) + '×' + Math.round(cfBox.height) + ' @' + Math.round(cfBox.x) + ',' + Math.round(cfBox.y));
  await page.screenshot({ path: path.join(TMP, 'shot-confirm.png') });
  await page.click('#cfCancel');
  check('换图：点「取消」→ 收起确认，图和修改都还在', await page.locator('#confirm').isHidden() && (await st()).name === 'basic.png' && (await st()).historyLen === 1);
  await page.click('#btnOpen');
  check('返回手势：确认层开着 → 收起并返回 true', await page.locator('#confirm').isVisible() && (await page.evaluate(() => window.__colorfilBack())) === true && await page.locator('#confirm').isHidden());
  check('返回手势：确认层关着 → 返回 false（交给系统）', (await page.evaluate(() => window.__colorfilBack())) === false);
  await page.click('#btnOpen');
  check('换图：有没保存的修改时再点「换图」仍先确认', await page.locator('#confirm').isVisible());
  let fc = null;
  [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#cfOk').click()]);   // 点了确认才弹选图器
  await fc.setFiles(path.join(FIX, 'ink.png'));
  await page.waitForFunction(() => { const t = window.__cf.state(); return t.loaded && t.name === 'ink.png' && !t.busy; }, null, { timeout: 30000 });
  s = await st();
  check('换图：点「换图」确认 → 打开系统选图 → 新图载入，回到初始状态（步骤清空、无未保存修改）',
    s.name === 'ink.png' && s.w === 400 && s.historyLen === 0 && s.sample === null && s.unsaved === false && await page.locator('#confirm').isHidden(), JSON.stringify([s.name, s.w, s.historyLen]));
  [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnOpen')]);
  check('换图：没有未保存的修改 → 不弹确认，直接打开选图', await page.locator('#confirm').isHidden());
  await fc.setFiles(path.join(FIX, 'alpha.png'));
  await page.waitForFunction(() => { const t = window.__cf.state(); return t.loaded && t.name === 'alpha.png' && !t.busy; }, null, { timeout: 30000 });
  check('换图：连着换第二张也正常', (await st()).name === 'alpha.png' && (await st()).w === 200);
  await pickAt(100, 75);
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 30000 });
  await page.click('#btnSave');
  await page.waitForFunction(() => window.__saved.done, null, { timeout: 30000 });
  await idle();
  s = await st();
  check('保存成功之后：不再算「没保存的修改」（步骤还在）', s.unsaved === false && s.historyLen === 1);
  [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnOpen')]);
  await fc.setFiles([]);
  await page.waitForTimeout(250);
  s = await st();
  check('保存后换图不再确认；在系统选图里取消（不选文件）→ 原图和修改都还在', await page.locator('#confirm').isHidden() && s.name === 'alpha.png' && s.historyLen === 1);

  // ================= 超大图：等比缩小到上限内 =================
  const tBig = Date.now();
  await loadFixture('big.jpg');
  const loadMs = Date.now() - tBig;
  s = await st();
  check('超大图：2000 万像素缩到 1600 万以内且比例不变', s.w * s.h <= 16000000 && s.w * s.h > 15900000 && Math.abs(s.w / s.h - 1.25) < 0.01 && s.pw === 1440,
    s.w + '×' + s.h + ' = ' + (s.w * s.h / 1e6).toFixed(2) + 'MP，预览 ' + s.pw + '×' + s.ph + '，载入 ' + loadMs + 'ms');
  check('超大图：载入时短暂提示已缩小（不常驻左上角）', (await page.locator('#toast').textContent()).indexOf('4472×3577') >= 0 && (await page.$('#meta')) === null,
    await page.locator('#toast').textContent());
  await pickAt(Math.round(s.w / 2), Math.round(s.h / 2));
  const pickBig = Date.now();
  await page.evaluate(() => window.__cf.setTarget('#00ff00'));
  const renderMs = Date.now() - pickBig;
  // 夹具是平滑渐变：预览像素 ≈ 取样点，输出应基本等于目标色（色度 23 → 136 的 5.8 倍提升，留 ±4 余量）
  const pvBig = await px(Math.round(s.w / 2), Math.round(s.h / 2));
  check('超大图：预览替换正常（取样处 ≈ 目标色）', near(pvBig, [0, 255, 0, 255], 4), JSON.stringify(pvBig) + ' 样本 ' + (await st()).sample + ' 预览重算约 ' + renderMs + 'ms');
  const tApply = Date.now();
  await page.click('#btnApply');
  await page.waitForFunction(() => window.__cf.state().historyLen === 1 && !window.__cf.state().busy, null, { timeout: 120000 });
  const applyBigMs = Date.now() - tApply;
  const cpBig = await cpx(Math.round(s.w / 2), Math.round(s.h / 2));
  check('超大图：全分辨率应用成功（' + Math.round(s.w * s.h / 1e6) + 'MP 耗时 ' + applyBigMs + 'ms）', near(cpBig, [0, 255, 0, 255], 2), JSON.stringify(cpBig));
  await page.click('#btnSave');
  await page.waitForFunction(() => window.__saved.done, null, { timeout: 120000 });
  await idle();
  const bigExport = await page.evaluate(() => ({ done: window.__saved.done, n: window.__saved.chunks.length, bytes: window.__saved.chunks.reduce((a, c) => a + c.length, 0) * 0.75, name: window.__saved.name }));
  check('超大图：导出成功（' + bigExport.n + ' 块，' + (bigExport.bytes / 1048576).toFixed(2) + 'MB，' + bigExport.name + '）', bigExport.done === true && bigExport.n >= 1 && bigExport.name.indexOf('big_colorfil_') === 0);

  // ================= 多块导出：带噪点的 300 万像素图 =================
  await loadFixture('noisy.jpg');
  s = await st();
  const ncx = 1000, ncy = 750, untouched = [30, 30];
  const nSample = await cpx(ncx, ncy), nUntouchedBefore = await cpx(30, 30);
  await pickAt(ncx, ncy);
  await page.evaluate(() => window.__cf.setTarget('#ff00ff'));
  await page.waitForTimeout(80);
  const untouchedPreview = await px(30, 30);
  // (30,30) 离样本色差大，不该入选：先确认它没被替换
  check('噪点图：容差 35 下远处像素不入选', near(untouchedPreview, nUntouchedBefore, 6), JSON.stringify([nUntouchedBefore, untouchedPreview]));
  await page.click('#btnSave');
  await page.waitForFunction(() => window.__saved.done, null, { timeout: 120000 });
  await idle();
  const chunkInfo = await page.evaluate(() => ({ n: window.__saved.chunks.length, lens: window.__saved.chunks.map(c => c.length) }));
  check('导出分块：大图走多块、每块等长（3 的倍数字节的 base64）', chunkInfo.n > 1 && chunkInfo.lens.slice(0, -1).every(l => l === chunkInfo.lens[0]) && chunkInfo.lens[0] % 4 === 0 && chunkInfo.lens[chunkInfo.lens.length - 1] <= chunkInfo.lens[0],
    chunkInfo.n + ' 块 × ' + chunkInfo.lens[0] + ' 字符，共 ' + (chunkInfo.lens.reduce((a, b) => a + b, 0) * 0.75 / 1048576).toFixed(2) + 'MB');
  out = await decodeSaved();
  check('噪点图：导出 PNG 尺寸 = 原图 2000×1500', out.w === 2000 && out.h === 1500, out.w + '×' + out.h);
  check('噪点图：取样点 = 目标色、未入选像素与当前结果逐字节一致（无损）', near(await savedPx(ncx, ncy), [255, 0, 255, 255], 2) && same(await savedPx(30, 30), nUntouchedBefore) && same(await savedPx(1999, 1499), await cpx(1999, 1499)),
    JSON.stringify([await savedPx(ncx, ncy), await savedPx(30, 30), nUntouchedBefore]));

  // ================= 横屏布局 =================
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForFunction(() => { const s = window.__cf.state(); return s.stage.w > s.stage.h; }, null, { timeout: 10000 });
  await page.waitForTimeout(120);
  const lay = await page.evaluate(() => {
    const r = id => document.getElementById(id).getBoundingClientRect();
    return { panel: r('panel'), stage: r('stage'), cv: r('cv'), vw: document.documentElement.clientWidth, vh: document.documentElement.clientHeight,
             sw: document.documentElement.scrollWidth, apply: r('btnApply') };
  });
  check('横屏：参数面板收到右侧竖列（300px）', Math.abs(lay.panel.width - 300) <= 0.5 && Math.abs(lay.panel.x + lay.panel.width - lay.vw) <= 0.5 && Math.abs(lay.panel.height - (lay.vh - 44)) <= 0.5,
    'panel x=' + lay.panel.x.toFixed(1) + ' w=' + lay.panel.width.toFixed(1) + ' h=' + lay.panel.height.toFixed(1));
  check('横屏：画布区占左侧剩余宽度且图像完整可见', Math.abs(lay.stage.width - (lay.vw - 300)) <= 0.5 && lay.cv.left >= lay.stage.left - 0.5 && lay.cv.right <= lay.stage.right + 0.5 && lay.cv.top >= lay.stage.top - 0.5 && lay.cv.bottom <= lay.stage.bottom + 0.5,
    'stage ' + lay.stage.width.toFixed(1) + '×' + lay.stage.height.toFixed(1) + ' cv ' + lay.cv.width.toFixed(1) + '×' + lay.cv.height.toFixed(1));
  check('横屏：页面无横向溢出', lay.sw <= lay.vw, 'scrollWidth=' + lay.sw);
  check('横屏：应用按钮在面板内可见', lay.apply.right <= lay.panel.right + 0.5 && lay.apply.bottom <= lay.panel.bottom + 0.5 && lay.apply.top >= lay.panel.top, 'apply bottom=' + lay.apply.bottom.toFixed(1));
  // 工具行 5 个控件逐个断言：完整落在面板内、互不重叠、同一控件不跨行被切
  const toolIds = ['#segMode', '#btnAdd', '#btnMask', '#btnCompare', '#btnFit'];
  const toolRects = [];
  for (const id of toolIds) toolRects.push({ id, ...(await page.locator(id).boundingBox()) });
  const inside = toolRects.every(r => r.x >= lay.panel.x - 0.5 && r.x + r.width <= lay.panel.right + 0.5 && r.y >= lay.panel.y && r.y + r.height <= lay.panel.bottom + 0.5);
  let overlap = false;
  for (let i = 0; i < toolRects.length; i++) for (let j = i + 1; j < toolRects.length; j++) {
    const a = toolRects[i], b = toolRects[j];
    if (a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5) overlap = true;
  }
  const fitBtn = toolRects[4], cmpBtn = toolRects[3], maskBtn = toolRects[2], segBtn = toolRects[0], addBtn = toolRects[1];
  const four = toolRects.slice(1);
  check('横屏：工具行 5 个控件全部完整可见、互不重叠', inside && !overlap,
    toolRects.map(r => r.id + '@' + Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + '×' + Math.round(r.height)).join('  '));
  check('横屏：「取色 / 移动」独占第一行（右侧面板顶部）', segBtn.y >= lay.panel.y - 0.5 && segBtn.y + segBtn.height <= lay.panel.y + 60, 'seg top=' + Math.round(segBtn.y) + ' 面板 top=' + Math.round(lay.panel.y));
  check('横屏：加选 / 选区 / 原图 / 适应 四个按钮在同一行靠右，整体位于「取色 / 移动」下方（适应不再被挤掉）',
    four.every(r => Math.abs(r.y - addBtn.y) <= 0.5) && addBtn.y >= segBtn.y + segBtn.height && four[0].x < four[1].x && four[1].x < four[2].x && four[2].x < four[3].x
    && Math.abs(fitBtn.x + fitBtn.width - (lay.panel.x + lay.panel.width - 10)) <= 0.5,
    '取色/移动 底=' + Math.round(segBtn.y + segBtn.height) + '  四按钮 top=' + Math.round(addBtn.y) + '  各 y=' + four.map(r => Math.round(r.y)).join(',')
    + '  适应右缘=' + Math.round(fitBtn.x + fitBtn.width) + '（面板内容区右缘 ' + Math.round(lay.panel.x + lay.panel.width - 10) + '）');
  await page.click('#btnFit');   // 被裁掉时点不到
  check('横屏：「适应」可点', true);
  const hfL = await headerFits();
  check('横屏：顶栏换图 / 撤销 / 保存 完整可见、不重叠', hfL.inside && hfL.noOverlap, JSON.stringify(hfL));
  await page.screenshot({ path: path.join(TMP, 'shot-landscape.png') });
  const dstBox2 = await page.locator('#boxDst').boundingBox();
  await page.mouse.click(dstBox2.x + 15, dstBox2.y + dstBox2.height / 2);
  const pkBox = await page.locator('#picker').boundingBox();
  check('横屏：颜色浮层完整落在屏幕内', pkBox.y >= 0 && pkBox.y + pkBox.height <= 390.5 && pkBox.x + pkBox.width <= 844.5 && pkBox.height <= 390.5,
    'picker ' + Math.round(pkBox.width) + '×' + Math.round(pkBox.height) + ' @y=' + Math.round(pkBox.y));
  await page.screenshot({ path: path.join(TMP, 'shot-landscape-picker.png') });
  await page.click('#pkDone');

  // ================= 小屏竖屏布局 =================
  await page.setViewportSize({ width: 360, height: 740 });
  // 等 resize 回调按新视口重算：小屏竖屏下面板在底部，stage 宽 = 360、高 ≥ 320（横屏时是 544×346）
  // （旧断言写的是 w > h，只有在回调还没跑、读到横屏旧值的瞬间才成立——赢了竞态才算过）
  await page.waitForFunction(() => { const s = window.__cf.state(); return s.stage.w <= 360 && s.stage.h >= 320; }, null, { timeout: 10000 });
  await page.waitForTimeout(120);
  const sp = await page.evaluate(() => {
    const r = id => document.getElementById(id).getBoundingClientRect();
    const tools = r('btnFit');
    return { panel: r('panel'), stage: r('stage'), tools, vw: document.documentElement.clientWidth, vh: document.documentElement.clientHeight, sw: document.documentElement.scrollWidth };
  });
  check('小屏竖屏：参数面板在底部且不出屏', sp.panel.bottom <= sp.vh + 0.5 && sp.panel.x === 0 && Math.abs(sp.panel.width - sp.vw) <= 0.5 && sp.panel.y >= 44, 'panel y=' + sp.panel.y.toFixed(1) + ' h=' + sp.panel.height.toFixed(1));
  check('小屏竖屏：工具行同一行、适应按钮贴面板右缘且不出屏', sp.tools.right <= sp.panel.right - 8 + 0.5 && sp.tools.right >= sp.panel.right - 12 && Math.abs(sp.tools.y - sp.panel.y - 8) <= 6 && sp.sw <= sp.vw, 'fit.right=' + sp.tools.right.toFixed(1) + ' panel.right=' + sp.panel.right.toFixed(1));
  const hfS = await headerFits();
  check('小屏竖屏（360 宽）：顶栏换图 / 撤销 / 保存 完整可见、不重叠', hfS.inside && hfS.noOverlap, JSON.stringify(hfS));
  check('小屏竖屏：画布区高度 ≥ 320px', sp.stage.height >= 320, 'stage h=' + sp.stage.height.toFixed(1));
  await page.screenshot({ path: path.join(TMP, 'shot-small.png') });

  // ================= 记忆参数 =================
  await page.reload();
  await page.waitForFunction(() => !!window.__cf);
  s = await st();
  check('刷新后：目标色 / 容差 / 羽化 / 亮度上限恢复（最近一次改动是噪点图上设的 #FF00FF）', s.target === '#ff00ff' && s.tol === 35 && s.feather === 20 && s.yCut === 255, JSON.stringify([s.target, s.tol, s.feather]));
  check('刷新后：回到空状态', s.loaded === false && await page.locator('#pickBtn').isVisible());

  const [fc0] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnOpen')]);
  await fc0.setFiles(path.join(FIX, 'alpha.png'));
  await page.waitForFunction(() => { const t = window.__cf.state(); return t.loaded && t.name === 'alpha.png' && !t.busy; }, null, { timeout: 30000 });
  check('空状态：顶栏「换图」等同「选择图片」，能直接选图', (await st()).name === 'alpha.png' && await page.locator('#panel').isVisible());

  check('全程无 JS 报错', errors.length === 0, errors.join(' | ').slice(0, 400));

  console.log('\n' + pass + ' 项通过，' + fail + ' 项失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
