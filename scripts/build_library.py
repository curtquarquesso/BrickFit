#!/usr/bin/env python3
"""Build the hosted LDraw library bundles for BrickFit.

Reads the official LDraw complete library zip (and optionally the LDraw Parts Tracker
unofficial zip) directly from zip archives without extracting tens of thousands of files
to disk. Outputs into <out>/library/<release>/:
  - index.json.gz      compact search index (file, desc, category, keywords, firstDate)
  - manifest.json.gz   mapping of normalized LDraw path -> bundle index
  - bundles/*.json.gz  gzipped JSON maps of {path: raw_dat_text} (preserving !LICENSE headers)
  - meta.json          release metadata & stats
  - CAreadme.txt, CAlicense.txt, CAlicense4.txt (copied from the zip)

Updates <out>/library/latest.json atomically and prunes old releases, keeping only the
last 2 official and last 2 unofficial releases.
"""
import argparse, datetime, gzip, hashlib, json, os, re, shutil, sys, urllib.request, zipfile

OFFICIAL_URL = "https://library.ldraw.org/library/updates/complete.zip"
UNOFFICIAL_URL = "https://library.ldraw.org/library/unofficial/ldrawunf.zip"

LICENSE_FILES = ("CAreadme.txt", "CAlicense.txt", "CAlicense4.txt", "Readme.txt")
RE_UPDATE = re.compile(r"\bUPDATE\s+(\d{4}-\d{2})\b")
RE_HISTORY = re.compile(r"^0\s+!HISTORY\s+(\d{4}-\d{2}-\d{2})\b")
RE_CATEGORY = re.compile(r"^0\s+!CATEGORY\s+(.+)$")
RE_KEYWORDS = re.compile(r"^0\s+!KEYWORDS\s+(.+)$")
RE_ORG = re.compile(r"^0\s+!LDRAW_ORG\s+(.+)$")


def download(url, dest):
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    tmp = dest + ".part"
    print(f"Downloading {url} -> {dest}", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "BrickFit-LibraryBuilder/1.0"})
    with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, 1024 * 1024)
    os.replace(tmp, dest)
    return dest


def norm_zip_path(name, strip_prefix):
    p = name.replace("\\", "/").lstrip("/")
    if strip_prefix and p.lower().startswith(strip_prefix):
        p = p[len(strip_prefix):]
    return p


def parse_header(text):
    desc = ""
    cat = ""
    kws = []
    hist_dates = []
    org_update = ""
    org_original = False
    for i, raw in enumerate(text.splitlines()):
        line = raw.lstrip("\ufeff").strip()
        if not line:
            continue
        if not desc:
            if line.startswith("0"):
                desc = line[1:].strip()
            else:
                break
            continue
        if not line.startswith("0"):
            break
        if line.startswith("0 !CATEGORY"):
            m = RE_CATEGORY.match(line)
            if m:
                cat = m.group(1).strip()
        elif line.startswith("0 !KEYWORDS"):
            m = RE_KEYWORDS.match(line)
            if m:
                kws.append(m.group(1).strip())
        elif line.startswith("0 !HISTORY"):
            m = RE_HISTORY.match(line)
            if m:
                hist_dates.append(m.group(1))
        elif line.startswith("0 !LDRAW_ORG"):
            m = RE_UPDATE.search(line)
            if m:
                org_update = m.group(1)
            elif "ORIGINAL" in line:
                org_original = True
        if i > 80:
            break
    # First-release estimate: earliest !HISTORY date if present, else UPDATE YYYY-MM -> YYYY-MM-01.
    # Classic ORIGINAL parts with no history get "" (pre-Stud.io baseline).
    first_date = ""
    if hist_dates:
        first_date = min(hist_dates)
    elif org_update:
        first_date = org_update + "-01"
    elif org_original:
        first_date = "2000-01-01"
    return desc, cat, ", ".join(kws), first_date, org_update


def bucket_name(rel_lower, parts_buckets=128, sub_buckets=48):
    if rel_lower == "ldconfig.ldr":
        return "p_core"
    if rel_lower.startswith("p/48/"):
        return "p_48"
    if rel_lower.startswith("p/"):
        return "p_core"
    if rel_lower.startswith("parts/s/"):
        h = int(hashlib.md5(rel_lower.encode()).hexdigest()[:8], 16) % sub_buckets
        return f"sub_{h:02d}"
    if rel_lower.startswith("parts/"):
        h = int(hashlib.md5(rel_lower.encode()).hexdigest()[:8], 16) % parts_buckets
        return f"parts_{h:03d}"
    return "p_core"


def build_one(zip_path, lib_root, kind, source_url, release_override=None):
    assert kind in ("official", "unofficial")
    t0 = datetime.datetime.now(datetime.timezone.utc)
    buckets = {}
    index_rows = []
    max_update = ""
    license_texts = {}
    newest_dt = (1980, 1, 1, 0, 0, 0)

    with zipfile.ZipFile(zip_path, "r") as z:
        infos = z.infolist()
        strip_prefix = "ldraw/" if any(i.filename.lower().startswith("ldraw/parts/") for i in infos) else ""

        for info in infos:
            if info.is_dir():
                continue
            if info.date_time > newest_dt:
                newest_dt = info.date_time
            rel = norm_zip_path(info.filename, strip_prefix)
            rel_l = rel.lower()

            # Capture top-level license/readme files
            if "/" not in rel and rel in LICENSE_FILES:
                license_texts[rel] = z.read(info)
                continue
            if "/" not in rel and rel_l in [x.lower() for x in LICENSE_FILES]:
                for lf in LICENSE_FILES:
                    if lf.lower() == rel_l:
                        license_texts[lf] = z.read(info)
                        break
                continue

            # Keep LDConfig.ldr, parts/**.dat, p/**.dat
            keep = (
                rel_l == "ldconfig.ldr"
                or (rel_l.startswith("parts/") and rel_l.endswith(".dat"))
                or (rel_l.startswith("p/") and rel_l.endswith(".dat"))
            )
            if not keep:
                continue

            raw_bytes = z.read(info)
            text = raw_bytes.decode("utf-8", errors="replace")

            # Prefix unofficial paths with unofficial/ so official & unofficial never collide in Library
            store_key = ("unofficial/" + rel_l) if (kind == "unofficial" and rel_l != "ldconfig.ldr") else rel_l
            bname = bucket_name(rel_l, parts_buckets=128 if kind == "official" else 48, sub_buckets=48 if kind == "official" else 16)
            buckets.setdefault(bname, {})[store_key] = text

            # Top-level parts go into the search index
            if rel_l.startswith("parts/") and "/" not in rel_l[6:]:
                desc, cat, kw, first_date, org_upd = parse_header(text)
                if org_upd and org_upd > max_update:
                    max_update = org_upd
                fname = rel_l[6:]
                # Skip "~Moved to ..." and "~Obsolete" aliases from cluttering default search?
                # Keep them if someone searches by old number, or keep all top-level parts.
                index_rows.append([fname, desc, cat, kw, first_date])

    if release_override:
        release_id = release_override
    elif kind == "official":
        release_id = max_update if max_update else f"{newest_dt[0]:04d}-{newest_dt[1]:02d}"
    else:
        release_id = f"unofficial-{newest_dt[0]:04d}-{newest_dt[1]:02d}-{newest_dt[2]:02d}"

    index_rows.sort(key=lambda r: r[0])

    os.makedirs(lib_root, exist_ok=True)
    stage = os.path.join(lib_root, f".staging-{release_id}-{os.getpid()}")
    final_dir = os.path.join(lib_root, release_id)
    if os.path.exists(stage):
        shutil.rmtree(stage)
    bundles_dir = os.path.join(stage, "bundles")
    os.makedirs(bundles_dir, exist_ok=True)

    bundle_names = sorted(buckets.keys())
    manifest_files = {}
    total_bytes = 0
    total_dat_files = 0

    for bi, bname in enumerate(bundle_names):
        bmap = buckets[bname]
        for k in bmap.keys():
            manifest_files[k] = bi
            total_dat_files += 1
        fname = f"{bname}.json.gz"
        payload = json.dumps(bmap, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        out_path = os.path.join(bundles_dir, fname)
        with gzip.GzipFile(out_path, "wb", compresslevel=6, mtime=0) as gz:
            gz.write(payload)
        total_bytes += os.path.getsize(out_path)

    manifest_obj = {"release": release_id, "kind": kind, "bundles": [f"{b}.json.gz" for b in bundle_names], "files": manifest_files}
    manifest_path = os.path.join(stage, "manifest.json.gz")
    with gzip.GzipFile(manifest_path, "wb", compresslevel=6, mtime=0) as gz:
        gz.write(json.dumps(manifest_obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    total_bytes += os.path.getsize(manifest_path)

    index_obj = {"release": release_id, "kind": kind, "fields": ["file", "desc", "cat", "kw", "d"], "rows": index_rows}
    index_path = os.path.join(stage, "index.json.gz")
    with gzip.GzipFile(index_path, "wb", compresslevel=6, mtime=0) as gz:
        gz.write(json.dumps(index_obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    total_bytes += os.path.getsize(index_path)

    for lf, data in license_texts.items():
        p = os.path.join(stage, lf)
        with open(p, "wb") as f:
            f.write(data)
        total_bytes += len(data)

    meta = {
        "release": release_id,
        "kind": kind,
        "sourceUrl": source_url,
        "builtAt": t0.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "partsIndexed": len(index_rows),
        "totalFilesPacked": total_dat_files,
        "bundleCount": len(bundle_names),
        "totalBytes": total_bytes,
        "licenseFiles": sorted(license_texts.keys()),
    }
    meta_path = os.path.join(stage, "meta.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")
    total_bytes += os.path.getsize(meta_path)
    meta["totalBytes"] = total_bytes
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")

    # Atomically replace final_dir
    if os.path.exists(final_dir):
        backup = final_dir + f".old-{os.getpid()}"
        os.replace(final_dir, backup)
        os.replace(stage, final_dir)
        shutil.rmtree(backup, ignore_errors=True)
    else:
        os.replace(stage, final_dir)

    print(
        f"[{kind}] release={release_id} indexed={len(index_rows)} packed={total_dat_files} "
        f"bundles={len(bundle_names)} size={total_bytes/1024/1024:.2f} MB",
        flush=True,
    )
    return meta


def prune_releases(lib_root, keep_official=2, keep_unofficial=2, active=()):
    off, unf = [], []
    for name in os.listdir(lib_root):
        p = os.path.join(lib_root, name)
        if not os.path.isdir(p) or name.startswith("."):
            continue
        meta_p = os.path.join(p, "meta.json")
        kind = "unofficial" if name.startswith("unofficial-") else "official"
        if os.path.isfile(meta_p):
            try:
                kind = json.load(open(meta_p, encoding="utf-8")).get("kind", kind)
            except Exception:
                pass
        (unf if kind == "unofficial" else off).append(name)
    off.sort()
    unf.sort()
    keep = set(active) | set(off[-keep_official:]) | set(unf[-keep_unofficial:])
    for name in off + unf:
        if name not in keep:
            print("Pruning old release:", name)
            shutil.rmtree(os.path.join(lib_root, name), ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="site/library", help="Output library root directory")
    ap.add_argument("--official-zip", default="", help="Local path to complete.zip (downloads if omitted)")
    ap.add_argument("--unofficial-zip", default="", help="Local path to ldrawunf.zip (downloads if --with-unofficial)")
    ap.add_argument("--with-unofficial", action="store_true", help="Also build the unofficial Parts Tracker library")
    ap.add_argument("--cache-dir", default="tests/.cache", help="Directory for downloaded zip files")
    ap.add_argument("--keep", type=int, default=2, help="Number of releases per track to keep")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    latest_path = os.path.join(args.out, "latest.json")
    latest = {}
    if os.path.isfile(latest_path):
        try:
            latest = json.load(open(latest_path, encoding="utf-8"))
        except Exception:
            latest = {}

    off_zip = args.official_zip
    if not off_zip:
        off_zip = os.path.join(args.cache_dir, "complete.zip")
        if not os.path.isfile(off_zip):
            download(OFFICIAL_URL, off_zip)
    off_meta = build_one(off_zip, args.out, "official", OFFICIAL_URL)
    latest["official"] = {
        "release": off_meta["release"],
        "path": off_meta["release"],
        "builtAt": off_meta["builtAt"],
        "partsIndexed": off_meta["partsIndexed"],
        "bundleCount": off_meta["bundleCount"],
        "totalBytes": off_meta["totalBytes"],
    }

    active = [off_meta["release"]]
    if args.with_unofficial or args.unofficial_zip:
        unf_zip = args.unofficial_zip
        if not unf_zip:
            unf_zip = os.path.join(args.cache_dir, "ldrawunf.zip")
            if not os.path.isfile(unf_zip):
                download(UNOFFICIAL_URL, unf_zip)
        unf_meta = build_one(unf_zip, args.out, "unofficial", UNOFFICIAL_URL)
        latest["unofficial"] = {
            "release": unf_meta["release"],
            "path": unf_meta["release"],
            "builtAt": unf_meta["builtAt"],
            "partsIndexed": unf_meta["partsIndexed"],
            "bundleCount": unf_meta["bundleCount"],
            "totalBytes": unf_meta["totalBytes"],
        }
        active.append(unf_meta["release"])

    tmp_latest = latest_path + ".tmp"
    with open(tmp_latest, "w", encoding="utf-8") as f:
        json.dump(latest, f, indent=2)
        f.write("\n")
    os.replace(tmp_latest, latest_path)

    prune_releases(args.out, keep_official=args.keep, keep_unofficial=args.keep, active=active)
    print("Updated", latest_path)


if __name__ == "__main__":
    main()
