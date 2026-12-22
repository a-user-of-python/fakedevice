import json,struct,re
J=json.load(open('/tmp/isa_diff/forms.json'));out=[];nm={}
for k,(c,ws) in J.items():
    if re.search(r'\bz|\bp\d|za|/m|/z',k) or k.startswith(('udf','bc.','b','cb','tbz','tbnz','sm3','sm4','msr','mrs','sys','hint','svc','brk','hlt','dc','ic','at ','tlbi','esb','isb','dsb','dmb','xpac','aut','pac','ret','eret','irg','gmi','subg','addg','subp','bfcvt','bfdot','bfmla','bfmmla','usdot','sudot','smmla','ummla','usmmla','rmif','setf','cfinv','axflag','xaflag','sha512' if 0 else 'zzz')) and not k.startswith(('bic','bif','bit','bsl','bfi','bfxil','bfm','bfc','bcax')):continue
    for w in ws+[x^(r<<5)^(t<<16) for x in ws[:3] for r,t in ((1,2),(4,1),(3,8))]:
        g=(w>>25)&15
        simd=(g&7)==7
        if not simd and g not in (5,13,8,9):continue
        if g in(8,9) and (w>>24)&0x1f==0x10:continue
        rd,rn,rm=w&31,(w>>5)&31,(w>>16)&31
        if not simd and (rd==31 or rn==31):continue
        if simd and (w>>28)&1 and ((w>>21)&1 or not (w>>30)&1) and rd==31 and (w&0x5F000000)==0x1E000000: continue
        out.append(w);nm[w]=k
open('/tmp/isa_diff/w.bin','wb').write(b''.join(struct.pack('<I',w) for w in out));json.dump(nm,open('/tmp/isa_diff/nm.json','w'));print(len(out))
