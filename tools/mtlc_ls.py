#!/usr/bin/env python3
"""mtlc_ls.py <dir-in-System-volume>: list a directory (uses rootfs/sysrecs.pkl)."""
import pickle, struct, sys
recs = pickle.load(open('rootfs/sysrecs.pkl', 'rb')); J_DREC = 9
def kids(ino): return {k[12:-1].decode(): struct.unpack_from('<Q', v)[0] for t, k, v in recs.get(ino, []) if t == J_DREC}
ino = 2
for p in sys.argv[1].strip('/').split('/'):
    if p: ino = kids(ino)[p]
for n, i in sorted(kids(ino).items()): print(n, i)
