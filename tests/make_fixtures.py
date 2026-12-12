# 生成冒烟测试用的夹具图与安卓旧版启动图标页素材。
# 用法：~/comfyui-env/bin/python3 tests/make_fixtures.py
#   basic.png  600×400：米色底 + 带明暗渐变的红块 + 纯蓝块（已知答案，断言用）
#   alpha.png  200×150：透明底 + 绿色圆（验 alpha 保留）
#   big.jpg   5000×4000：2000 万像素（验超限等比缩小，体积大不入库）
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'fixtures')
os.makedirs(OUT, exist_ok=True)

# ---------- basic.png ----------
W, H = 600, 400
im = Image.new('RGB', (W, H), (230, 215, 185))
px = im.load()
for x in range(40, 280):          # 红块：左暗 (120,15,15) → 右亮 (250,150,150)
    t = (x - 40) / 239.0
    r = round(120 + t * 130)
    g = round(15 + t * 135)
    b = g
    for y in range(40, 360):
        px[x, y] = (r, g, b)
d = ImageDraw.Draw(im)
d.rectangle([320, 40, 559, 359], fill=(30, 80, 220))   # 蓝块
im.save(os.path.join(OUT, 'basic.png'), optimize=True)

# ---------- alpha.png ----------
a = Image.new('RGBA', (200, 150), (0, 0, 0, 0))
ImageDraw.Draw(a).ellipse([50, 25, 149, 124], fill=(40, 170, 70, 255))
a.save(os.path.join(OUT, 'alpha.png'), optimize=True)

# ---------- big.jpg ----------
# 先画 1/8 小图再用 BILINEAR 放大到 5000×4000（平滑的竖向渐变色带，生成快）
small = Image.new('RGB', (625, 500))
sp = small.load()
for y in range(500):
    shade = round(255 * y / 499)
    for x in range(625):
        sp[x, y] = (shade, 120, 220 - shade // 2)
big = small.resize((5000, 4000), Image.BILINEAR)
big.save(os.path.join(OUT, 'big.jpg'), quality=85)

# ---------- noisy.jpg ----------
# 带随机噪点的 300 万像素图：PNG 压不动，专门压「导出分块」路径（平滑图只导出 1 块）
import random
random.seed(20261212)
noisy = Image.new('RGB', (2000, 1500))
np_ = noisy.load()
for y in range(1500):
    base = (90 + y // 12, 140, 200 - y // 12)
    for x in range(2000):
        n_ = random.randint(-14, 14)
        np_[x, y] = (max(0, min(255, base[0] + n_)), max(0, min(255, base[1] + n_)), max(0, min(255, base[2] + n_)))
noisy.save(os.path.join(OUT, 'noisy.jpg'), quality=92)

for n in ('basic.png', 'alpha.png', 'big.jpg', 'noisy.jpg'):
    p = os.path.join(OUT, n)
    print(n, os.path.getsize(p), 'bytes', Image.open(p).size, Image.open(p).mode)
