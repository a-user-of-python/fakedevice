import sys,struct,subprocess
b=open('/home/user/fakedevice/runs/agx/armfw_g12p.bin','rb').read()
o=b.find(b'\xcf\xfa\xed\xfe'); mo=b[o:]
n=struct.unpack_from('<I',mo,16)[0];p=32;S=[]
for _ in range(n):
    c,s=struct.unpack_from('<II',mo,p)
    if c==0x19:
        va,vs,fo,fs=struct.unpack_from('<QQQQ',mo,p+24);S.append((va,vs,fo,fs))
    p+=s
def rd(va,k):
    for v,vs,fo,fs in S:
        if v<=va<v+fs: return mo[fo+va-v:fo+va-v+k]
va=int(sys.argv[1],16);k=int(sys.argv[2])
w=rd(va,4*k)
if len(sys.argv)>3: 
    print(' '.join('%016x'%struct.unpack_from('<Q',w,i)[0] for i in range(0,len(w),8)));sys.exit()
r=subprocess.run(['llvm-mc','--disassemble','--triple=aarch64','-mattr=+v8.5a,+pauth'],input=' '.join('0x%02x'%x for x in w),capture_output=True,text=True)
for i,l in enumerate([l.strip() for l in r.stdout.splitlines() if l.strip() and not l.strip().startswith('.text')]):print('%x: %s'%(va+4*i,l))
