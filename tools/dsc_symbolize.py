#!/usr/bin/env python3
"""dsc_symbolize.py <file|-> : rewrite every shared-cache address in the 'bt' lines of a tools/proc_threads.cjs dump as
image!symbol+offset. The slide comes from mach_msg_trap, whose slid return address is given as SLIDE_PC (default: the commonest
first frame of an x16=-31 thread). Uses the export tries and the cache's local symbols (nearest symbol below)."""
import struct, sys, mmap, re, os, bisect, collections, pickle
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'rootfs', 'dsc', 'dsc'); IDX = D + '.syms.pkl'
f = open(D, 'rb'); b = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
U = struct.unpack_from
mo, mc, io, ic = U('<IIII', b, 0x10); maps = [U('<QQQII', b, mo + i * 32) for i in range(mc)]
def off(va):
    for a, s, fo, mp, ip in maps:
        if a <= va < a + s: return fo + va - a
def cs(o): return b[o:b.find(b'\0', o)].decode('latin1')
def uleb(o):
    r = sh = 0
    while True:
        x = b[o]; o += 1; r |= (x & 0x7f) << sh; sh += 7
        if not x & 0x80: return r, o
def trie(start, size, base, out):
    st = [(start, '')]
    while st:
        o, pre = st.pop(); n, o = uleb(o); e = o + n
        if n:
            fl, q = uleb(o)
            if not fl & 8:
                a, q = uleb(q); out.append((a if fl & 3 == 2 else base + a, pre))
        k = b[e]; o = e + 1
        for _ in range(k):
            s = cs(o); o += len(s) + 1; c, o = uleb(o); st.append((start + c, pre + s))
def build():
    imgs, syms = [], []
    for i in range(ic):
        addr, _, _, po, _ = U('<QQQII', b, io + i * 32); h = off(addr); path = cs(po); ncmds = U('<I', b, h + 16)[0]; p = h + 32; end = addr
        for _ in range(ncmds):
            c, s = U('<II', b, p)
            if c == 0x19 and b[p+8:p+24].rstrip(b'\0') == b'__TEXT': end = addr + U('<Q', b, p + 32)[0]
            if c == 0x22: t = U('<II', b, p + 40); t[1] and trie(t[0], t[1], addr, syms)
            if c == 0x80000033: t = U('<II', b, p + 8); t[1] and trie(t[0], t[1], addr, syms)
            if c == 2:
                so, n, sto, _ = U('<IIII', b, p + 8)
                for j in range(n):
                    sx, ty, se, de, va = U('<IBBHQ', b, so + j * 16)
                    if ty & 0xe == 0xe and va and not ty & 0xe0: syms.append((va, cs(sto + sx)))
            p += s
        imgs.append((addr, end, path.split('/')[-1]))
    lo, ls = U('<QQ', b, 0x48)
    if lo and ls:
        no, nc, sto, ss, eo, en = U('<IIIIII', b, lo)
        for j in range(nc):
            sx, ty, se, de, va = U('<IBBHQ', b, lo + no + j * 16)
            if ty & 0xe == 0xe and va: syms.append((va, cs(lo + sto + sx)))
    syms = sorted(x for x in set(syms) if x[1] != '<redacted>'); imgs.sort(); return imgs, syms
if os.path.exists(IDX): imgs, syms = pickle.load(open(IDX, 'rb'))
else: imgs, syms = build(); pickle.dump((imgs, syms), open(IDX, 'wb'))
keys = [s[0] for s in syms]; ik = [i[0] for i in imgs]
t = (sys.stdin if sys.argv[1] == '-' else open(sys.argv[1])).read()
trap = next(a for a, n in syms if n == '_mach_msg_trap')
pc = int(os.environ['SLIDE_PC'], 16) if 'SLIDE_PC' in os.environ else int(collections.Counter(re.findall(r'x16=-31 .*\n\s+bt ([0-9a-f]+)', t)).most_common(1)[0][0], 16)
slide = pc - 8 - trap; print('slide', hex(slide), 'symbols', len(syms))
def name(m):
    v = int(m.group(0), 16) - slide; i = bisect.bisect_right(ik, v) - 1
    if i < 0 or v >= imgs[i][1]: return m.group(0)
    k = bisect.bisect_right(keys, v) - 1; s = syms[k] if keys[k] >= imgs[i][0] else (imgs[i][0], '')
    return '\n        %x %s!%s+0x%x' % (v, imgs[i][2], s[1], v - s[0])
print(re.sub(r'(?m)^(\s+bt .*)$', lambda l: re.sub(r'\b1[0-9a-f]{8}\b', name, l.group(1)), t))
