/* ksys.h — kinfo's syscall layer, following shell/sys.h conventions exactly.
 * Darwin arm64 (the target): svc #0x80, x16 = number, carry set on error with x0 = errno.
 * Linux x86-64 (host tests only): the same program logic over Linux syscalls. */
#pragma once
typedef unsigned long size_t; typedef long ssize_t; typedef long intptr_t;
#define NULL ((void *)0)

#if defined(__APPLE__) || defined(KSH_DARWIN)
enum { SYS_exit = 1, SYS_read = 3, SYS_write = 4, SYS_getpid = 20, SYS_getuid = 24, SYS_getgid = 47,
       SYS_gettimeofday = 116, SYS_uname = 164 };
static long sc(long n, long a, long b, long c, long d, long e, long *r1) {
  register long x0 __asm__("x0") = a, x1 __asm__("x1") = b, x2 __asm__("x2") = c, x3 __asm__("x3") = d,
      x4 __asm__("x4") = e, x16 __asm__("x16") = n; long cf;
  __asm__ volatile("svc #0x80\n cset %[cf], cs" : "+r"(x0), "+r"(x1), [cf] "=r"(cf) : "r"(x2), "r"(x3), "r"(x4), "r"(x16) : "memory", "cc");
  if (r1) *r1 = x1;
  return cf ? -x0 : x0;
}
struct kutsname { char sysname[256]; char nodename[256]; char release[256]; char version[256]; char machine[256]; };
struct ktimeval { long sec; int usec; };
#else  /* Linux x86-64, host tests */
enum { SYS_read = 0, SYS_write = 1, SYS_getpid = 39, SYS_exit = 60, SYS_uname = 63, SYS_gettimeofday = 96,
       SYS_getuid = 102, SYS_getgid = 104 };
static long sc(long n, long a, long b, long c, long d, long e, long *r1) {
  register long r10 __asm__("r10") = d, r8 __asm__("r8") = e; long r; (void)r1;
  __asm__ volatile("syscall" : "=a"(r) : "a"(n), "D"(a), "S"(b), "d"(c), "r"(r10), "r"(r8) : "rcx", "r11", "memory");
  return r;
}
struct kutsname { char sysname[65]; char nodename[65]; char release[65]; char version[65]; char machine[65]; char domainname[65]; };
struct ktimeval { long sec; long usec; };
#endif
#define S0(n) sc(n, 0, 0, 0, 0, 0, 0)
#define S1(n, a) sc(n, (long)(a), 0, 0, 0, 0, 0)
#define S2(n, a, b) sc(n, (long)(a), (long)(b), 0, 0, 0, 0)
#define S3(n, a, b, c) sc(n, (long)(a), (long)(b), (long)(c), 0, 0, 0)
