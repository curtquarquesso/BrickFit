import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGBA")
bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
g = Image.alpha_composite(bg, im).convert("L"); h = g.histogram()
print(1 - sum(h[245:]) / sum(h))
