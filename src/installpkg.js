// BrickFit - Stud.io export package (zip layout ready to drag into CustomParts).

export const WIN_CUSTOM = '%LOCALAPPDATA%\\Stud.io\\CustomParts';
export const MAC_LDRAW = '/Applications/Studio 2.0/ldraw';
export const MAC_PARTS = '/Applications/Studio 2.0/ldraw/Custom Parts/parts';

const CRLF = (s) => s.replace(/\r?\n/g, '\r\n');

export function readmeInstall(folder, parts) {
  const list = parts.map(p => '  parts/' + p.dat + (p.conn ? '  +  connectivity/' + p.conn : '')).join('\n');
  return CRLF([
    'BrickFit - install the custom part in Stud.io',
    '==============================================',
    '',
    'Contents of this folder (' + folder + '):',
    '  parts/          the custom part .dat file(s)',
    '  connectivity/   matching .conn file(s), if connections were added',
    '  obj/            optional PartDesigner OBJ file(s)',
    '  README_INSTALL.txt  this file',
    '',
    'Parts:',
    list,
    '',
    'INSTALL ON WINDOWS (DRAG-IN)',
    '  1. Unzip this ZIP file (right-click > Extract All).',
    '  2. Press Win+R, paste  %LOCALAPPDATA%\\Stud.io\\CustomParts  and press Enter.',
    '     (Create the CustomParts folder if Windows says it does not exist.)',
    '  3. Drag both the parts/ and connectivity/ folders from the unzipped folder into',
    '     CustomParts so they merge with any existing parts/ and connectivity/ folders.',
    '  4. Close and restart Stud.io.',
    '  5. In the drop-down at the top of the Building Palette (usually "Master"),',
    '     choose "Custom Parts". Your part is listed there.',
    '',
    'INSTALL ON MACOS (UNVERIFIED COMMUNITY PATH)',
    '  Copy parts/*.dat          to  /Applications/Studio 2.0/ldraw/Custom Parts/parts/',
    '  Copy connectivity/*.conn  to  /Applications/Studio 2.0/ldraw/connectivity/',
    '  (If Stud.io was installed only for your user: ~/Applications/Studio 2.0/ldraw/...)',
    '  In Finder use Go > Go to Folder and paste the path. Create "Custom Parts/parts" if missing.',
    '  Note: these macOS folders come from community instructions and were not verified on a Mac.',
    '  Because they are inside /Applications, macOS may ask for an administrator password.',
    '',
    'Notes:',
    '  - Keep each .conn file named the same as its .dat file.',
    '  - Close Stud.io before copying files; Stud.io reads custom parts only when it starts.',
    '  - The .conn writer is based on a reverse-engineered format and may break with Stud.io updates.',
    '',
    'LEGO is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this site.',
    'Stud.io and BrickLink are trademarks of BrickLink/the LEGO Group. Not affiliated.',
    '',
  ].join('\n'));
}

// files: flat export map {name: Uint8Array}. Returns the packaged map for zipSync.
export function packageExport(files, folder) {
  const out = {};
  const root = folder + '/';
  const parts = [];
  for (const [name, data] of Object.entries(files)) {
    if (name.includes('/')) { out[root + name] = data; continue; }
    if (/\.dat$/i.test(name)) { out[root + 'parts/' + name] = data; parts.push({ dat: name }); }
    else if (/\.conn$/i.test(name)) out[root + 'connectivity/' + name] = data;
    else if (/\.obj$/i.test(name)) out[root + 'obj/' + name] = data;
    else out[root + name] = data; // INSTALL.txt, reference brick files, ...
  }
  for (const p of parts) { const c = p.dat.replace(/\.dat$/i, '.conn'); if (files[c]) p.conn = c; }
  const enc = new TextEncoder();
  out[root + 'README_INSTALL.txt'] = enc.encode(readmeInstall(folder, parts));
  return out;
}
