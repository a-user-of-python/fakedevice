/* gputest builtin (Darwin only): the smallest real Metal client, loaded with dlopen in a forked child so the shell
 * never depends on Metal. Same code as gputest/gputest.c. */
typedef void *id; typedef void *SEL;
extern void *dlopen(const char *, int); extern void *dlsym(void *, const char *);
static id (*objc_getClass)(const char *); static SEL (*sel_registerName)(const char *);
static void *objc_msgSend; static id (*MTLCreateSystemDefaultDevice)(void);
static void gexit(int c) { S1(SYS_exit, c); }
static void gwrite(const void *b, size_t n) { S3(SYS_write, 1, (long)b, n); }
#define MSG(T, ...) ((T(*)(__VA_ARGS__))objc_msgSend)
static void puts_(const char *s) { size_t n = 0; while (s[n]) n++; gwrite(s, n); }
static void hex(const char *k, unsigned long v) {
  char b[40]; int i = 0; puts_(k); b[i++] = '0'; b[i++] = 'x';
  for (int s = 60; s >= 0; s -= 4) { int d = (v >> s) & 15; if (i > 2 || d || s == 0) b[i++] = "0123456789abcdef"[d]; }
  b[i++] = '\n'; gwrite(b, i);
}
static id m0(id o, const char *s) { return MSG(id, id, SEL)(o, sel_registerName(s)); }
static int gpu_main(int argc, char **argv) {
  /* Address-taken calls go through the non-lazy GOT (__DATA_CONST): no __DATA/__la_symbol_ptr segment, so the
   * shell stays within its original disk allocation. */
  void *(*volatile dlopen_)(const char *, int) = &dlopen; void *(*volatile dlsym_)(void *, const char *) = &dlsym;
  void *lo = dlopen_("/usr/lib/libobjc.A.dylib", 1), *mt = dlopen_("/System/Library/Frameworks/Metal.framework/Metal", 1);
  if (!lo || !mt) { puts_("gt: dlopen fail\n"); gexit(1); }
  objc_getClass = dlsym_(lo, "objc_getClass"); sel_registerName = dlsym_(lo, "sel_registerName");
  objc_msgSend = dlsym_(lo, "objc_msgSend"); MTLCreateSystemDefaultDevice = dlsym_(mt, "MTLCreateSystemDefaultDevice");
  puts_("gt: dev\n");
  id dev = MTLCreateSystemDefaultDevice(); hex("device ", (unsigned long)dev);
  if (!dev) { puts_("gt: no dev\n"); gexit(2); }
  id q = m0(dev, "newCommandQueue"); hex("queue ", (unsigned long)q); if (!q) gexit(3);
  id cb = m0(q, "commandBuffer"); hex("cmdbuf ", (unsigned long)cb); if (!cb) gexit(4);
  if (argc > 1 && argv[1][0] == 'c') {
    id td = MSG(id, id, SEL, unsigned long, unsigned long, unsigned long, int)(objc_getClass("MTLTextureDescriptor"),
      sel_registerName("texture2DDescriptorWithPixelFormat:width:height:mipmapped:"), 80 /*BGRA8Unorm*/, 64, 64, 0);
    MSG(void, id, SEL, unsigned long)(td, sel_registerName("setUsage:"), 4 /*RenderTarget*/);
    id tex = MSG(id, id, SEL, id)(dev, sel_registerName("newTextureWithDescriptor:"), td); hex("texture ", (unsigned long)tex);
    puts_("gt: rpd\n"); id rp = m0(objc_getClass("MTLRenderPassDescriptor"), "renderPassDescriptor"); hex("rpd ", (unsigned long)rp);
    id ca = MSG(id, id, SEL, unsigned long)(m0(rp, "colorAttachments"), sel_registerName("objectAtIndexedSubscript:"), 0);
    puts_("gt: ca\n"); MSG(void, id, SEL, id)(ca, sel_registerName("setTexture:"), tex); puts_("gt: tex set\n");
    MSG(void, id, SEL, unsigned long)(ca, sel_registerName("setLoadAction:"), 2 /*Clear*/);
    MSG(void, id, SEL, unsigned long)(ca, sel_registerName("setStoreAction:"), 1 /*Store*/);
    MSG(void, id, SEL, double, double, double, double)(ca, sel_registerName("setClearColor:"), 0.0, 0.5, 1.0, 1.0);
    puts_("gt: clr done\n"); puts_("gt: encoder\n"); id enc = MSG(id, id, SEL, id)(cb, sel_registerName("renderCommandEncoderWithDescriptor:"), rp); hex("encoder ", (unsigned long)enc);
    if (enc) m0(enc, "endEncoding");
  }
  puts_("gt: commit\n"); m0(cb, "commit");
  puts_("gt: wait\n"); m0(cb, "waitUntilCompleted");
  hex("status ", (unsigned long)m0(cb, "status"));
  id err = m0(cb, "error"); hex("error ", (unsigned long)err);
  if (err) {
    hex("err code ", (unsigned long)m0(err, "code"));
    const char *(*u8)(id, SEL) = (const char *(*)(id, SEL))objc_msgSend;
    puts_("err domain "); puts_(u8(m0(err, "domain"), sel_registerName("UTF8String"))); puts_("\n");
    puts_("err desc "); puts_(u8(m0(err, "localizedDescription"), sel_registerName("UTF8String"))); puts_("\n");
  }
  puts_("gt: done\n"); return 0;
}
