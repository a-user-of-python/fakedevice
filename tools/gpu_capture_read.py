#!/usr/bin/env python3
"""Read a fakedevice-gpu-capture.txt (build/gpu_capture.js) back into blocks.
Usage: python3 -I tools/gpu_capture_read.py CAPTURE [--list] [--hexdump TAGPREFIX] [--out DIR]
--list prints every block; --hexdump prints blocks whose tag starts with TAGPREFIX; --out writes each block to DIR/<n>_<tag>.bin.
Captures hold guest memory of the user's own boot: keep them and the --out files out of the repo."""
import base64, re, sys, os

def read(path):
    blocks, cur, head = [], None, []
    for line in open(path, encoding='utf-8', errors='replace'):
        line = line.rstrip('\n')
        m = re.match(r'BLOCK (.*) va=(\S+) pa=(\S+) len=(\S+)$', line)
        if m:
            if cur: blocks.append(cur)
            cur = {'tag': m.group(1), 'va': int(m.group(2), 16), 'pa': int(m.group(3), 16), 'len': int(m.group(4), 16), 'b64': []}
        elif cur is not None and re.fullmatch(r'[A-Za-z0-9+/=]{1,120}', line):
            cur['b64'].append(line)
        else:
            if cur: blocks.append(cur); cur = None
            head.append(line)
    if cur: blocks.append(cur)
    for b in blocks:
        b['data'] = base64.b64decode(''.join(b.pop('b64')))
        assert len(b['data']) == b['len'], (b['tag'], len(b['data']), b['len'])
    return head, blocks

def hexdump(b):
    d = b['data']
    for i in range(0, len(d), 16):
        row = d[i:i + 16]
        print('%016x  %s' % (b['va'] + i, ' '.join('%02x' % x for x in row)))

if __name__ == '__main__':
    a = sys.argv[1:]
    head, blocks = read(a[0])
    print('\n'.join(l for l in head if l))
    print('%d blocks, %d bytes' % (len(blocks), sum(b['len'] for b in blocks)))
    if '--list' in a:
        for b in blocks: print('%-50s va=%#x pa=%#x len=%#x' % (b['tag'], b['va'], b['pa'], b['len']))
    if '--hexdump' in a:
        p = a[a.index('--hexdump') + 1]
        for b in blocks:
            if b['tag'].startswith(p): print('==', b['tag'], hex(b['va'])); hexdump(b)
    if '--out' in a:
        d = a[a.index('--out') + 1]; os.makedirs(d, exist_ok=True)
        for n, b in enumerate(blocks):
            open(os.path.join(d, '%03d_%s.bin' % (n, re.sub(r'[^\w.]+', '_', b['tag']))), 'wb').write(b['data'])
