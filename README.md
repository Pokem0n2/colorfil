# colorfil

取色替换（Android WebView 壳 APK，aarch64 本地构建）。对标 Photoshop 的「替换颜色」：
吸管取色 → 按色差圈出选区 → 换成目标色，原有明暗与纹理保留。

## 功能

- **取色**：手指按在图上出放大镜（11×11 源像素、中心格即取样点），松手定为「原色」；「加选」可再补最多 8 个样本（一件衣服的暗部 / 亮部各取一点即可整片覆盖）
- **替换**：容差（色差阈值）、羽化（选区软边）、明度（−100 ~ +100）三个滑杆，实时预览；取样点输出即目标色，其余像素按各自的明暗 / 色度等比还原
- **目标色**：色相条 + 饱和度 / 明度面板、HEX 输入、12 个常用色；点色块上的 HEX 胶囊复制色值
- **选区**：黑白蒙版视图（白 = 会被替换），调容差时看边界
- **原图**：按住看最初的原图，松手回到当前效果（对比整体改动）
- **应用 / 撤销 / 重置**：一次替换一种颜色，可多步叠加（5 步撤销）；重置回原图且可撤销
- **保存**：导出全分辨率 PNG 到相册 `Pictures/Colorfil`（文件名 `原名_colorfil_时间戳.png`）
- 图片超过 1600 万像素自动等比缩小；透明 PNG 的 alpha 原样保留
- 竖屏 / 横屏两套布局；容差 / 羽化 / 目标色记忆

## 用法

1. 「选择图片」从文件选择器选一张图
2. 「取色」模式下按住图上要换掉的颜色拖动，松手取样
3. 点「替换为」选目标色，拖容差 / 羽化 / 明度到满意（可开「选区」看边界）
4. 「应用」固化这一步，再取下一种颜色；「保存」导出
5. 单指拖动 = 取色（取色模式）或平移（移动模式），双指捏合缩放，「适应」回到整图

## 算法

全部在 YCbCr（BT.601）里做，亮度与色度分离：

- **色差** = 色相项（两色度向量夹角一半的正弦，取 0.75 次幂放大中小色相差；两边平均色度越低越淡出——灰与灰没有色相可谈）
  ＋ 色度差 ＋ 亮度差；后两项权重随样本的「有彩色程度」上调，所以灰样本靠深浅区分、彩样本靠色相区分。
  实测（`tests/metric.js`）：红衣服样本下暗部 / 亮部 / 高光在容差 29 以内全覆盖，肤色 45、白墙 43、橙色 51 才会误入
- **替换**：把像素的色度向量旋转「样本色相 → 目标色相」的角度并按「目标色度 / 样本色度」缩放（材质自身的色相渐变得以保留）；
  亮度走仿射映射把样本亮度对到目标亮度，斜率尽量保持 1 且不冲出 [0,255]，下限 0.35 保住纹理
- 预览在长边 ≤ 1440 的缩小图上实时算；「应用 / 保存」时对全分辨率按行分块跑同一套函数

## 构建

依赖：aarch64 主机 + box64、Android cmdline-tools（build-tools 34.0.0、platforms;android-34）、JDK。

先打 tag（版本号从 `git describe` 推导），再：

```bash
bash apk/build.sh
```

产物：`colorfil-vX.Y.Z.apk`（versionCode = major×10000 + minor×100 + patch）。
应用真身在仓库根 `colorfil.html`，构建时拷入 `apk/assets/index.html`（单一事实源）。

## 测试

```bash
node tests/metric.js            # 算法数值校验（直接执行 HTML 里的同一份核函数）
node tests/make_icons.js        # 重新生成 API 21-25 的旧版启动图标
mkdir -p tests/tmp && TMPDIR=$PWD/tests/tmp node tests/smoke.js   # 端到端冒烟（无头 Chromium）
~/comfyui-env/bin/python3 tests/make_fixtures.py                 # 重新生成冒烟夹具
```

`tests/fixtures/big.jpg`（2000 万像素）体积大不入库，由 `make_fixtures.py` 生成。

## 原生桥

页面只依赖 `window.Android` 三个方法 + 返回钩子：

| 方法 | 用途 |
|------|------|
| `beginImage(mime, name)` / `appendImage(base64)` / `finishImage()` | PNG 按 384KB 分块过桥（整张几十 MB 的字符串一次过桥不稳），写入相册 |
| `copyToClipboard(text)` | `file://` 下 `navigator.clipboard` / `execCommand` 都被拒时的兜底 |
| `window.__colorfilBack()` | 系统返回手势：浮层开着先收浮层（返回 true），否则退出 |

无桥时（普通浏览器打开）自动降级：保存走 `<a download>`。

## 版本

- v0.1.0 首版：取色（放大镜 + 加选）、容差 / 羽化 / 明度、选区视图、按住看原图、多步应用 / 撤销 / 重置、全分辨率 PNG 导出、横竖屏布局

## 致谢

吸管图标来自 [Lucide](https://lucide.dev)（ISC License）。
