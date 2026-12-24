# BrickFit

**Scale any 3D model into a reference part for Stud.io.**

A single offline HTML page that turns a 3D model (STL, OBJ, GLB/glTF, PLY, 3MF) into a scaled **LDraw reference part**
(.dat) with a matching **Stud.io connectivity file** (.conn). You can then use the part inside Stud.io as a size and shape guide
while you build a model.

LEGO is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this site. Stud.io and BrickLink are trademarks of BrickLink/the LEGO Group. Not affiliated.

## Use

1. Open `brickfit.html` by double-clicking it. Any current Chrome, Edge, Firefox or Safari works. It has no install and makes no network
   requests; a Content-Security-Policy in the page blocks all outgoing connections.
2. **Load**: drop or pick files. Set the units of the file (mm is the default; glTF switches to m automatically). Multiple files
   become separate parts that share one origin, or you can merge them. For OBJ/3MF/GLB you can also make one part per object.
3. **Orient**: choose Y-up or Z-up and rotate in 90° steps. The origin can be the bounding-box bottom-centre (default), the bounding-box centre, the
   file origin, or a point you click on the model.
4. **Scale**:
   * *ratio 1:N*: set the target ratio. If the file is already a scale model, set "File is already 1:M".
   * *measured*: a bounding-box extent, two clicked points or a typed dimension in the file becomes X studs / plates / LDU / mm.
   * *raw percentage*.

   The panel always shows the factor %, the 1:N ratio and the size in studs × studs × bricks (plates).
   1 stud = 20 LDU = 8 mm, plate = 8 LDU, brick = 24 LDU, 1 LDU = 0.4 mm.
5. **Reduce**: the meshoptimizer simplifier reduces each part to the target (15,000 triangles by default). A warning appears above 30k.
6. **Connections** (red = stud, blue = anti-stud in the viewport):
   * per part: none, a 1×1 stud centred on top, a 1×1 anti-stud centred on the bottom, both, or an N×M anti-stud grid centred on the bottom
     (1..32 studs; a 1-wide grid is 1×M and runs along X);
   * multi-part joints: a 1×1 stud on the lower part and an anti-stud on the upper part, on the exact centreline at height Y. These are proposed
     automatically and can be edited;
   * custom points: click on the model or type x/y/z in LDU, with optional 10-LDU snap.
7. **Export**: a zip with `name.dat`, `name.conn`, an optional `name_partdesigner.obj` (mm, Y-up, prescaled) and `INSTALL.txt`.

### Install in Stud.io

The exported ZIP contains one top-level folder named after the part:

```
<part>/
  parts/<part>.dat
  connectivity/<part>.conn        (if connections were added)
  obj/<part>_partdesigner.obj     (optional PartDesigner OBJ)
  install.bat                     Windows installer
  install.command                 macOS installer
  README_INSTALL.txt
  INSTALL.txt
  reference_bricks*.ldr / .json   (only if reference bricks were placed)
```

Easy install:

1. Unzip the ZIP (Windows: right-click > Extract All).
2. Double-click **install.bat** (Windows) or **install.command** (macOS) in the unzipped folder.
   * If Stud.io is running, the installer asks whether to close it (Y/N). It never force-kills Stud.io; if you answer N it
     stops and asks you to close Stud.io yourself.
   * If a file with the same name already exists, it is backed up to a `backup/<timestamp>/` folder first.
   * It prints a summary and offers to start Stud.io.
3. Start (or restart) Stud.io. In the drop-down at the top of the Building Palette (it usually says "Master"), choose
   **Custom Parts**.

The installers are plain batch / bash scripts, need no administrator rights, and work from any unzip location, including
paths with spaces. On macOS, if install.command will not open, right-click it > Open (Gatekeeper), or run
`bash install.command` in Terminal.

The Export step also has an **Install directly into a folder...** button (Chrome/Edge). Chrome and Edge block web pages
from opening `%LOCALAPPDATA%` and its subfolders: the Chromium File System Access blocklist marks `DIR_LOCAL_APP_DATA`
and `DIR_ROAMING_APP_DATA` as `kBlockAllChildren`. So on Windows this button cannot write into the real CustomParts
folder; use install.bat there. If the picker is refused, the page says so and points to install.bat.

Manual install:

* Windows: copy `parts/*.dat` to `%LOCALAPPDATA%\Stud.io\CustomParts\parts\` and `connectivity/*.conn` to
  `%LOCALAPPDATA%\Stud.io\CustomParts\connectivity\`.
* macOS: copy `parts/*.dat` to `/Applications/Studio 2.0/ldraw/Custom Parts/parts/` and `connectivity/*.conn` to
  `/Applications/Studio 2.0/ldraw/connectivity/` (or `~/Applications/Studio 2.0/...` if installed for one user only).
  These macOS folders come from community instructions (Breckland Bricks, r/lego), not from BrickLink documentation, and
  were not checked on a Mac. Because they are inside the application folder, macOS may ask for an administrator password.
* Restart Stud.io. The .conn file must have the same base name as the .dat file.

## Add reference bricks (optional)

The **B Add reference bricks** panel lets you place real LEGO® parts from **your own Stud.io / LDraw library** next to the
reference mesh, to plan a build around it.

1. Click **Use my Stud.io library** and pick the `ldraw` folder:
   * Windows: `C:\Program Files\Studio 2.0\ldraw\`
   * Mac: `/Applications/Studio 2.0/ldraw/`

   Chrome and Edge use the File System Access API and remember the folder (IndexedDB); click *reopen last folder* next time
   and allow read access. Firefox and Safari use a folder upload (`webkitdirectory`) and ask again each time.
   **add custom parts folder** adds a second folder, for example `%LOCALAPPDATA%\Stud.io\CustomParts\parts`.

   **Windows, Chrome/Edge, Program Files:** Chrome and Edge refuse to open folders inside `Program Files` with the folder
   picker and show "can't open this folder because it contains system files", so *Use my Stud.io library* cannot open
   `C:\Program Files\Studio 2.0\ldraw\` directly. Use one of these instead:
   * **Upload folder instead (works with Program Files)**, next to the library button, and choose the same `ldraw` folder.
     Confirm the browser's "upload" prompt; the files are only read locally, nothing is sent anywhere. An uploaded folder
     cannot be remembered, so pick it again after reloading the page.
   * Copy the `ldraw` folder somewhere outside Program Files, for example `Documents\Studio_ldraw`, and pick the copy
     with **Use my Stud.io library**. This keeps the remember-folder behaviour.

   The blocked folder can make the picker fail the same way as a cancel, so after any picker that closes without a folder
   the page shows a note with these two options. **upload custom parts folder instead** does the same for the custom parts
   folder. On a Mac, *Use my Stud.io library* works directly with `/Applications/Studio 2.0/ldraw/`.
2. The page indexes `parts/`, `UnOfficial/parts/` and `LEGO/` (top-level `.dat` files) by file name and the description on the
   first line. It reads only the first 512 bytes of each file, and shows progress. Subfiles are resolved from `parts/`,
   `parts/s/`, `p/`, `p/8/` (low-res, default), `p/48/` (hi-res, toggle), `p/4/` and the matching `UnOfficial/` folders.
   Colours come from the library's `LDConfig.ldr`.
3. Search by name or number, or use the category chips (round plates/bricks/tiles, dishes, cones, cylinders,
   quarter-circle/macaroni, curved slopes, wedges, brackets/SNOT). The chips match description keywords. Click a part to add
   it at the origin.
4. Move or rotate the selected brick with the gizmo, or type exact values. Positions are in LDU and rotations in degrees
   (R = Rx·Ry·Rz), in the same frame as the exported custom part (-Y up).
   * Snap: X/Z 10 or 20 LDU, Y 8 or 2 LDU, rotation 90°, 45° or off, on all three axes.
   * Turn buttons rotate about X, Y or Z, in world or part axes.
   * Also: duplicate, delete (Del), colour, brick opacity, reference opacity, and a scene list.
   * Handles: **Move (W)** / **Rotate (E)**, **Hide handles (H)**, **Esc** deselects, and a **Handle size** slider.
     Handles are thin and semi-transparent: X red, Y green, Z blue, the same colours as the axis lines at the origin.
     Adding a brick starts in Move mode. The selected brick is shown with a yellow outline. A legend in the lower-left
     corner of the view explains the handles.
   * A large opaque blue ring around a brick is the reference model's anti-stud connection marker (step 5), not the
     gizmo. Markers are now thin rings that no longer paint over bricks; untick **markers** to hide them.
5. **Gap / overlap** shows the signed nearest-surface distance between the selected brick and the reference mesh, in LDU and
   studs. Positive means a gap; negative means overlap.
6. Export **bricks .ldr**, or **bricks + custom part .ldr**. The second file places the exported custom part(s) at the origin
   and embeds them, so it opens on its own. You can also import an existing `.ldr`/`.mpd` build (parts are resolved from the
   same library) or a saved scene `.json`. The brick scene is kept for the browser session.

Reference bricks are never baked into the exported custom part `.dat`. No LEGO® or LDraw part geometry is included in this
tool; part geometry is read locally from your library and is not redistributed.

## GitHub Pages

The page is one static file. To host it, put `brickfit.html` (optionally renamed to `index.html`) in a repository and turn on Pages
for that branch. The page needs nothing else. This build has not been published anywhere.

## Build from source

```
npm install
npm run build        # -> brickfit.html (esbuild bundle + inlined CSS/JS/WASM)
npm test             # headless Chrome end-to-end tests on synthetic samples (see Tests below)
```

* `src/ldrawlib.js`: library access (folder handle or folder upload), LDraw parser, LDConfig colours, .ldr/.mpd import/export.
* `src/bricksgeom.js`: placement transforms, snapping, nearest-surface gap/overlap.
* `src/bricks.js`: the Add reference bricks panel and gizmo.
* `src/core.js`: pure functions for scale maths, the .dat/.obj writers and the .conn writer.
* `src/main.js`: UI, loaders, simplifier and the three.js viewport.
* `src/index.html` and `src/style.css`: the page template.
* `build.mjs`: bundles everything and inlines it into `brickfit.html`.
* `tests/`: synthetic samples and browser tests (see Tests below).

## Tests

`npm test` needs a built `brickfit.html`, so run `npm run build` first. It needs Node.js, Google Chrome (or set `CHROME=/path/to/chrome`),
Python 3 with Pillow, and LeoCAD for the render checks. The tests use only synthetic meshes in `tests/samples/`.

The reference-brick tests need LDraw parts. No LDraw part files are stored in this repository. `tests/fetch_ldraw.py` downloads the
public LDraw complete library (https://library.ldraw.org/library/updates/complete.zip) into `tests/.cache/` and builds a small
Stud.io-style test library plus a large synthetic library for the upload timing check. If the download is not possible, those tests
are skipped with a note.

Not included here: an older regression suite that used third-party demo models, and a comparison of generated .conn files against
stock Stud.io connectivity files.

## The .conn format

Stud.io's connectivity files are binary and undocumented. Each element has a u16 type, a u16 subtype, a 3×3 float rotation, a float position (LDU, part
frame) and a payload. Stud grids (3/23) and anti-stud grids (2/1) carry a half-stud lattice of vertex codes. The generator here reproduces
the stock records of plates and bricks 3024, 3710, 3666, 3020, 3021, 3958, 3811, 3070b, 3068b, 3001, 3003, 3004, 3005, 3009 and 2465
(vertex codes; byte-for-byte where the stock record uses an identity rotation). The .conn writer is based on a reverse-engineered format, so **a future Stud.io update may break it**.

## Licences

* This tool: MIT (see LICENSE).
* three.js (MIT), meshoptimizer (MIT) and fflate (MIT) are bundled inside the HTML; their notices are in LICENSE.
* **You are responsible for having the rights to the model you convert.** Many models on Printables, Thingiverse and similar sites are
  non-commercial or no-derivatives.
