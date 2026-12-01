"""把截图缩到 1600px 宽并做隐私打码（本地路径里的用户名），输出到 docs/screenshots/。"""
import pathlib
from PIL import Image

ROOT = pathlib.Path(r"C:\Users\jz\Desktop\llm-api-monitor\docs\screenshots")
TARGET_W = 1600

# 路径里的用户名不在这里打码：截图前已用 capture-shots2.mjs 把 DOM 文本
# 中的 C:\Users\<name> 统一替换成 C:\Users\user（Pillow 画方块会糊掉界面）。


for p in sorted(ROOT.glob("*.png")):
    if p.name.startswith("_"):
        continue
    img = Image.open(p).convert("RGB")
    if img.width > TARGET_W:
        h = round(img.height * TARGET_W / img.width)
        img = img.resize((TARGET_W, h), Image.LANCZOS)
    out = p.with_suffix(".png")
    img.save(out, format="PNG", optimize=True)
    print(f"{out.name}: {img.width}x{img.height} {out.stat().st_size // 1024} KB")
