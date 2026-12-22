#!/usr/bin/env python3
"""place_assets.py <file> [<file> ...]: put Apple's boot files, obtained outside this environment (for example attached to a
chat, where uploads arrive with opaque names and no extension), where the boot expects them. Files are identified by content,
not by name. Needs pyimg4 + lzfse (see README "Rebuilding the boot assets"). Outputs are Apple's binaries: local only, never commit.

Recognised inputs (from the iOS 14.8 18H17 iPhone12,1 IPSW, or the IPSW itself):
  IM4P 'krnl'  kernelcache.release.iphone12b      (~16.1 MB) -> kernelcache/kernelcache.raw (SHA-256 checked)
  IM4P with rkosftab payload: Firmware/agx/armfw_g12p.im4p (776,505 B) -> runs/agx/armfw_g12p.bin (776,480 B)
  IM4P 'sepi'  Firmware/all_flash/sep-firmware.n104.RELEASE.im4p (8,160,622 B) -> rootfs/sep/ (kept wrapped)
  IM4P 'dtre'  Firmware/all_flash/DeviceTree.n104ap.im4p (42,795 B) -> build/devicetree-n104ap.bin (220,328 B)
  IM4P 'trst'  Firmware/018-61920-016.dmg.trustcache (52,165 B) -> rootfs/trustcache-18H17.bin (52,142 B)
  UDIF dmg     018-61920-016.dmg, the root filesystem (5.57 GB) -> rootfs/rootfs-18H17.img (Apple_APFS partition)
  ZIP          the whole IPSW: the entries above are pulled out of it
"""
import sys, os, hashlib, zipfile, shutil, subprocess
sys.path[:] = [p for p in sys.path if os.path.abspath(p or '.') != os.path.dirname(os.path.abspath(__file__))]   # tools/dis.py would shadow Python's own dis module
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
KC_SHA = '2bf684f41f79bd309e70398b6116eb2054e217892daa52e919bdfd7634e4f246'
ENTRIES = ['kernelcache.release.iphone12b', 'Firmware/agx/armfw_g12p.im4p',
           'Firmware/all_flash/sep-firmware.n104.RELEASE.im4p',
           'Firmware/all_flash/DeviceTree.n104ap.im4p', 'Firmware/018-61920-016.dmg.trustcache', '018-61920-016.dmg']
def out(*p):
    f = os.path.join(ROOT, *p); os.makedirs(os.path.dirname(f), exist_ok=True); return f
def sha(f):
    h = hashlib.sha256()
    with open(f, 'rb') as x:
        for b in iter(lambda: x.read(1 << 20), b''): h.update(b)
    return h.hexdigest()
def im4p(f):
    from pyimg4 import IM4P
    p = IM4P(open(f, 'rb').read())
    if p.payload.compression.name != 'NONE': p.payload.decompress()
    return p.fourcc, bytes(p.payload.output().data)
def place(f):
    if not os.path.isfile(f): print('skip (missing):', f); return
    with open(f, 'rb') as x: head = x.read(16)
    if head[:4] == b'PK\x03\x04':
        z = zipfile.ZipFile(f); names = set(z.namelist()); d = os.path.join(ROOT, 'runs', 'ipsw_x'); os.makedirs(d, exist_ok=True)
        for e in ENTRIES:
            if e in names:
                t = os.path.join(d, os.path.basename(e)); print('extract', e)
                with z.open(e) as s, open(t, 'wb') as o: shutil.copyfileobj(s, o, 1 << 24)
                place(t)
        return
    with open(f, 'rb') as x: x.seek(max(0, os.path.getsize(f) - 512)); tail = x.read(4)
    if tail == b'koly':
        dst = out('rootfs', 'rootfs-18H17.img'); print('rootfs dmg ->', dst)
        subprocess.check_call([sys.executable, '-I', os.path.join(ROOT, 'tools', 'udif_extract.py'), f, dst]); return
    if head[:1] != b'\x30': print('skip (unrecognised):', f); return
    cc, data = im4p(f)
    if cc == 'krnl':
        dst = out('kernelcache', 'kernelcache.raw'); open(dst, 'wb').write(data)
        s = sha(dst); print('kernelcache ->', dst, len(data), 'B', 'sha OK' if s == KC_SHA else 'SHA MISMATCH ' + s)
    elif cc == 'sepi':
        dst = out('rootfs', 'sep', 'sep-firmware.n104.RELEASE.im4p'); shutil.copyfile(f, dst); print('sep ->', dst, os.path.getsize(dst), 'B')
    elif cc in ('dtre', 'trst'):   # they complete the translator pack (build/ipsw_fill.js)
        dst = out('build', 'devicetree-n104ap.bin') if cc == 'dtre' else out('rootfs', 'trustcache-18H17.bin'); open(dst, 'wb').write(data)
        print('device tree ->' if cc == 'dtre' else 'trust cache ->', dst, len(data), 'B', 'OK' if len(data) == (220328 if cc == 'dtre' else 52142) else 'UNEXPECTED SIZE')
    elif data[0x20:0x28] == b'rkosftab':
        dst = out('runs', 'agx', 'armfw_g12p.bin'); open(dst, 'wb').write(data); print('gpu firmware ->', dst, len(data), 'B')
    else:
        print('skip (IM4P %r not used by the boot):' % cc, f)
for a in sys.argv[1:]: place(a)
