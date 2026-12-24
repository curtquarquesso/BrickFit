import zipfile, os, re, sys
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
need = ['install_test/parts/install_test.dat', 'install_test/connectivity/install_test.conn', 'install_test/obj/install_test_partdesigner.obj', 'install_test/README_INSTALL.txt']
check('zip layout: parts/, connectivity/, obj/, README_INSTALL.txt ready to merge', all(n in names for n in need), names)
check('no install.bat or install.command in export zip', not any(n.endswith(('install.bat', 'install.command')) for n in names), names)
check('no part files left at the top level of the folder', not any(re.match(r'^install_test/[^/]+\.(dat|conn|obj)$', n) for n in names))
check('.dat starts with LDraw header', z.read(need[0]).startswith(b'0 '))
rd = z.read('install_test/README_INSTALL.txt').decode()
check('README_INSTALL.txt describes Win+R drag-in and %LOCALAPPDATA%\\Stud.io\\CustomParts', r'%LOCALAPPDATA%\Stud.io\CustomParts' in rd and 'Win+R' in rd and 'Custom Parts' in rd)
check('README_INSTALL.txt lists macOS path as unverified', '/Applications/Studio 2.0/ldraw/Custom Parts/parts' in rd and 'unverified' in rd.lower())
it = z.read('install_test/INSTALL.txt').decode()
check('INSTALL.txt kept, mac path corrected', 'Custom Parts' in it and '~/.local/share' not in it)

open(ROOT + '/tests/RESULTS_install_pkg.txt', 'w').write('\n'.join(res) + '\n\n' + (str(failed) + ' FAILED' if failed else 'ALL PASSED') + '\n')
print('\n'.join(res)); print(str(failed) + ' FAILED' if failed else 'ALL PASSED')
sys.exit(1 if failed else 0)
