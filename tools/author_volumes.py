#!/usr/bin/env python3
"""Author the APFS volumes a restore would create (xART, Preboot, Data, Baseband-Data, Update,
Hardware) into a copy-on-write OVERLAY over the pristine System-only rootfs image.

The image is opened read-only. Output: an overlay file in the emulator's format (repeated
[u64 block number][4096-byte block]), loaded by devices.js makeCowDisk.loadOverlay.

Edits are made in the container's latest checkpoint (xid kept), all checksums recomputed:
  * allocates blocks from the space manager (bitmap bits, chunk/CIB/device free counts)
  * new volume objects: superblock (virtual, in the container omap), volume omap + tree,
    fs root tree (virtual), empty extent-ref and snapshot-meta trees (physical)
  * container omap gains the volume superblocks; nx superblock gains fs_oid entries
Volume contents: root dir (ino 2) + private-dir (ino 3) + the directory skeleton asked for.
The Data volume clones System's /private/var directory skeleton (dirs + symlink records;
regular files are not copied) and gets the nested mount points the fstab needs.

Usage: author_volumes.py <image> <out.overlay> [--krnl11-sh <signed arm64 binary>] [--systembag <systembag.kb>]
  --krnl11-sh places the shell (our own binary, shell/) at /private/var/krnl11/bin/sh on Data and its launchd
  job /System/Library/LaunchDaemons/com.krnl11.sh.plist on System (tools/sys_insert.py). Without it the
  overlay is exactly what it was.
"""
import struct, sys, uuid, pickle, os
sys.path.insert(0, os.path.dirname(__file__))
from apfs import *

IMG, OUT = sys.argv[1], sys.argv[2]
SBAG = sys.argv[sys.argv.index('--systembag') + 1] if '--systembag' in sys.argv else None
KSH = sys.argv[sys.argv.index('--krnl11-sh') + 1] if '--krnl11-sh' in sys.argv else None
# --bin NAME=PATH (repeatable): our own test binaries (e.g. gputest/) at /usr/libexec/NAME on System.
BIN_DIRS = ('usr/libexec', 'usr/sbin', 'usr/bin', 'sbin', 'bin', 'usr/local/bin', 'usr/standalone', 'Developer', 'usr/share', 'Library', 'System/Library/CoreServices', 'System/Library', 'usr', 'private/etc', 'Applications')
BINS = [sys.argv[i + 1].split('=', 1) for i, a in enumerate(sys.argv) if a == '--bin']
d = Disk(IMG)
b0 = d.read(0); nx = nx_fields(b0); XID = hdr(b0)['xid']
desc_base = nx['xp_desc_base']
# latest checkpoint superblock copy in the descriptor area
nx_desc_idx = max((i for i in range(nx['xp_desc_blocks']) if hdr(d.read(desc_base + i))['type'] == 1 and hdr(d.read(desc_base + i))['ok']),
                  key=lambda i: hdr(d.read(desc_base + i))['xid'])
assert hdr(d.read(desc_base + nx_desc_idx))['xid'] == XID

SYSVOL_PADDR = omap_lookup(d, nx['omap_oid'], nx['fs_oid'][0])
sysv = d.read(SYSVOL_PADDR)
Q = lambda b, o: struct.unpack_from('<Q', b, o)[0]
TS = Q(sysv, 64)  # System unmount time as the creation timestamp

# ---------------- space manager allocation ----------------
cpm = d.read(desc_base + nx_desc_idx - 1)
eph = {}
for i in range(struct.unpack_from('<I', cpm, 36)[0]):
    typ, sub, size, pad, fs, oid, paddr = struct.unpack_from('<IIIIQQQ', cpm, 40 + 40 * i)
    eph[oid] = paddr
sm_paddr = eph[nx['spaceman_oid']]
sm = bytearray(d.read(sm_paddr))
dev = list(struct.unpack_from('<QQIIQII', sm, 48))
cib_addrs = struct.unpack_from('<%dQ' % dev[2], sm, dev[5])
cibs = {a: bytearray(d.read(a)) for a in cib_addrs}
bitmaps = {}
def alloc(n):
    """Allocate n blocks (one per call site use) from chunks that already have a bitmap."""
    got = []
    for a, c in cibs.items():
        for ci in range(struct.unpack_from('<I', c, 36)[0]):
            o = 40 + 32 * ci
            cxid, caddr, bc, fc, bm = struct.unpack_from('<QQIIQ', c, o)
            if bm == 0 or fc == 0: continue
            if bm not in bitmaps: bitmaps[bm] = bytearray(d.read(bm))
            m = bitmaps[bm]
            for blk in range(bc):
                if len(got) == n: break
                if blk < 64 and caddr == 0: continue          # keep clear of the container head
                if not (m[blk >> 3] >> (blk & 7)) & 1:
                    m[blk >> 3] |= 1 << (blk & 7); got.append(caddr + blk); fc -= 1
            struct.pack_into('<I', c, o + 20, fc)
            if len(got) == n: break
        if len(got) == n: break
    assert len(got) == n, 'out of space'
    dev[4] -= n
    return got

def alloc_contig(n):
    """Allocate n physically contiguous blocks inside one bitmap chunk (F_PREALLOCATE F_ALLOCATECONTIG)."""
    for a, c in cibs.items():
        for ci in range(struct.unpack_from('<I', c, 36)[0]):
            o = 40 + 32 * ci
            cxid, caddr, bc, fc, bm = struct.unpack_from('<QQIIQ', c, o)
            if bm == 0 or fc < n: continue
            if bm not in bitmaps: bitmaps[bm] = bytearray(d.read(bm))
            m = bitmaps[bm]; run = 0
            for blk in range(bc):
                free = not (m[blk >> 3] >> (blk & 7)) & 1 and not (blk < 64 and caddr == 0)
                run = run + 1 if free else 0
                if run == n:
                    first = blk - n + 1
                    for b in range(first, blk + 1): m[b >> 3] |= 1 << (b & 7)
                    struct.pack_into('<I', c, o + 20, fc - n); dev[4] -= n
                    return caddr + first
    raise AssertionError('no contiguous run of %d blocks' % n)

# ---------------- B-tree bulk builder ----------------
NODE_HDR = 56
def build_tree(entries, *, fixed, subtype, physical, bt_flags, alloc_oid, info_kv=(0, 0)):
    """entries: sorted [(key, val)]. Returns (root_oid, [(oid, block bytes-without-final-seal)], node_count).
    alloc_oid(): returns the next oid (physical: a block address; virtual: a virtual oid)."""
    esz = 4 if fixed else 8
    def pack_node(items, level, is_root, oid, nchild=None):
        flags = (1 if is_root else 0) | (2 if level == 0 else 0) | (4 if fixed else 0)
        end = BS - (40 if is_root else 0)
        toc_len = ((len(items) * esz + 63) // 64) * 64 if items else 64
        if fixed:   # Apple sizes a fixed-kv node's TOC to its full capacity, rounded up to 8 entries (fsck checks it)
            toc_len = fixed_toc(level, is_root)
        keys = b''; vals = b''; toc = b''
        for k, v in items:
            if fixed:
                toc += struct.pack('<HH', len(keys), len(vals) + len(v))
            else:
                toc += struct.pack('<HHHH', len(keys), len(k), len(vals) + len(v), len(v))
            keys += k; vals += v  # values grow downward: offset measured from end
        # values are stored reversed: the first value sits nearest the end
        vbytes = b''
        offs = []
        acc = 0
        for k, v in items:
            acc += len(v); offs.append(acc)
        vbytes = b''.join(v for k, v in reversed(items))
        free_len = end - NODE_HDR - toc_len - len(keys) - len(vbytes)
        assert free_len >= 0
        b = bytearray(BS)
        typ = (3 if not is_root else 2) | (0x40000000 if physical else 0)
        struct.pack_into('<QQII', b, 8, oid, XID, typ, subtype)
        struct.pack_into('<HHI', b, 32, flags, level, len(items))
        struct.pack_into('<8H', b, 40, 0, toc_len, len(keys), free_len, 0xFFFF, 0, 0xFFFF, 0)
        b[NODE_HDR:NODE_HDR + len(toc)] = toc
        b[NODE_HDR + toc_len:NODE_HDR + toc_len + len(keys)] = keys
        b[end - len(vbytes):end] = vbytes
        return b
    def fixed_cap(level, is_root):
        kl, vl = info_kv; vl = 8 if level > 0 else vl
        return (BS - NODE_HDR - (40 if is_root else 0)) // (4 + kl + vl)
    def fixed_toc(level, is_root): return ((fixed_cap(level, is_root) + 7) // 8) * 8 * 4
    def fits(items, level, is_root):
        if fixed: return len(items) <= fixed_cap(level, is_root)
        esz_ = esz
        toc_len = ((len(items) * esz_ + 63) // 64) * 64
        size = NODE_HDR + toc_len + sum(len(k) + len(v) for k, v in items) + (40 if is_root else 0)
        return size <= BS
    nodes = []
    level_items = entries
    level = 0
    while True:
        # does everything fit in one root node?
        if fits(level_items, level, True):
            oid = alloc_oid()
            root = pack_node(level_items, level, True, oid)
            nodes.append([oid, root, level])
            break
        groups, cur = [], []
        for kv in level_items:
            if cur and not fits(cur + [kv], level, False):
                groups.append(cur); cur = []
            cur.append(kv)
        groups.append(cur)
        up = []
        for g in groups:
            oid = alloc_oid()
            nodes.append([oid, pack_node(g, level, False, oid), level])
            up.append((g[0][0] if not fixed else g[0][0], struct.pack('<Q', oid)))
        level_items = up; level += 1
    # btree_info at the end of the root
    root = nodes[-1][1]
    leaf_count = sum(1 for n in nodes if n[2] == 0)
    longest_k = max((len(k) for k, v in entries), default=0)
    longest_v = max((len(v) for k, v in entries), default=0)
    struct.pack_into('<IIIIIIQQ', root, BS - 40, bt_flags, BS, info_kv[0], info_kv[1],
                     info_kv[0] or longest_k, info_kv[1] or longest_v, len(entries), len(nodes))
    return nodes[-1][0], [(o, n) for o, n, l in nodes]

# ---------------- fs records ----------------
J_INODE, J_DREC, J_XATTR = 3, 9, 4
def ikey(oid, t): return struct.pack('<Q', (t << 60) | oid)

def xfields(fields):
    """fields: [(type, flags, data)] -> xf_blob"""
    hdrs = b''.join(struct.pack('<BBH', t, f, len(dt)) for t, f, dt in fields)
    data = b''.join(dt + b'\0' * (-len(dt) % 8) for t, f, dt in fields)
    return struct.pack('<HH', len(fields), len(data)) + hdrs + data

def inode_val(parent, ino, nchildren, mode, owner=0, group=0, name=None, tmpl=None, ts=TS, flags=0x8000, prot=0, bsd=0, wgen=0):
    if tmpl is not None:  # clone System's inode fixed part, renumbered
        v = bytearray(tmpl[:92]); struct.pack_into('<QQ', v, 0, parent, ino); struct.pack_into('<i', v, 56, nchildren)
    else:
        v = bytearray(struct.pack('<QQQQQQQiIIIIIHHQ', parent, ino, ts, ts, ts, ts, flags, nchildren, prot, wgen, bsd, owner, group, mode, 0, 0))
    f = []
    if name is not None: f.append((4, 2, name.encode() + b'\0'))
    return bytes(v) + (xfields(f) if f else b'')

def drec_val(fid, dtype, ts=TS): return struct.pack('<QQH', fid, ts, dtype)

def sort_key(k):
    oid_t = struct.unpack_from('<Q', k)[0]; oid, t = oid_t & ((1 << 60) - 1), oid_t >> 60
    if t == J_DREC: return (oid, t, struct.unpack_from('<I', k, 8)[0], k[12:])
    if t == J_XATTR: return (oid, t, 0, k[10:])
    if t == 8: return (oid, t, struct.unpack_from('<Q', k, 8)[0], b'')
    return (oid, t, 0, b'')

# ---------------- System records (for the Data skeleton) ----------------
sysrecs_path = os.path.join(os.path.dirname(OUT) or '.', 'sysrecs.pkl')
if os.path.exists(sysrecs_path):
    recs = pickle.load(open(sysrecs_path, 'rb'))
else:
    recs = {}
    def grab(k, val):
        ot = struct.unpack_from('<Q', k)[0]; recs.setdefault(ot & ((1 << 60) - 1), []).append((ot >> 60, k, val))
    walk_fs(d, Q(sysv, 128), Q(sysv, 136), grab)
    pickle.dump(recs, open(sysrecs_path, 'wb'))
def kids(ino): return [(k[12:-1].decode(), struct.unpack_from('<QQH', val)) for t, k, val in recs.get(ino, []) if t == J_DREC]
def inode_of(ino): return next(v for t, k, v in recs[ino] if t == J_INODE)
SYS_PRIVATE = dict(kids(2))['private'][0]
SYS_VAR = dict(kids(SYS_PRIVATE))['var'][0]

class Vol:
    def __init__(self, name, role, root_tmpl=None):
        self.name, self.role = name, role
        self.recs = []; self.next_ino = 16; self.ndirs = 0; self.nsym = 0
        rt = root_tmpl
        self.children = {2: []}
        self.root_tmpl = rt
        self.phys_ext = []; self.nfiles = 0; self.file_blocks = 0
    def zero_file(self, parent, name, nbytes, mode=0o100600, owner=0, group=0, data=None):
        """Regular file with one contiguous extent: zero-filled (what open+F_PREALLOCATE+ftruncate+fsync leaves),
        or holding `data`."""
        if data is not None: nbytes = len(data)
        ino = self.next_ino; self.next_ino += 1
        nblk = (nbytes + BS - 1) // BS; pa = alloc_contig(nblk)
        for i, b in enumerate(range(pa, pa + nblk)):
            blk = bytes(BS) if data is None else data[i * BS:(i + 1) * BS].ljust(BS, b'\0')
            d.write(b, blk)
        # j_inode_val_t fixed part (private_id = ino: the data stream id), then xfields: name, dstream
        v = struct.pack('<QQQQQQQiIIIIIHHQ', parent, ino, TS, TS, TS, TS, 0x8000, 1, 0, 0, 0, owner, group, mode, 0, 0)
        ds = struct.pack('<QQQQQ', nbytes, nblk * BS, 0, nbytes, 0)       # size, alloced_size, crypto id, bytes written/read
        inode_rec = v + xfields([(4, 2, name.encode() + b'\0'), (8, 0x20, ds)])
        extra = [(ikey(ino, 6), struct.pack('<I', 1)),                        # J_DSTREAM_ID refcnt 1
                 (ikey(ino, 8) + struct.pack('<Q', 0), struct.pack('<QQQ', nblk * BS, pa, 0))]   # J_FILE_EXTENT (block-multiple length)
        self.raw(parent, name, ino, 8, inode_rec, extra)
        self.phys_ext.append((ikey(pa, 2), struct.pack('<QQi', nblk | (1 << 60), ino, 1)))     # J_PHYS_EXT kind NEW
        self.nfiles += 1; self.file_blocks += nblk
        return ino
    def mkdir(self, parent, name, tmpl=None, mode=0o40755, owner=0, group=0):
        ino = self.next_ino; self.next_ino += 1
        self.children.setdefault(parent, []).append((name, ino, 4)); self.children[ino] = []
        self.recs.append(('dir', parent, ino, name, tmpl, mode, owner, group)); self.ndirs += 1
        return ino
    def raw(self, parent, name, ino, dtype, inode_rec, extra):
        self.children.setdefault(parent, []).append((name, ino, dtype))
        self.recs.append(('raw', parent, ino, name, inode_rec, extra))
    def records(self):
        out = []
        rt = self.root_tmpl
        out.append((ikey(2, J_INODE), inode_val(1, 2, len(self.children[2]), 0o40755, name='root', tmpl=rt)))
        out.append((drec_key(1, 'root'), drec_val(2, 4)))
        out.append((ikey(3, J_INODE), inode_val(1, 3, 0, 0o40755, name='private-dir', tmpl=inode_of(3))))
        out.append((drec_key(1, 'private-dir'), drec_val(3, 4)))
        for r in self.recs:
            if r[0] == 'dir':
                _, parent, ino, name, tmpl, mode, owner, group = r
                out.append((ikey(ino, J_INODE), inode_val(parent, ino, len(self.children[ino]), mode, owner, group, name=name, tmpl=tmpl)))
            else:
                _, parent, ino, name, inode_rec, extra = r
                out.append((ikey(ino, J_INODE), inode_rec)); out.extend(extra)
        for parent, ch in self.children.items():
            for name, ino, dt in ch: out.append((drec_key(parent, name), drec_val(ino, dt)))
        out.sort(key=lambda kv: sort_key(kv[0]))
        return out

# The inode record of a System directory, minus xfields other than its name.
def sys_dir_tmpl(ino): return inode_of(ino)

vols = []
v = Vol('xART', 0x100); vols.append(v)
# The gigalocker restore creates on xART (seputil --gigalocker-init: open O_CREAT|O_EXCL 0600, F_PREALLOCATE
# contiguous, ftruncate 6 MiB, fsync -> zero-filled), named after IOPlatformUUID (pack deviceTree.platformUuid).
import json as _json0
_pk0 = _json0.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build', 'translator-pack-iphone11.json')))
if _pk0['deviceTree'].get('platformUuid'): v.zero_file(2, _pk0['deviceTree']['platformUuid'] + '.gl', 0x600000)
v = Vol('Preboot', 0x10); vols.append(v)
data = Vol('Data', 0x40, root_tmpl=sys_dir_tmpl(SYS_VAR)); vols.append(data)
def clone_tree(sys_ino, vol_ino):
    for name, (fid, _, dt) in sorted(kids(sys_ino)):
        if dt == 4:
            if name in ('staged_system_apps', 'MobileAsset'):
                n = data.mkdir(vol_ino, name, tmpl=sys_dir_tmpl(fid))   # keep the directory, not its bulk content
                continue
            n = data.mkdir(vol_ino, name, tmpl=sys_dir_tmpl(fid)); clone_tree(fid, n)
        elif dt == 10:   # symlink: inode + its com.apple.fs.symlink xattr, renumbered
            ino = data.next_ino; data.next_ino += 1
            ir = bytearray(inode_of(fid)); struct.pack_into('<QQ', ir, 0, vol_ino, ino)
            extra = [(ikey(ino, J_XATTR) + k[8:], val) for t, k, val in recs[fid] if t == J_XATTR]
            data.raw(vol_ino, name, ino, 10, bytes(ir), extra); data.nsym += 1
clone_tree(SYS_VAR, 2)
def ensure(vol, path):
    cur = 2
    for part in path.strip('/').split('/'):
        hit = [c for c in vol.children.get(cur, []) if c[0] == part]
        cur = hit[0][1] if hit else vol.mkdir(cur, part)
for p in ('wireless/baseband_data', 'MobileSoftwareUpdate', 'hardware'): ensure(data, p)
if SBAG:
    # --systembag: /private/var/keybags/systembag.kb (root:wheel 0600), authored by tools/author_keybag.py.
    ensure(data, 'keybags')
    kdir = [c for c in data.children[2] if c[0] == 'keybags'][0][1]
    data.zero_file(kdir, 'systembag.kb', 0, mode=0o100600, data=open(SBAG, 'rb').read())
if KSH:
    # krnl11-sh: Data is mounted at /private/var, so this is /private/var/krnl11/bin/sh (root:wheel 0755).
    ensure(data, 'krnl11/bin')
    kbin = [c for c in data.children[[c for c in data.children[2] if c[0] == 'krnl11'][0][1]] if c[0] == 'bin'][0][1]
    data.zero_file(kbin, 'sh', 0, mode=0o100755, data=open(KSH, 'rb').read())
    from sys_insert import SysTree
    plist = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'shell', 'com.krnl11.sh.plist'), 'rb').read()
    ino, pa = SysTree(d, SYSVOL_PADDR).add_file('System/Library/LaunchDaemons', 'com.krnl11.sh.plist', plist, alloc_contig)
    print(f'System: /System/Library/LaunchDaemons/com.krnl11.sh.plist inode {ino:#x} @ {pa:#x}')
    # The launchd job execs the System-volume copy: exec from the Data volume is refused with EPERM (STAGE5-LOG r60).
    ino, pa = SysTree(d, SYSVOL_PADDR).add_file('usr/libexec', 'ksh', open(KSH, 'rb').read(), alloc_contig, mode=0o100755)
    print(f'System: /usr/libexec/ksh inode {ino:#x} @ {pa:#x}')
if '--setup-done' in sys.argv:
    # Author the first-boot "setup complete" state into the Data volume (mounted at /private/var), so
    # Setup Assistant (Buddy) does not run and SpringBoard goes to the home screen. Approved authored
    # device state (the restore/first-boot writes these), not a code patch and not a faked frame.
    import plistlib
    def ensure_own(path, owner=0, group=0, mode=0o40755):
        cur = 2
        for part in path.strip('/').split('/'):
            hit = [c for c in data.children.get(cur, []) if c[0] == part]
            cur = hit[0][1] if hit else data.mkdir(cur, part, mode=mode, owner=owner, group=group)
        return cur
    # /var/mobile and its Library/Preferences are owned by mobile (uid/gid 501).
    prefs = ensure_own('mobile/Library/Preferences', owner=501, group=501, mode=0o40755)
    pb = plistlib.dumps({
        'SetupDone': True,
        'SetupFinishedAllSteps': True,
        'SetupState': 'Done',
        'GuessedCountry': 'US',
        'SetupLastExitWasSuccessful': True,
        'UserHasBeenAskedAboutAppleID': True,
    }, fmt=plistlib.FMT_BINARY)
    data.zero_file(prefs, 'com.apple.purplebuddy.plist', 0, mode=0o100644, owner=501, group=501, data=pb)
    print('Data: /private/var/mobile/Library/Preferences/com.apple.purplebuddy.plist SetupDone=1 (%d bytes)' % len(pb))

for _n, _p in BINS:
    from sys_insert import SysTree
    for _dir in BIN_DIRS:   # first System directory whose b-tree leaf has room (sys_insert does not split leaves)
        try: ino, pa = SysTree(d, SYSVOL_PADDR).add_file(_dir, _n, open(_p, 'rb').read(), alloc_contig, mode=0o100755); break
        except (ValueError, KeyError, IndexError) as e: print(f'System: {_dir} unusable ({e}); trying next')
    else: raise SystemExit(f'no System directory has room for {_n}')
    print(f'System: /{_dir}/{_n} inode {ino:#x} @ {pa:#x}')
# Preboot: <boot-manifest-hash>/usr/standalone/firmware is bind-mounted over /usr/standalone/firmware by mount-phase-1.
# The hash is the one the fake iBoot publishes in /chosen/boot-manifest-hash (pack deviceTree.bootManifestHashHex).
import json as _json
_pack = _json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build', 'translator-pack-iphone11.json')))
BMH = _pack['deviceTree']['bootManifestHashHex'].upper()
preboot = vols[1]
for p in ('usr/standalone/firmware', 'System/Library/Caches'): ensure(preboot, BMH + '/' + p)
# Restore also writes the personalized SEP image there (tools/author_sepimg4.py; local only).
SEPIMG4 = os.path.join(os.path.dirname(OUT) or '.', 'sep', 'sep-firmware.img4')
if os.path.exists(SEPIMG4):
    fw = 2
    for part in (BMH + '/usr/standalone/firmware').split('/'): fw = [c for c in preboot.children[fw] if c[0] == part][0][1]
    preboot.zero_file(fw, 'sep-firmware.img4', 0, mode=0o100644, data=open(SEPIMG4, 'rb').read())
vols.append(Vol('Baseband-Data', 0x80))
vols.append(Vol('Update', 0xC0))
vols.append(Vol('Hardware', 0x140))
# mount-phase-2 bind-mounts FactoryData/System/Library/Caches/com.apple.factorydata (Hardware volume) over System's.
ensure(vols[-1], 'FactoryData/System/Library/Caches/com.apple.factorydata')

# ---------------- write objects ----------------
next_oid = [nx['next_oid']]
def voids():
    o = next_oid[0]; next_oid[0] += 1; return o
container_omap_add = []
nx_fsoids = list(nx['fs_oid'])
for idx, vol in enumerate(vols, start=len(nx_fsoids)):
    recs_v = vol.records()
    # fs tree: virtual nodes; collect virtual oid -> phys for the volume omap
    fs_nodes = []
    root_oid, nodes = build_tree(recs_v, fixed=False, subtype=0x0e, physical=False, bt_flags=0x42, alloc_oid=voids)
    phys = alloc(len(nodes) + 5)
    vmap = []
    for (oid, blk), pa in zip(nodes, phys):
        d.write(pa, seal(blk)); vmap.append((oid, pa))
    sb_pa, om_pa, ext_pa, snap_pa, omt_pa_hint = phys[len(nodes):]
    # volume omap tree (physical): entries (oid, xid) -> (flags, size, paddr)
    om_entries = sorted((struct.pack('<QQ', o, XID), struct.pack('<IIQ', 0, BS, pa)) for o, pa in vmap)
    pa_iter = iter([omt_pa_hint] + [])
    def palloc():
        try: return next(pa_iter)
        except StopIteration: return alloc(1)[0]
    omt_root, omt_nodes = build_tree(om_entries, fixed=True, subtype=0x0b, physical=True, bt_flags=0x12, alloc_oid=palloc, info_kv=(16, 16))
    for o, blk in omt_nodes: d.write(o, seal(blk))
    om = bytearray(BS); struct.pack_into('<QQII', om, 8, om_pa, XID, 0x4000000b, 0)
    struct.pack_into('<IIIIQ', om, 32, 0, 0, 0x40000002, 0x40000002, omt_root); d.write(om_pa, seal(om))
    for pa, st in ((ext_pa, 0x0f), (snap_pa, 0x10)):
        r, n = build_tree(sorted(vol.phys_ext) if st == 0x0f else [], fixed=False, subtype=st, physical=True, bt_flags=0x52, alloc_oid=lambda pa=pa: pa)
        d.write(pa, seal(n[0][1]))
    # volume superblock (virtual oid in the container omap)
    vs = bytearray(sysv)
    vsoid = voids()
    struct.pack_into('<QQII', vs, 8, vsoid, XID, 0x0d, 0)
    struct.pack_into('<I', vs, 36, idx)
    struct.pack_into('<QQQ', vs, 40, 0x2, 0, 0x8)                  # features DEFRAG; incompat normalization-insensitive
    struct.pack_into('<QQQQ', vs, 64, TS, 0, 0, len(nodes) + 4 + len(omt_nodes) + vol.file_blocks)
    struct.pack_into('<III', vs, 116, 0x2, 0x40000002, 0x40000002)
    struct.pack_into('<QQQQQQ', vs, 128, om_pa, root_oid, ext_pa, snap_pa, 0, 0)
    struct.pack_into('<QQQQQQ', vs, 176, vol.next_ino, vol.nfiles, vol.ndirs, vol.nsym, 0, 0)
    struct.pack_into('<QQ', vs, 224, len(nodes) + 4 + len(omt_nodes) + vol.file_blocks, 0)
    vs[240:256] = uuid.uuid5(uuid.NAMESPACE_OID, 'krnl11-' + vol.name).bytes
    struct.pack_into('<QQ', vs, 256, TS, 0x1)                      # last_mod_time; fs_flags UNENCRYPTED
    vs[272:320] = b'\0' * 48; fb = b'newfs_apfs (945.200.129.100.12)'; vs[272:272 + len(fb)] = fb
    struct.pack_into('<QQ', vs, 304, TS, XID)
    vs[320:704] = b'\0' * 384
    vs[704:960] = b'\0' * 256; vs[704:704 + len(vol.name)] = vol.name.encode()
    struct.pack_into('<IHH', vs, 960, 3, vol.role, 0)            # next_doc_id = MIN_DOC_ID (fsck)
    vs[968:1056] = b'\0' * 88
    d.write(sb_pa, seal(vs))
    container_omap_add.append((vsoid, sb_pa)); nx_fsoids.append(vsoid)
    print(f'{vol.name:14s} role {vol.role:#x} vsb oid {vsoid:#x} @ {sb_pa:#x}; fs records {len(recs_v)} in {len(nodes)} node(s); dirs {vol.ndirs}')

# container omap: rebuild its tree with the new entries (in place, same xid)
com = bytearray(d.read(nx['omap_oid'])); ct_pa = Q(com, 48)
old = [(k, v) for k, v in btn_entries(d.read(ct_pa), (16, 16))]
assert btn(d.read(ct_pa))['level'] == 0
ents = sorted(old + [(struct.pack('<QQ', o, XID), struct.pack('<IIQ', 0, BS, pa)) for o, pa in container_omap_add])
_, cn = build_tree(ents, fixed=True, subtype=0x0b, physical=True, bt_flags=0x12, alloc_oid=lambda: ct_pa, info_kv=(16, 16))
assert len(cn) == 1
d.write(ct_pa, seal(cn[0][1]))

# space manager + CIBs + bitmaps
struct.pack_into('<QQIIQII', sm, 48, *dev)
for a, c in cibs.items(): d.write(a, seal(c))
for a, m in bitmaps.items(): d.write(a, bytes(m))
d.write(sm_paddr, seal(sm))

# nx superblock: both the block-0 copy and the checkpoint copy
for blk in (0, desc_base + nx_desc_idx):
    s = bytearray(d.read(blk))
    struct.pack_into('<Q', s, 88, next_oid[0])
    struct.pack_into('<100Q', s, 184, *(nx_fsoids + [0] * (100 - len(nx_fsoids))))
    d.write(blk, seal(s))

with open(OUT, 'wb') as f:
    for blk in sorted(d.ov): f.write(struct.pack('<Q', blk) + d.ov[blk])
print('overlay blocks', len(d.ov), '->', OUT)
