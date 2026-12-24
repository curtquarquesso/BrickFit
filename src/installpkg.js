// BrickFit - Stud.io install package (zip layout + installer scripts).
import BAT from './install_bat.txt';
import CMD from './install_command.txt';

export const WIN_CUSTOM = '%LOCALAPPDATA%\\Stud.io\\CustomParts';
export const MAC_APP = '/Applications/Studio 2.0';

const CRLF = (s) => s.replace(/\r?\n/g, '\r\n');

export function readmeInstall(folder, parts) {
  const list = parts.map(p => '  ' + p.dat + (p.conn ? '  +  connectivity/' + p.conn : '')).join('\n');
  return CRLF([
    'BrickFit - install the custom part in Stud.io',
    '==========================================================',
    '',
    'Contents of this folder (' + folder + '):',
    '  parts/          the custom part .dat file(s)',
    '  connectivity/   matching .conn file(s), if connections were added',
    '  obj/            optional PartDesigner OBJ file(s)',
    '  install.bat     installer for Windows (double-click)',
    '  install.command installer for macOS (double-click)',
    '  README_INSTALL.txt  this file',
    '',
    'Parts:',
    list,
    '',
    'EASY INSTALL',
    '  1. Unzip the ZIP file (right-click > Extract All on Windows, double-click on macOS).',
    '  2. Windows: double-click install.bat.   macOS: double-click install.command.',
    '     The installer copies the files into the Stud.io custom parts folder and backs up',
    '     any file with the same name to a "backup" folder first.',
    '  3. Start (or restart) Stud.io. In the drop-down at the top of the Building Palette',
    '     (it usually says "Master"), choose "Custom Parts". Your part is listed there.',
    '',
    'macOS note: if double-clicking install.command says it cannot be opened, right-click it,',
    '  choose Open, then Open again. Or open Terminal, type "bash " (with a space), drag',
    '  install.command into the Terminal window and press Return.',
    '',
    'MANUAL INSTALL - WINDOWS',
    '  Copy parts/*.dat          to  %LOCALAPPDATA%\\Stud.io\\CustomParts\\parts\\',
    '  Copy connectivity/*.conn  to  %LOCALAPPDATA%\\Stud.io\\CustomParts\\connectivity\\',
    '  To open that folder: press Windows+R, paste  %LOCALAPPDATA%\\Stud.io\\CustomParts  and press Enter.',
    '  Create the folders if they do not exist.',
    '',
    'MANUAL INSTALL - MACOS',
    '  Copy parts/*.dat          to  /Applications/Studio 2.0/ldraw/Custom Parts/parts/',
    '  Copy connectivity/*.conn  to  /Applications/Studio 2.0/ldraw/connectivity/',
    '  (If Stud.io was installed only for your user: ~/Applications/Studio 2.0/ldraw/...)',
    '  In Finder use Go > Go to Folder and paste the path. Create "Custom Parts/parts" if missing.',
    '  Note: community instructions (Breckland Bricks, r/lego) give these macOS folders. They are',
    '  inside the application folder, so macOS may ask for an administrator password.',
    '',
    'The .conn file must keep the same base name as its .dat file.',
    'Close Stud.io before copying files; Stud.io reads custom parts when it starts.',
    '',
    'The .conn format is reverse-engineered and undocumented; a future Stud.io update may change it.',
    'You are responsible for having the rights to the model you converted.',
    'Not affiliated with or endorsed by the LEGO Group or BrickLink.',
    '',
  ].join('\n'));
}

// files: flat export map {name: Uint8Array}. Returns the packaged map for zipSync, with attributes.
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
  out[root + 'install.bat'] = enc.encode(BAT.replace(/\r?\n/g, '\r\n'));
  out[root + 'install.command'] = [enc.encode(CMD.replace(/\r\n/g, '\n')), { os: 3, attrs: 0o755 << 16 }];
  out[root + 'README_INSTALL.txt'] = enc.encode(readmeInstall(folder, parts));
  return out;
}
