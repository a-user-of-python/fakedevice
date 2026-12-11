/* fbtest builtin (Darwin only): one frame through the real IOMobileFramebuffer swap path, no GPU: a CPU-filled IOSurface handed to
 * IOMobileFramebufferSwapSetLayer. Used to find the display's swap/scanout registers (display thread). */
typedef struct { double x, y, w, h; } FBRect;
static int fb_main(int argc, char **argv) {
  void *(*volatile dlopen_)(const char *, int) = &dlopen; void *(*volatile dlsym_)(void *, const char *) = &dlsym;
  void *cf = dlopen_("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", 1);
  void *is = dlopen_("/System/Library/PrivateFrameworks/IOSurface.framework/IOSurface", 1);
  if (!is) is = dlopen_("/System/Library/Frameworks/IOSurface.framework/IOSurface", 1);
  void *fw = dlopen_("/System/Library/PrivateFrameworks/IOMobileFramebuffer.framework/IOMobileFramebuffer", 1);
  hex("fb: cf ", (unsigned long)cf); hex("fb: iosurface ", (unsigned long)is); hex("fb: iomfb ", (unsigned long)fw);
  if (!cf || !is || !fw) gexit(1);
  void *(*mk)(void *, long, const void *, const void *) = dlsym_(cf, "CFDictionaryCreateMutable");
  void (*setv)(void *, const void *, const void *) = dlsym_(cf, "CFDictionarySetValue");
  void *(*str)(void *, const char *, unsigned) = dlsym_(cf, "CFStringCreateWithCString");
  void *(*num)(void *, long, const void *) = dlsym_(cf, "CFNumberCreate");
  const void *kcb = dlsym_(cf, "kCFTypeDictionaryKeyCallBacks"), *vcb = dlsym_(cf, "kCFTypeDictionaryValueCallBacks");
  void *d = mk(0, 0, kcb, vcb);
  static const char *const keys[] = { "IOSurfaceWidth", "IOSurfaceHeight", "IOSurfaceBytesPerElement", "IOSurfacePixelFormat", "IOSurfaceBytesPerRow", "IOSurfaceAllocSize" };
  int w = 828, h = 1792, vals[6] = { 828, 1792, 4, 0x42475241, 832 * 4, 832 * 4 * 1792 };
  for (int i = 0; i < 6; i++) { int v = vals[i]; setv(d, str(0, keys[i], 0x08000100), num(0, 3, &v)); }
  void *(*create)(void *) = dlsym_(is, "IOSurfaceCreate"); void *surf = create(d); hex("fb: surface ", (unsigned long)surf); if (!surf) gexit(2);
  int (*lock)(void *, unsigned, void *) = dlsym_(is, "IOSurfaceLock"); int (*unlock)(void *, unsigned, void *) = dlsym_(is, "IOSurfaceUnlock");
  unsigned *(*base)(void *) = dlsym_(is, "IOSurfaceGetBaseAddress");
  hex("fb: lock ", lock(surf, 0, 0)); unsigned *p = base(surf); hex("fb: base ", (unsigned long)p);
  if (p) for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) p[y * 832 + x] = (x < w / 2) ? (y < h / 2 ? 0xffff0000u : 0xff00ff00u) : (y < h / 2 ? 0xff0000ffu : 0xffffffffu);
  unlock(surf, 0, 0);
  int (*getmain)(void **) = dlsym_(fw, "IOMobileFramebufferGetMainDisplay");
  int (*begin)(void *, unsigned *) = dlsym_(fw, "IOMobileFramebufferSwapBegin");
  int (*setl)(void *, unsigned, void *, FBRect, FBRect, unsigned) = dlsym_(fw, "IOMobileFramebufferSwapSetLayer");
  int (*endf)(void *) = dlsym_(fw, "IOMobileFramebufferSwapEnd");
  void *fb = 0; hex("fb: getmain ", getmain(&fb)); hex("fb: ref ", (unsigned long)fb); if (!fb) gexit(3);
  { int (*pwr)(void *, int) = dlsym_(fw, "IOMobileFramebufferRequestPowerChange"); if (pwr) hex("fb: power ", pwr(fb, 1)); }
  unsigned sid = 0; hex("fb: begin ", begin(fb, &sid)); hex("fb: swapid ", sid);
  FBRect r = { 0, 0, 828, 1792 }; hex("fb: setlayer ", setl(fb, 0, surf, r, r, 0));
  hex("fb: end ", endf(fb)); puts_("fb: done\n"); return 0;
}
