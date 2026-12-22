# as forms.py, for the code in the local kernelcache (kernelcache/kernelcache.raw): unique instruction shapes capstone can decode
import numpy as np,json,struct,re
from capstone import *
B=open('kernelcache/kernelcache.raw','rb').read();R=[]
def mo(o,base):
    n=struct.unpack_from('<I',B,o+16)[0];p=o+32
    for _ in range(n):
        c,s=struct.unpack_from('<II',B,p)
        if c==0x19:
            nm=B[p+8:p+24].rstrip(b'\0').decode();va,vs,fo,fs=struct.unpack_from('<QQQQ',B,p+24);pr=struct.unpack_from('<I',B,p+60)[0]
            if base is None: print(nm,hex(va),hex(fo),fs,pr)
            if pr&4 or 'EXEC' in nm: R.append((fo,fs))
        p+=s
mo(0,None)
W=np.unique(np.concatenate([np.frombuffer(B[o:o+(l&~3)],'<u4') for o,l in R]));print('unique words',len(W))
g=(W>>25)&15;W=W[((g&7)==7)|(g==5)|(g==13)|(g==8)|(g==9)]
md=Cs(CS_ARCH_ARM64,CS_MODE_ARM);out={};rng=np.random.default_rng(1)
k=W>>10;_,ix=np.unique(k,return_index=True);W=W[ix];print('shapes',len(W))
for w in W:
    w=int(w);d=list(md.disasm_lite(w.to_bytes(4,'little'),0))
    if not d: continue
    _,_,mn,ops=d[0];op=re.sub(r'#-?(0x)?[0-9a-f.]+','#',re.sub(r'\b([vxwqdshb])\d+',r'\1',ops)).replace('xzr','x').replace('wzr','w').replace('sp','x')
    e=out.setdefault(mn+' '+re.sub(r'\[\d+\]','[i]',op),[0,[]]);e[0]+=1
    if len(e[1])<10:e[1].append(w)
json.dump(out,open('/tmp/isa_diff/forms.json','w'));print('forms',len(out))
