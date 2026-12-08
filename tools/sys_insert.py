"""Add one regular file to the System volume's live fs tree (in place, same xid), for author_volumes.py.

The 18H17 System volume has no snapshots (its snap-meta tree is empty), so the kernel mounts the live
tree and a record added here is what /System sees. Records added for a new file of inode I in dir P:
  * J_DREC   (P, name)                  -> the parent's leaf
  * J_INODE  I, J_DSTREAM_ID I, J_FILE_EXTENT (I, 0)   -> the last leaf (I = next_obj_id sorts last)
plus the parent inode's nchildren += 1 and the volume superblock's next_obj_id / num_files / fs_alloc_count.
Each touched leaf is repacked in place at its own block (the volume omap is unchanged). A leaf without
room for the new records is an error, never a silent split: the caller picks another way.
"""
import struct
from apfs import BS, btn, btn_entries, omap_lookup, seal, drec_key

J_INODE, J_DSTREAM_ID, J_FILE_EXTENT, J_DREC = 3, 6, 8, 9
OID_MASK = (1 << 60) - 1


def _sk(k):
    ot = struct.unpack_from('<Q', k)[0]; oid, t = ot & OID_MASK, ot >> 60
    if t == J_DREC: return (oid, t, struct.unpack_from('<I', k, 8)[0], k[12:])
    if t == J_FILE_EXTENT: return (oid, t, struct.unpack_from('<Q', k, 8)[0], b'')
    if t == 4: return (oid, t, 0, k[10:])
    return (oid, t, 0, b'')


def _ikey(oid, t): return struct.pack('<Q', (t << 60) | oid)


class SysTree:
    def __init__(self, d, vsb_pa):
        self.d, self.vsb_pa = d, vsb_pa
        self.vsb = bytearray(d.read(vsb_pa))
        q = lambda o: struct.unpack_from('<Q', self.vsb, o)[0]
        self.vomap, self.root = q(128), q(136)

    def _node(self, oid):
        pa = omap_lookup(self.d, self.vomap, oid); return pa, self.d.read(pa)

    def leaf_for(self, key):
        """(paddr, block) of the leaf a lookup of `key` descends to."""
        pa, b = self._node(self.root); t = _sk(key)
        while btn(b)['level'] > 0:
            ents = btn_entries(b, root=bool(btn(b)['flags'] & 1))
            pick = ents[0]
            for k, v in ents:
                if _sk(k) <= t: pick = (k, v)
            pa, b = self._node(struct.unpack('<Q', pick[1])[0])
        return pa, b

    def get(self, key):
        pa, b = self.leaf_for(key)
        for k, v in btn_entries(b):
            if k == key: return v
        return None

    def lookup_path(self, path):
        ino = 2
        for part in path.strip('/').split('/'):
            v = self.get(drec_key(ino, part))
            if v is None: raise KeyError(f'System: no {part!r} under inode {ino:#x} ({path})')
            ino = struct.unpack_from('<Q', v)[0]
        return ino

    def _repack(self, pa, b, ents):
        """Rewrite a non-root variable-kv leaf with `ents` (sorted), Apple's layout: TOC, keys packed from the
        TOC end, values packed down from the block end, no free lists."""
        n = btn(b); assert n['level'] == 0 and not (n['flags'] & 5), 'only non-root variable-kv leaves'
        toc_len = max(n['toc'][1], ((8 * len(ents) + 63) // 64) * 64)
        kstart = 56 + toc_len
        ksz = sum(len(k) for k, _ in ents); vsz = sum(len(v) for _, v in ents)
        free = BS - kstart - ksz - vsz
        if free < 0: raise ValueError(f'leaf {pa:#x} is full ({-free} bytes short); not splitting')
        out = bytearray(BS); out[:32] = b[:32]
        struct.pack_into('<HHI', out, 32, n['flags'], 0, len(ents))
        struct.pack_into('<8H', out, 40, 0, toc_len, ksz, free, 0xFFFF, 0, 0xFFFF, 0)
        ko = vo = 0
        for i, (k, v) in enumerate(ents):
            vo += len(v)
            struct.pack_into('<HHHH', out, 56 + 8 * i, ko, len(k), vo, len(v))
            out[kstart + ko:kstart + ko + len(k)] = k
            out[BS - vo:BS - vo + len(v)] = v
            ko += len(k)
        self.d.write(pa, seal(out))

    def _insert(self, recs):
        """recs: [(key, val)] all landing in one leaf, or a val to replace for an existing key."""
        pa, b = self.leaf_for(recs[0][0])
        for k, _ in recs: assert self.leaf_for(k)[0] == pa, 'records span leaves'
        ents = dict(btn_entries(b)); ents.update(dict(recs))
        self._repack(pa, b, sorted(ents.items(), key=lambda kv: _sk(kv[0])))

    def add_file(self, dir_path, name, data, alloc_contig, mode=0o100644, ts=None):
        p = self.lookup_path(dir_path)
        if self.get(drec_key(p, name)) is not None: raise FileExistsError(f'/{dir_path}/{name} exists on System')
        q = lambda o: struct.unpack_from('<Q', self.vsb, o)[0]
        ino = q(176); ts = ts if ts is not None else q(64)
        nblk = (len(data) + BS - 1) // BS; pa = alloc_contig(nblk)
        for i in range(nblk): self.d.write(pa + i, data[i * BS:(i + 1) * BS].ljust(BS, b'\0'))
        # the parent's inode: nchildren += 1 (an in-place value edit in its own leaf)
        pk = _ikey(p, J_INODE); pv = bytearray(self.get(pk)); struct.pack_into('<i', pv, 56, struct.unpack_from('<i', pv, 56)[0] + 1)
        self._insert([(pk, bytes(pv))])
        self._insert([(drec_key(p, name), struct.pack('<QQH', ino, ts, 8))])
        nm = name.encode() + b'\0'
        ds = struct.pack('<QQQQQ', len(data), nblk * BS, 0, len(data), 0)
        xf = struct.pack('<HH', 2, ((len(nm) + 7) // 8) * 8 + len(ds)) + struct.pack('<BBH', 4, 2, len(nm)) + struct.pack('<BBH', 8, 0x20, len(ds))
        xf += nm + b'\0' * (-len(nm) % 8) + ds
        inode = struct.pack('<QQQQQQQiIIIIIHHQ', p, ino, ts, ts, ts, ts, 0x8000, 1, 0, 0, 0, 0, 0, mode, 0, 0) + xf
        self._insert([(_ikey(ino, J_INODE), inode), (_ikey(ino, J_DSTREAM_ID), struct.pack('<I', 1)),
                      (_ikey(ino, J_FILE_EXTENT) + struct.pack('<Q', 0), struct.pack('<QQQ', nblk * BS, pa, 0))])
        # the root node's btree_info: key_count += 4 (drec, inode, dstream id, extent); longest key/value kept >=
        rpa = omap_lookup(self.d, self.vomap, self.root); rb = bytearray(self.d.read(rpa)); io = BS - 40
        lk, lv, kc = struct.unpack_from('<IIQ', rb, io + 16)
        struct.pack_into('<IIQ', rb, io + 16, max(lk, len(drec_key(p, name))), max(lv, len(inode)), kc + 4)
        self.d.write(rpa, seal(rb))
        struct.pack_into('<Q', self.vsb, 176, ino + 1)
        struct.pack_into('<Q', self.vsb, 184, q(184) + 1)
        struct.pack_into('<Q', self.vsb, 88, q(88) + nblk)
        self.d.write(self.vsb_pa, seal(self.vsb))
        return ino, pa
