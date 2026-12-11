#!/usr/bin/env python3 -I
"""gfx_fwmem.py <steps.json> [lo hi]: list the firmware's loads/stores (unique pc,ea) whose effective address is in [lo,hi) (default 0xffffffa000000000..+4GB).
Input from tools/gfx_fwmem.cjs. Decodes simple addressing forms only ([xn,#imm], pre/post-index, [xn,xm{,ext}])."""
import sys,json,struct,re
from capstone import *
from capstone.arm64 import *
b=open('/home/user/fakedevice/runs/agx/armfw_g12p.bin','rb').read()
o=b.find(b'\xcf\xfa\xed\xfe');mo=b[o:]
n=struct.unpack_from('<I',mo,16)[0];p=32;S=[]
for _ in range(n):
    c,s=struct.unpack_from('<II',mo,p)
    if c==0x19:
        va,vs,fo,fs=struct.unpack_from('<QQQQ',mo,p+24);S.append((va,vs,fo,fs))
    p+=s
def rd(va,k):
    for v,vs,fo,fs in S:
        if v<=va<v+fs: return mo[fo+va-v:fo+va-v+k]
md=Cs(CS_ARCH_ARM64,CS_MODE_ARM);md.detail=True
steps=json.load(open(sys.argv[1]))
lo=int(sys.argv[2],16) if len(sys.argv)>2 else 0xffffffa000000000
hi=int(sys.argv[3],16) if len(sys.argv)>3 else lo+(1<<32)
M=(1<<64)-1
seen={};cache={}
for idx,st in enumerate(steps):
    pc=int(st[0],16);R=[int(x,16) for x in st[1:]]
    if pc not in cache:
        code=rd(pc,4);ins=list(md.disasm(code,pc)) if code else []
        cache[pc]=ins[0] if ins else None
    i=cache[pc]
    if i is None: continue
    mem=None
    for op in i.operands:
        if op.type==ARM64_OP_MEM: mem=op.mem
    if mem is None: continue
    if i.mnemonic.startswith(('prf','dc','ic')): continue
    base=0 if mem.base==0 else None
    def reg(r):
        if r==ARM64_REG_SP: return 0  # unknown sp
        if r==ARM64_REG_XZR: return 0
        nm=i.reg_name(r)
        if nm.startswith('x'): return R[int(nm[1:])]
        if nm.startswith('w'): return R[int(nm[1:])]&0xffffffff
        return None
    bv=reg(mem.base)
    if bv is None: continue
    ea=bv
    if mem.index: 
        iv=reg(mem.index)
        if iv is None: continue
        ea+=iv  # shift ignored unless in op_str
        m=re.search(r'lsl #(\d+)',i.op_str)
        if m: ea=bv+(iv<<int(m.group(1)))
    else:
        if i.op_str.find('], #')>=0 and not i.op_str.endswith('!'): pass
        else: ea+=mem.disp
    ea&=M
    if lo<=ea<hi:
        k=(pc,ea)
        if k not in seen: seen[k]=(idx,i.mnemonic,i.op_str)
for (pc,ea),(idx,mn,os) in sorted(seen.items(),key=lambda x:x[1][0]):
    print('%7d pc %x ea %x  %s %s'%(idx,pc,ea,mn,os))
