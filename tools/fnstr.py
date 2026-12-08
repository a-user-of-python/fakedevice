#!/usr/bin/env python3
"""fnstr.py <va_hex>...: print the C strings referenced (adrp+add) within 0x800 bytes before each VA — a quick 'which function is this' hint."""
import sys, struct, re, subprocess
sys.argv_saved = sys.argv; sys.argv = ['x', '0', '0']
exec(open('/home/user/fakedevice/tools/dis.py').read().split("va = int(sys.argv[1]")[0])
def cstr(va):
    o = va2off(va)
    if o is None: return None
    e = b.find(b'\0', o, o + 200); s = b[o:e]
    return s.decode('latin1') if e > o and all(32 <= c < 127 for c in s) else None
for a in sys.argv_saved[1:]:
    va = int(a, 16); start = va - 0x800; off = va2off(start); words = b[off:off + 0x800 + 8]
    hexs = ' '.join('0x%02x' % x for x in words)
    r = subprocess.run(['llvm-mc', '--disassemble', '--triple=aarch64', '-mattr=+v8.5a,+pauth'], input=hexs, capture_output=True, text=True)
    lines = [l.strip() for l in r.stdout.splitlines() if l.strip() and not l.strip().startswith('.text')]
    pages = {}; found = []
    for i, l in enumerate(lines):
        pc = start + 4*i
        m = re.match(r'adrp\s+(x\d+), #(-?\d+)', l)
        if m: pages[m.group(1)] = (pc & ~0xfff) + int(m.group(2)); continue
        m = re.match(r'add\s+(x\d+), (x\d+), #(\d+)', l)
        if m and m.group(2) in pages:
            s = cstr(pages[m.group(2)] + int(m.group(3)))
            if s: found.append(s[:90])
    print(hex(va), '|', ' || '.join(found[-4:]))
