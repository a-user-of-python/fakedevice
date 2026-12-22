# unique instruction shapes in the shared cache text (Rd/Rn cleared), with counts, that capstone can decode
import numpy as np,json
from capstone import *
import struct,mmap
F=open('rootfs/dsc/dsc','rb');B=mmap.mmap(F.fileno(),0,access=mmap.ACCESS_READ)
io,ic=struct.unpack_from('<II',B,0x18);R=[]
for i in range(ic):
    ad=struct.unpack_from('<Q',B,io+32*i)[0]-0x180000000
    if not 0<=ad<0x54664000:continue
    n=struct.unpack_from('<I',B,ad+16)[0];o=ad+32
    for _ in range(n):
        c,sz=struct.unpack_from('<II',B,o)
        if c==0x19:
            ns=struct.unpack_from('<I',B,o+64)[0]
            for j in range(ns):
                p=o+72+80*j;va,l=struct.unpack_from('<QQ',B,p+32);fl=struct.unpack_from('<I',B,p+64)[0]
                if fl&0x80000000 and 0x180000000<=va<0x1d4664000:R.append((va-0x180000000,l))
        o+=sz
print('images',ic,'code sections',len(R),sum(r[1] for r in R)>>20,'MB')
f=np.memmap('rootfs/dsc/dsc',dtype='<u4',mode='r')
cnt=np.zeros(1<<22,np.uint32);ex=np.zeros(1<<22,np.uint32)
for o,l in R:
    w=np.array(f[o//4:(o+l)//4]);k=w>>10
    br=((w>>26)&0x1f)==5; ad=((w>>24)&0x1f)==0x10; w=w[~(br|ad)];k=k[~(br|ad)]
    np.add.at(cnt,k,1) if len(k)<200000 else cnt.__iadd__(np.bincount(k,minlength=1<<22).astype(np.uint32));ex[k]=w
idx=np.nonzero(cnt>=1)[0];print('shapes',len(idx))
md=Cs(CS_ARCH_ARM64,CS_MODE_ARM);out={}
import re
for i in idx:
    w=int(ex[i])
    d=list(md.disasm(w.to_bytes(4,'little'),0))
    if not d:continue
    d=d[0];op=re.sub(r'#-?(0x)?[0-9a-f.]+','#',re.sub(r'\b([vxwqdshb])\d+',r'\1',d.op_str)).replace('xzr','x').replace('wzr','w').replace('sp','x')
    k=d.mnemonic+' '+re.sub(r'\[\d+\]','[i]',op)
    e=out.setdefault(k,[0,[]]);e[0]+=int(cnt[i])
    if len(e[1])<6:e[1].append(w)
json.dump(out,open('/tmp/isa_diff/forms.json','w'));print('forms',len(out))
