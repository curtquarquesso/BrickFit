#!/usr/bin/env python3
"""Prepare the LDraw test libraries used by the reference-brick tests.

No LDraw part files are stored in this repository. This script downloads the public LDraw complete
library (https://library.ldraw.org/library/updates/complete.zip, CC BY 2.0 / CC BY 4.0) into
tests/.cache/ (git-ignored) and builds:
  tests/.cache/ldraw_lib        a small Stud.io-style library with the test parts and their subfiles
  tests/.cache/big_lib/ldraw    a large Stud.io-style library (real parts plus generated dummy files)
Set LDRAW_ZIP=/path/to/complete.zip to use an already downloaded archive instead.
Exit code 3 means the library could not be obtained (the caller then skips the library tests).
"""
import io, os, shutil, sys, zipfile, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
SRC = os.path.join(CACHE, "ldraw")
LIB = os.path.join(CACHE, "ldraw_lib")
BIG = os.path.join(CACHE, "big_lib", "ldraw")
URL = "https://library.ldraw.org/library/updates/complete.zip"

def have_lib():
    return os.path.isfile(os.path.join(SRC, "LDConfig.ldr")) and os.path.isdir(os.path.join(SRC, "parts"))

def obtain():
    if have_lib():
        return True
    os.makedirs(CACHE, exist_ok=True)
    zpath = os.environ.get("LDRAW_ZIP") or os.path.join(CACHE, "complete.zip")
    if not os.path.isfile(zpath):
        try:
            print("downloading", URL)
            req = urllib.request.Request(URL, headers={"User-Agent": "BrickFit-tests"})
            with urllib.request.urlopen(req, timeout=120) as r, open(zpath, "wb") as f:
                shutil.copyfileobj(r, f)
        except Exception as e:
            print("could not download the LDraw library:", e)
            return False
    try:
        with zipfile.ZipFile(zpath) as z:
            z.extractall(CACHE)
    except Exception as e:
        print("could not extract", zpath, e)
        return False
    return have_lib()

TOP = ["3062b", "4740", "3960", "3958", "4589", "3943", "6141", "4032", "50950", "32062", "18674", "3941", "98138", "5404",
       "87580", "4073", "3794", "3795", "85984", "3062a", "54200", "3024", "3005", "3710", "3001", "3020", "4070", "99780", "6091", "4286"]
DIRS = ["parts", "parts/s", "parts/s/48", "p", "p/8", "p/48", "p/4", "UnOfficial/parts", "UnOfficial/parts/s", "UnOfficial/p", "UnOfficial/p/8", "UnOfficial/p/48", "LEGO", "models"]

def find(ref):
    r = ref.replace("\\", "/").lower()
    if not r.endswith((".dat", ".ldr")):
        r += ".dat"
    if r.startswith("s/"):
        cands = ["parts/" + r, "UnOfficial/parts/" + r]
    elif r[:3] in ("48/", "8/", "4/"):
        cands = ["p/" + r, "UnOfficial/p/" + r]
    else:
        cands = [r] + [d + "/" + r for d in DIRS]
    for c in cands:
        p = os.path.join(SRC, c)
        if os.path.isfile(p):
            return c
        d, b = os.path.split(p)
        if os.path.isdir(d):
            for f in os.listdir(d):
                if f.lower() == b and os.path.isfile(os.path.join(d, f)):
                    return os.path.relpath(os.path.join(d, f), SRC)
    return None

def closure(seeds):
    seen, queue, missing = set(), list(seeds), []
    while queue:
        ref = queue.pop()
        c = find(ref)
        if not c:
            missing.append(ref); continue
        if c in seen:
            continue
        seen.add(c)
        for l in open(os.path.join(SRC, c), encoding="utf-8", errors="replace"):
            t = l.split()
            if t and t[0] == "1" and len(t) >= 15:
                queue.append(" ".join(t[14:]))
    return seen, missing

def build_small():
    seen, missing = closure([t + ".dat" for t in TOP])
    extra, m2 = closure(["3063b.dat", "25269.dat"])
    seen |= extra; missing += m2
    shutil.rmtree(LIB, ignore_errors=True)
    for c in sorted(seen):
        dst = os.path.join(LIB, c); os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(os.path.join(SRC, c), dst)
        b = os.path.basename(c)
        for res in ("8", "48"):
            s = os.path.join(SRC, "p", res, b); d = os.path.join(LIB, "p", res, b)
            if c.startswith("p/") and os.path.isfile(s) and not os.path.exists(d):
                os.makedirs(os.path.dirname(d), exist_ok=True); shutil.copy2(s, d)
    shutil.copy2(os.path.join(SRC, "LDConfig.ldr"), os.path.join(LIB, "LDConfig.ldr"))
    # Generated stand-ins so the unofficial and LEGO folders exist and are tagged by the indexer.
    os.makedirs(os.path.join(LIB, "UnOfficial", "parts"), exist_ok=True)
    os.makedirs(os.path.join(LIB, "LEGO"), exist_ok=True)
    with open(os.path.join(LIB, "UnOfficial", "parts", "utest0001.dat"), "w") as f:
        f.write("0 Test Unofficial Part\n0 Name: utest0001.dat\n3 16 -10 0 -10 10 0 -10 10 0 10\n")
    with open(os.path.join(LIB, "LEGO", "ltest0001.dat"), "w") as f:
        f.write("0 Test LEGO Folder Part\n0 Name: ltest0001.dat\n3 16 -10 0 -10 10 0 -10 10 0 10\n")
    n = sum(len([f for f in fs if f.endswith(".dat")]) for _, _, fs in os.walk(LIB))
    print("small test library:", n, "part files; missing:", missing)

def dummy(i, kind):
    return ("0 " + kind + " Dummy " + str(i) + "\n0 Name: dummy" + str(i) + ".dat\n0 BFC CERTIFY CCW\n"
            "1 16 0 0 0 1 0 0 0 1 0 0 0 1 stud.dat\n3 16 -10 0 -10 10 0 -10 10 0 10\n"
            "4 16 -10 0 -10 10 0 -10 10 0 10 -10 0 10\n" + "0 // padding ".ljust(600, "x") + "\n")

def build_big():
    shutil.rmtree(os.path.dirname(BIG), ignore_errors=True)
    for d in ["parts/s", "UnOfficial/parts/s", "LEGO", "p/8", "p/48", "p/4", "connectivity", "collider"]:
        os.makedirs(os.path.join(BIG, d), exist_ok=True)
    shutil.copy2(os.path.join(SRC, "LDConfig.ldr"), os.path.join(BIG, "LDConfig.ldr"))
    def names(d):
        p = os.path.join(SRC, d)
        return sorted(f for f in os.listdir(p) if f.endswith(".dat")) if os.path.isdir(p) else []
    top = 0
    for d in ["parts", "parts/s", "p", "p/8", "p/48"]:
        for f in names(d):
            shutil.copy2(os.path.join(SRC, d, f), os.path.join(BIG, d, f))
        if d == "parts":
            top = len(names(d))
    i = 0
    while top < 12200:
        open(os.path.join(BIG, "parts", "d%d.dat" % i), "w").write(dummy(i, "Brick")); top += 1; i += 1
    for i in range(24000):
        open(os.path.join(BIG, "UnOfficial/parts", "u%d.dat" % i), "w").write(dummy(i, "Plate"))
    for i in range(8000):
        open(os.path.join(BIG, "UnOfficial/parts/s", "u%ds01.dat" % i), "w").write(dummy(i, "Subfile"))
    for i in range(16):
        open(os.path.join(BIG, "LEGO", "l%d.dat" % i), "w").write(dummy(i, "LEGO"))
    for i in range(3000):
        open(os.path.join(BIG, "connectivity", "c%d.conn" % i), "w").write("dummy")
    print("large test library: top-level parts", top + 24000 + 16)

if __name__ == "__main__":
    if not obtain():
        sys.exit(3)
    build_small()
    if "--no-big" not in sys.argv:
        build_big()
