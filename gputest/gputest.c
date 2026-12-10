/* gputest: smallest real Metal client for the emulator. Creates the system device, a command queue and a command
 * buffer, commits it and waits. Mode "clear" (argv[1]) adds a render pass that clears a 64x64 texture.
 * Freestanding C against the dyld shared cache: libobjc + Metal + libSystem (write/exit) only. */
typedef unsigned long size_t; typedef long ssize_t;
typedef void *id; typedef void *SEL;
extern ssize_t write(int, const void *, size_t);
extern void exit(int) __attribute__((noreturn));
extern id objc_getClass(const char *); extern SEL sel_registerName(const char *);
extern id objc_msgSend(void);
extern id MTLCreateSystemDefaultDevice(void);
#define MSG(T, ...) ((T(*)(__VA_ARGS__))objc_msgSend)
static void puts_(const char *s) { size_t n = 0; while (s[n]) n++; write(1, s, n); }
static void hex(const char *k, unsigned long v) {
  char b[40]; int i = 0; puts_(k); b[i++] = '0'; b[i++] = 'x';
  for (int s = 60; s >= 0; s -= 4) { int d = (v >> s) & 15; if (i > 2 || d || s == 0) b[i++] = "0123456789abcdef"[d]; }
  b[i++] = '\n'; write(1, b, i);
}
static id m0(id o, const char *s) { return MSG(id, id, SEL)(o, sel_registerName(s)); }
int main(int argc, char **argv) {
  puts_("gputest: MTLCreateSystemDefaultDevice\n");
  id dev = MTLCreateSystemDefaultDevice(); hex("device ", (unsigned long)dev);
  if (!dev) { puts_("gputest: no Metal device\n"); exit(2); }
  id name = m0(dev, "name"); const char *cs = name ? MSG(const char *, id, SEL)(name, sel_registerName("UTF8String")) : 0;
  if (cs) { puts_("name "); puts_(cs); puts_("\n"); }
  id q = m0(dev, "newCommandQueue"); hex("queue ", (unsigned long)q); if (!q) exit(3);
  id cb = m0(q, "commandBuffer"); hex("cmdbuf ", (unsigned long)cb); if (!cb) exit(4);
  if (argc > 1 && argv[1][0] == 'c') {
    id td = MSG(id, id, SEL, unsigned long, unsigned long, unsigned long, int)(objc_getClass("MTLTextureDescriptor"),
      sel_registerName("texture2DDescriptorWithPixelFormat:width:height:mipmapped:"), 80 /*BGRA8Unorm*/, 64, 64, 0);
    MSG(void, id, SEL, unsigned long)(td, sel_registerName("setUsage:"), 4 /*RenderTarget*/);
    id tex = MSG(id, id, SEL, id)(dev, sel_registerName("newTextureWithDescriptor:"), td); hex("texture ", (unsigned long)tex);
    id rp = m0(objc_getClass("MTLRenderPassDescriptor"), "renderPassDescriptor");
    id ca = MSG(id, id, SEL, unsigned long)(m0(rp, "colorAttachments"), sel_registerName("objectAtIndexedSubscript:"), 0);
    MSG(void, id, SEL, id)(ca, sel_registerName("setTexture:"), tex);
    MSG(void, id, SEL, unsigned long)(ca, sel_registerName("setLoadAction:"), 2 /*Clear*/);
    MSG(void, id, SEL, unsigned long)(ca, sel_registerName("setStoreAction:"), 1 /*Store*/);
    MSG(void, id, SEL, double, double, double, double)(ca, sel_registerName("setClearColor:"), 0.0, 0.5, 1.0, 1.0);
    id enc = MSG(id, id, SEL, id)(cb, sel_registerName("renderCommandEncoderWithDescriptor:"), rp); hex("encoder ", (unsigned long)enc);
    if (enc) m0(enc, "endEncoding");
  }
  puts_("gputest: commit\n"); m0(cb, "commit");
  puts_("gputest: waitUntilCompleted\n"); m0(cb, "waitUntilCompleted");
  hex("status ", (unsigned long)m0(cb, "status"));
  id err = m0(cb, "error"); hex("error ", (unsigned long)err);
  puts_("gputest: done\n"); exit(0);
}
