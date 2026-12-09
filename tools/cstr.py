#!/usr/bin/env python3
"""cstr.py <va_hex>...: print the C string at each kernelcache VA."""
import sys
sys.argv, args = ['x', '0', '0'], sys.argv[1:]
exec(open('/home/user/fakedevice/tools/dis.py').read().split('va = int')[0])
for a in args:
    o = va2off(int(a, 16)); print(a, b[o:o + 120].split(b'\0')[0] if o is not None else None)
