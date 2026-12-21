from PIL import Image
import os

src = r"C:\Users\lenovo\Desktop\生物信息学\seqalign-lab\docs\images"
out = r"C:\Users\lenovo\Desktop\生物信息学\seqalign-lab\docs\paper\figures"
os.makedirs(out, exist_ok=True)

jobs = [
    ("screenshot-overview.png", (0, 0, 1360, 770), "fig-1-interface.png"),
    ("screenshot-overview.png", (0, 858, 1360, 1755), "fig-2-band-dp.png"),
    ("screenshot-sars-seeded.png", (0, 575, 1360, 1272), "fig-3-sars.png"),
]
for name, box, dst in jobs:
    im = Image.open(os.path.join(src, name)).convert("RGB")
    c = im.crop(box)
    c.save(os.path.join(out, dst), optimize=True)
    print(dst, c.size)
