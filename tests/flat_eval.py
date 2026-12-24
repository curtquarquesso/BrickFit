# Evaluate the page's LDraw flattening against LeoCAD's own rendering of the same parts.
# Flattened geometry is written as an unofficial part (flat_<part>.dat) inside a copy of the test library, and both are
# rendered by LeoCAD with the same camera. usage: flat_eval.py 3062b.dat ...
import sys, os, subprocess, shutil
from PIL import Image
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); O = ROOT + "/tests/out_bricks"; LIB = ROOT + "/tests/.cache/ldraw_lib"
CMP = O + "/cmp_lib"
if os.path.isdir(CMP): shutil.rmtree(CMP)
shutil.copytree(LIB, CMP)
def render(src, png):
    subprocess.run(f"QT_QPA_PLATFORM=offscreen leocad -l {CMP} -i {png} -w 400 -h 400 --camera-angles 30 40 --shading full {src}", shell=True, capture_output=True)
def load(p):
    A = Image.open(p).convert("RGBA"); W = Image.new("RGBA", A.size, (255, 255, 255, 255)); return np.asarray(Image.alpha_composite(W, A).convert("RGB")).astype(int)
names = sys.argv[1:]
for f in names:
    shutil.copy2(os.path.join(O, "flat_" + f), os.path.join(CMP, "parts", "flat_" + f))
    for kind, ref in (("flat", "flat_" + f), ("orig", f)):
        m = os.path.join(O, "cmp_" + kind + "_" + f + ".mpd")
        open(m, "w").write("0 FILE main.ldr\n1 7 0 0 0 1 0 0 0 1 0 0 0 1 " + ref + "\n")
        render(m, os.path.join(O, "cmp_" + kind + "_" + f + ".png"))
ious = []
for f in names:
    a_ = load(os.path.join(O, "cmp_flat_" + f + ".png")); b_ = load(os.path.join(O, "cmp_orig_" + f + ".png"))
    ma = (np.abs(a_ - 255).sum(2) > 30); mb = (np.abs(b_ - 255).sum(2) > 30)
    iou = (ma & mb).sum() / max(1, (ma | mb).sum()); diff = (np.abs(a_ - b_).sum(2) > 40).mean()
    ious.append(iou); print(f, "silhouette IoU %.4f" % iou, "pixel diff %.4f" % diff)
W = Image.new("RGB", (len(names) * 400, 800), "white")
for i, f in enumerate(names):
    W.paste(Image.open(os.path.join(O, "cmp_orig_" + f + ".png")).convert("RGBA"), (i * 400, 0)); W.paste(Image.open(os.path.join(O, "cmp_flat_" + f + ".png")).convert("RGBA"), (i * 400, 400))
W.save(ROOT + "/tests/screens/parser_vs_leocad.png")
print("MIN_IOU %.4f" % min(ious))
