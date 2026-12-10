#!/usr/bin/env python3
"""ksh_into_overlay.py <in.overlay> <old-ksh> <new-ksh> <out.overlay>
Replaces every copy of the old krnl11-sh in a SAVED overlay (one booted past first-boot, e.g. rootfs/volumes-kb.overlay)
with the new build, in place: same blocks, same inode size. The new binary must be no larger than the old one; it is
zero-padded to the old size (bytes after the code signature are not covered by the cdhash). Fresh overlays from
author_volumes.py run the first-boot launchd tasks and do not reach the shell (STAGE5-LOG r104)."""
import sys, struct
inp, oldp, newp, out = sys.argv[1:5]
BS = 4096
ov = bytearray(open(inp, 'rb').read()); old = open(oldp, 'rb').read(); new = open(newp, 'rb').read()
assert len(new) <= len(old), f'new ksh {len(new)} > old {len(old)}'
new = new + bytes(len(old) - len(new))
recs = {struct.unpack_from('<Q', ov, o)[0]: o + 8 for o in range(0, len(ov), 8 + BS)}
nb = (len(old) + BS - 1) // BS
blk = lambda b, i: b[i * BS:(i + 1) * BS].ljust(BS, b'\0')
starts = [l for l, o in recs.items() if ov[o:o + BS] == blk(old, 0)]
assert starts, 'old ksh not found'
for s in starts:
    for i in range(nb):
        o = recs.get(s + i); assert o is not None and ov[o:o + BS][:len(blk(old, i))] == blk(old, i), f'copy at {s:#x} not contiguous at block {i}'
        ov[o:o + BS] = blk(new, i)
    print(f'replaced ksh at lba {s:#x} ({nb} blocks)')
open(out, 'wb').write(ov)
