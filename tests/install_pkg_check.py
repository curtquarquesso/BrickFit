import zipfile, subprocess, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
res = []; failed = 0
def check(name, ok, detail=''):
    global failed
    res.append(('PASS ' if ok else 'FAIL ') + name + (': ' + str(detail) if detail != '' else ''))
    if not ok: failed += 1
zp = ROOT + '/tests/out_install/install_test_brickfit.zip'
z = zipfile.ZipFile(zp)
names = z.namelist()
top = {n.split('/')[0] for n in names}
check('zip has one top-level folder named after the part', top == {'install_test'}, sorted(top))
need = ['install_test/parts/install_test.dat', 'install_test/connectivity/install_test.conn', 'install_test/obj/install_test_partdesigner.obj', 'install_test/install.bat', 'install_test/install.command', 'install_test/README_INSTALL.txt']
check('zip layout: parts/, connectivity/, obj/, install.bat, install.command, README_INSTALL.txt', all(n in names for n in need), names)
check('no part files left at the top level of the folder', not any(re.match(r'^install_test/[^/]+\.(dat|conn|obj)$', n) for n in names))
check('.dat starts with LDraw header', z.read(need[0]).startswith(b'0 '))
bat = z.read('install_test/install.bat')
cmd = z.read('install_test/install.command')
check('install.bat is ASCII', all(b < 128 for b in bat))
check('install.bat uses CRLF line endings only', bat.count(b'\r\n') == bat.count(b'\n') and bat.count(b'\r\n') > 50, bat.count(b'\r\n'))
check('install.command is ASCII with LF endings and a bash shebang', all(b < 128 for b in cmd) and b'\r' not in cmd and cmd.startswith(b'#!/bin/bash'))
ic = [i for i in z.infolist() if i.filename.endswith('install.command')][0]
check('install.command is executable in the zip (unix mode 0755)', ((ic.external_attr >> 16) & 0o777) == 0o755 and ic.create_system == 3, oct((ic.external_attr >> 16) & 0o7777))
t = bat.decode()
for label, needle in [('targets %LOCALAPPDATA%\\Stud.io\\CustomParts', r'%LOCALAPPDATA%\Stud.io\CustomParts'), ('uses %~dp0', '%~dp0'), ('detects Studio.exe', 'IMAGENAME eq Studio.exe'),
                      ('asks before closing Stud.io', 'Close Stud.io now?'), ('closes politely with taskkill (no /F)', 'taskkill /IM Studio.exe'), ('backs up to backup\\<timestamp>', r'backup\%TS%'),
                      ('creates parts/connectivity/collider', '"parts" "connectivity" "collider"'), ('prints a summary', 'Summary'), ('offers to start Stud.io', 'Start Stud.io now?'), ('mentions Custom Parts palette', 'Custom Parts')]:
    check('install.bat ' + label, needle in t)
check('install.bat never force-kills (no taskkill /F)', not re.search(r'taskkill[^\r\n]*/F', t, re.I))
check('install.bat does not call powershell except for the timestamp', t.lower().count('powershell') == 1 and 'Get-Date' in t)
check('install.bat has no admin requirement (no runas / net session)', 'runas' not in t.lower() and 'net session' not in t.lower())
c = cmd.decode()
for label, needle in [('uses script directory', 'dirname "$0"'), ('mac parts folder ldraw/Custom Parts/parts', 'ldraw/Custom Parts/parts'), ('mac connectivity folder ldraw/connectivity', 'ldraw/connectivity'),
                      ('asks before quitting Stud.io', 'Close Stud.io now?'), ('quits politely via osascript', 'osascript -e'), ('backup folder', 'BACKUP='), ('mentions Custom Parts palette', 'Custom Parts')]:
    check('install.command ' + label, needle in c)
check('install.command never force-kills (no kill -9)', 'kill -9' not in c and 'pkill' not in c)
bn = subprocess.run(['bash', '-n', ROOT + '/src/install_command.txt'], capture_output=True, text=True)
check('bash -n install.command', bn.returncode == 0, bn.stderr.strip())
rd = z.read('install_test/README_INSTALL.txt').decode()
check('README_INSTALL.txt lists Windows and macOS folders and palette', r'%LOCALAPPDATA%\Stud.io\CustomParts\parts' in rd and '/Applications/Studio 2.0/ldraw/Custom Parts/parts' in rd and 'Custom Parts' in rd and 'right-click' in rd)
it = z.read('install_test/INSTALL.txt').decode()
check('existing INSTALL.txt kept, mac path corrected', 'Custom Parts' in it and '~/.local/share' not in it)
# mac run against fake HOME
import shutil, glob
FH = ROOT + '/tests/out_install/fake home unit'
shutil.rmtree(FH, ignore_errors=True)
os.makedirs(FH + '/Applications/Studio 2.0/ldraw')
U = ROOT + '/tests/out_install/unit unzip'
shutil.rmtree(U, ignore_errors=True)
subprocess.run(['unzip', '-q', zp, '-d', U]) if shutil.which('unzip') else zipfile.ZipFile(zp).extractall(U)
ex = os.access(U + '/install_test/install.command', os.X_OK)
check('install.command extracted with unzip is executable', ex if shutil.which('unzip') else True, 'unzip cli' if shutil.which('unzip') else 'no unzip cli, checked zip attrs only')
env = dict(os.environ, HOME=FH, BRF_INSTALL_TEST='1')
r1 = subprocess.run(['bash', U + '/install_test/install.command'], input='\n', capture_output=True, text=True, env=env)
P = FH + '/Applications/Studio 2.0/ldraw/Custom Parts/parts/install_test.dat'
K = FH + '/Applications/Studio 2.0/ldraw/connectivity/install_test.conn'
check('install.command run against fake HOME installs .dat and .conn', r1.returncode == 0 and os.path.exists(P) and os.path.exists(K), r1.stdout.strip().splitlines()[-6:] if r1.returncode else '')
open(P, 'w').write('OLD')
r2 = subprocess.run(['bash', U + '/install_test/install.command'], input='\n', capture_output=True, text=True, env=env)
bk = glob.glob(FH + '/Applications/Studio 2.0/ldraw/Custom Parts/backup/*/parts/install_test.dat')
check('install.command backs up an existing file before overwriting', r2.returncode == 0 and bk and open(bk[0]).read() == 'OLD' and open(P, 'rb').read().startswith(b'0 '))
open(ROOT + '/tests/RESULTS_install_pkg.txt', 'w').write('\n'.join(res) + '\n\n' + (str(failed) + ' FAILED' if failed else 'ALL PASSED') + '\n')
print('\n'.join(res)); print(str(failed) + ' FAILED' if failed else 'ALL PASSED')
