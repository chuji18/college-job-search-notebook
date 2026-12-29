# -*- coding: utf-8 -*-
"""生成应用图标：温暖纸质本风格
输出：app-icon.ico、public/favicon.png、public/icon-192.png、public/icon-512.png、build/icon-1024.png
用法（在项目根目录执行）：python build/gen_icon.py（需要 Pillow）
"""
import os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def out(*parts):
    return os.path.join(ROOT, *parts)
from PIL import Image, ImageDraw, ImageFilter, ImageChops

S = 2048          # 超采样画布
U = S / 1024.0    # 以 1024 为设计基准


def px(v):
    return int(round(v * U))


INK = (38, 35, 29, 255)
ACCENT = (180, 85, 60, 255)
ACCENT_DARK = (154, 68, 46, 255)
PAPER = (253, 246, 230, 255)
PAPER_SHADE = (240, 225, 198, 255)
LINE = (206, 190, 164, 255)
STITCH = (214, 192, 160, 255)

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

# ---------- 背景：陶土色圆角方块 + 竖向渐变 ----------
bg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(bg)
top = (198, 96, 66)
bottom = (154, 66, 44)
for y in range(S):
    t = y / (S - 1)
    r = int(top[0] + (bottom[0] - top[0]) * t)
    g = int(top[1] + (bottom[1] - top[1]) * t)
    b = int(top[2] + (bottom[2] - top[2]) * t)
    d.line([(0, y), (S, y)], fill=(r, g, b, 255))

mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=px(228), fill=255)
img.paste(bg, (0, 0), mask)

# 左上角柔光
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(glow).ellipse([px(-160), px(-260), px(560), px(420)], fill=(255, 236, 214, 46))
glow = glow.filter(ImageFilter.GaussianBlur(px(60)))
img = Image.alpha_composite(img, Image.composite(glow, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))

# ---------- 本子阴影 ----------
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle(
    [px(224), px(178), px(830), px(896)], radius=px(48), fill=(60, 30, 18, 80)
)
shadow = shadow.filter(ImageFilter.GaussianBlur(px(26)))
img = Image.alpha_composite(img, shadow)

# ---------- 纸张 ----------
d = ImageDraw.Draw(img)
d.rounded_rectangle([px(208), px(148), px(816), px(876)], radius=px(46), fill=PAPER)
d.rounded_rectangle([px(208), px(148), px(816), px(876)], radius=px(46), outline=(222, 202, 170, 255), width=px(5))

# 书脊
d.rounded_rectangle([px(224), px(164), px(332), px(860)], radius=px(32), fill=PAPER_SHADE)
# 装订线（小圆点）
for i in range(5):
    y = 290 + i * 128
    d.ellipse([px(266), px(y), px(266) + px(18), px(y) + px(18)], fill=STITCH)

# 书写线条：一条赤陶色标题 + 三条浅色正文
def bar(x1, y1, w, h, color, r=None):
    d.rounded_rectangle([px(x1), px(y1), px(x1 + w), px(y1 + h)], radius=px(r if r else h / 2), fill=color)

bar(370, 286, 196, 42, ACCENT)
bar(370, 404, 292, 30, LINE)
bar(370, 500, 292, 30, LINE)
bar(370, 596, 226, 30, LINE)

# 书签丝带
ribbon = [
    (px(700), px(148)),
    (px(782), px(148)),
    (px(782), px(392)),
    (px(741), px(342)),
    (px(700), px(392)),
]
d.polygon(ribbon, fill=ACCENT_DARK)
# 丝带高光
d.polygon([(px(700), px(148)), (px(718), px(148)), (px(718), px(360)), (px(700), px(392))], fill=(196, 100, 74, 255))

# 顶部纸边高光
topshade = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(topshade).rounded_rectangle([px(208), px(148), px(816), px(250)], radius=px(46), fill=(120, 90, 60, 26))
topshade = topshade.filter(ImageFilter.GaussianBlur(px(22)))
page_mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(page_mask).rounded_rectangle([px(208), px(148), px(816), px(876)], radius=px(46), fill=255)
img = Image.alpha_composite(img, Image.composite(topshade, Image.new('RGBA', (S, S), (0, 0, 0, 0)), page_mask))
d = ImageDraw.Draw(img)

# ---------- 输出 ----------
big = img.resize((1024, 1024), Image.LANCZOS)
big.save(out("public", "favicon.png"))
big.resize((192, 192), Image.LANCZOS).save(out("public", "icon-192.png"))
big.resize((512, 512), Image.LANCZOS).save(out("public", "icon-512.png"))
os.makedirs(out("build"), exist_ok=True)
big.save(out("build", "icon-1024.png"))

sizes = [256, 128, 64, 48, 32, 24, 16]


def write_ico(master, path, sizes):
    """写标准 ICO：256 用 PNG（体积小），其余用 32 位 BMP(DIB)。
    注意 biSizeImage 只算 XOR 数据，且目录按小到大排序 —— 这两点不对时
    Windows 资源管理器会解析失败、退回显示默认的空白文件图标。"""
    import struct
    import io

    frames = []
    for s in sizes:
        im = master.resize((s, s), Image.LANCZOS).convert("RGBA")
        if s >= 256:
            buf = io.BytesIO()
            im.save(buf, format="PNG")
            frames.append((s, buf.getvalue()))
            continue
        px = im.load()
        xor = bytearray()
        for y in range(s - 1, -1, -1):
            for x in range(s):
                r, g, b, a = px[x, y]
                xor += bytes((b, g, r, a))
        mask_row = ((s + 31) // 32) * 4
        mask = bytes(mask_row * s)
        header = struct.pack(
            "<IiiHHIIiiII", 40, s, s * 2, 1, 32, 0, len(xor), 0, 0, 0, 0
        )
        frames.append((s, header + bytes(xor) + mask))

    frames.sort(key=lambda f: f[0])  # 小尺寸在前
    count = len(frames)
    offset = 6 + 16 * count
    out = bytearray(struct.pack("<HHH", 0, 1, count))
    for s, data in frames:
        out += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    for _, data in frames:
        out += data
    with open(path, "wb") as f:
        f.write(out)


write_ico(big, out("app-icon.ico"), sizes)

# 小尺寸预览拼图，便于肉眼检查
preview = Image.new("RGBA", (560, 150), (246, 241, 231, 255))
x = 10
for sz in (128, 64, 48, 32, 24, 16):
    ic = big.resize((sz, sz), Image.LANCZOS)
    preview.alpha_composite(ic, (x, 10))
    x += sz + 14
preview.save(out("build", "icon-preview.png"))
print("app-icon.ico / public/favicon.png / build/icon-1024.png 已生成")
