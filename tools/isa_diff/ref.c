// reads words (u32) from argv[1]; for each word and each of NS register states runs it natively and appends in/out state to argv[2]
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <signal.h>
#include <setjmp.h>
#include <sys/mman.h>
typedef struct { uint8_t v[512]; uint64_t x[31]; uint64_t nzcv; } St;
extern char tmpl[], tmpl_slot[], tmpl_end[];
__asm__(".text\n.global tmpl\ntmpl:\n"
"stp x29,x30,[sp,#-160]!\nstp x19,x20,[sp,#16]\nstp x21,x22,[sp,#32]\nstp x23,x24,[sp,#48]\nstp x25,x26,[sp,#64]\nstp x27,x28,[sp,#80]\nstp d8,d9,[sp,#96]\nstp d10,d11,[sp,#112]\nstp d12,d13,[sp,#128]\nstp d14,d15,[sp,#144]\n"
"str x1,[sp,#-16]!\n"
"ld1 {v0.16b-v3.16b},[x0],#64\nld1 {v4.16b-v7.16b},[x0],#64\nld1 {v8.16b-v11.16b},[x0],#64\nld1 {v12.16b-v15.16b},[x0],#64\nld1 {v16.16b-v19.16b},[x0],#64\nld1 {v20.16b-v23.16b},[x0],#64\nld1 {v24.16b-v27.16b},[x0],#64\nld1 {v28.16b-v31.16b},[x0],#64\n"
"ldr x1,[x0,#248]\nmsr nzcv,x1\nldp x29,x30,[x0,#232]\nldp x27,x28,[x0,#216]\nldp x25,x26,[x0,#200]\nldp x23,x24,[x0,#184]\nldp x21,x22,[x0,#168]\nldp x19,x20,[x0,#152]\nldp x17,x18,[x0,#136]\nldp x15,x16,[x0,#120]\nldp x13,x14,[x0,#104]\nldp x11,x12,[x0,#88]\nldp x9,x10,[x0,#72]\nldp x7,x8,[x0,#56]\nldp x5,x6,[x0,#40]\nldp x3,x4,[x0,#24]\nldp x1,x2,[x0,#8]\nldr x0,[x0]\n"
".global tmpl_slot\ntmpl_slot:\nnop\n"
"str x0,[sp,#8]\nldr x0,[sp]\n"
"st1 {v0.16b-v3.16b},[x0],#64\nst1 {v4.16b-v7.16b},[x0],#64\nst1 {v8.16b-v11.16b},[x0],#64\nst1 {v12.16b-v15.16b},[x0],#64\nst1 {v16.16b-v19.16b},[x0],#64\nst1 {v20.16b-v23.16b},[x0],#64\nst1 {v24.16b-v27.16b},[x0],#64\nst1 {v28.16b-v31.16b},[x0],#64\n"
"stp x1,x2,[x0,#8]\nstp x3,x4,[x0,#24]\nstp x5,x6,[x0,#40]\nstp x7,x8,[x0,#56]\nstp x9,x10,[x0,#72]\nstp x11,x12,[x0,#88]\nstp x13,x14,[x0,#104]\nstp x15,x16,[x0,#120]\nstp x17,x18,[x0,#136]\nstp x19,x20,[x0,#152]\nstp x21,x22,[x0,#168]\nstp x23,x24,[x0,#184]\nstp x25,x26,[x0,#200]\nstp x27,x28,[x0,#216]\nstp x29,x30,[x0,#232]\nmrs x1,nzcv\nstr x1,[x0,#248]\nldr x1,[sp,#8]\nstr x1,[x0]\nadd sp,sp,#16\n"
"ldp x19,x20,[sp,#16]\nldp x21,x22,[sp,#32]\nldp x23,x24,[sp,#48]\nldp x25,x26,[sp,#64]\nldp x27,x28,[sp,#80]\nldp d8,d9,[sp,#96]\nldp d10,d11,[sp,#112]\nldp d12,d13,[sp,#128]\nldp d14,d15,[sp,#144]\nldp x29,x30,[sp],#160\nret\n.global tmpl_end\ntmpl_end:\nnop\n");
static sigjmp_buf jb; static void onill(int s){ siglongjmp(jb,1); }
static uint64_t sd=88172645463325252ull; static uint64_t rnd(){ sd^=sd<<13; sd^=sd>>7; sd^=sd<<17; return sd*2685821657736338717ull; }
static uint16_t h16(){ return ((rnd()&1)<<15)|((10+rnd()%10)<<10)|(rnd()&1023); }
static void fill(St*s,int k){
  for(int i=0;i<64;i++){ uint64_t r=rnd(); ((uint64_t*)s->v)[i]=r;
    if(k==1) for(int j=0;j<2;j++){ float f=(float)((int64_t)(rnd()%20000)-10000)/(1<<(rnd()%8)); memcpy(s->v+i*8+j*4,&f,4); }
    if(k==2){ double d=(double)((int64_t)(rnd()%2000000)-1000000)/(1<<(rnd()%12)); memcpy(s->v+i*8,&d,8); }
    if(k==3) for(int j=0;j<4;j++){ uint16_t h=h16(); memcpy(s->v+i*8+j*2,&h,2); }
    if(k==4) for(int j=0;j<8;j++){ static const uint8_t e[8]={0,1,0x7f,0x80,0xff,0x7f,0x80,0xfe}; s->v[i*8+j]=e[rnd()&7]; } }
  for(int i=0;i<31;i++){ uint64_t r=rnd(); s->x[i]= k==0?r: k==4? (r&1?~0ull<<(r>>58):1ull<<(r>>58)) : r>>(r>>58); }
  s->nzcv=(rnd()&15)<<28; }
int main(int c,char**a){ FILE*f=fopen(a[1],"rb"),*o=fopen(a[2],"wb"); size_t n=tmpl_end-tmpl;
  uint8_t*p=mmap(0,65536,7,MAP_PRIVATE|MAP_ANONYMOUS,-1,0); memcpy(p,tmpl,n); uint32_t*slot=(uint32_t*)(p+(tmpl_slot-tmpl));
  struct sigaction sa={0}; sa.sa_handler=onill; sa.sa_flags=SA_NODEFER; sigaction(SIGILL,&sa,0); sigaction(SIGSEGV,&sa,0); sigaction(SIGTRAP,&sa,0);
  uint32_t w; int NS=c>3?atoi(a[3]):5; while(fread(&w,4,1,f)==1){ *slot=w; __builtin___clear_cache((char*)p,(char*)p+n);
    for(int k=0;k<NS;k++){ St in,out; fill(&in,k); memset(&out,0,sizeof out); uint32_t ok=0; if(!sigsetjmp(jb,1)){ ((void(*)(St*,St*))p)(&in,&out); ok=1; }
      fwrite(&w,4,1,o); fwrite(&ok,4,1,o); fwrite(&in,sizeof in,1,o); fwrite(&out,sizeof out,1,o); if(!ok)break; } } return 0; }
