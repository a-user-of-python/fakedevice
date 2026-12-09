/* kinfo — a first program for the Krnl11* emulated iPhone (iOS 14.8, 18H17).
 * Freestanding like krnl11-sh: no libc, no dyld, raw syscalls only (svc #0x80 on Darwin arm64).
 * Prints what the KERNEL reports about itself and this process: uname, ids, and the kernel clock.
 * Built, ad-hoc signed and trust-cached exactly the way shell/ builds krnl11-sh, so the kernel
 * accepts it anywhere krnl11-sh is accepted. Linux x86-64 host build of the same source included. */
#include "ksys.h"

static size_t slen(const char *s) { size_t n = 0; while (s[n]) n++; return n; }
static int seq(const char *a, const char *b) { while (*a && *a == *b) a++, b++; return *a == *b; }
void *memcpy(void *d, const void *s, size_t n) { char *o = d; const char *i = s; while (n--) *o++ = *i++; return d; }
void *memset(void *d, int c, size_t n) { char *o = d; while (n--) *o++ = (char)c; return d; }
static void wr(int fd, const char *s) { size_t n = slen(s); while (n) { long r = S3(SYS_write, fd, s, n); if (r <= 0) return; s += r; n -= r; } }
static void out(const char *s) { wr(1, s); }
static char *utoa(unsigned long v, char *b) { char t[24]; int i = 0; do t[i++] = '0' + (int)(v % 10); while (v /= 10); int j = 0; while (i) b[j++] = t[--i]; b[j] = 0; return b; }
static void num(const char *label, unsigned long v) { char b[24]; out(label); out(utoa(v, b)); out("\n"); }
static void field(const char *label, const char *v) { out(label); out(v); out("\n"); }

/* epoch seconds -> "YYYY-MM-DD HH:MM:SS UTC" (civil-from-days algorithm, public domain math) */
static void fmttime(long sec, char *b) {
  long days = sec / 86400, rem = sec % 86400; if (rem < 0) { rem += 86400; days--; }
  long z = days + 719468, era = (z >= 0 ? z : z - 146096) / 146097;
  unsigned doe = (unsigned)(z - era * 146097), yoe = (doe - doe/1460 + doe/36524 - doe/146096) / 365;
  long y = (long)yoe + era * 400; unsigned doy = doe - (365*yoe + yoe/4 - yoe/100), mp = (5*doy + 2)/153;
  unsigned d = doy - (153*mp + 2)/5 + 1, mo = mp < 10 ? mp + 3 : mp - 9; y += mo <= 2;
  unsigned hh = (unsigned)(rem / 3600), mm = (unsigned)(rem % 3600) / 60, ss = (unsigned)(rem % 60);
  char *p = b; char t[12];
  p += slen(utoa((unsigned long)y, p)); *p++ = '-';
  if (mo < 10) *p++ = '0'; p += slen(utoa(mo, p)); *p++ = '-';
  if (d < 10) *p++ = '0'; p += slen(utoa(d, p)); *p++ = ' ';
  if (hh < 10) *p++ = '0'; p += slen(utoa(hh, p)); *p++ = ':';
  if (mm < 10) *p++ = '0'; p += slen(utoa(mm, p)); *p++ = ':';
  if (ss < 10) *p++ = '0'; p += slen(utoa(ss, p));
  *p++ = ' '; *p++ = 'U'; *p++ = 'T'; *p++ = 'C'; *p = 0; (void)t;
}

static void usage(void) { wr(2, "usage: kinfo [-h]\n  prints the kernel's own report: uname, process ids, kernel clock.\n"); }

int kmain(int argc, char **argv, char **envp) {
  (void)envp;
  if (argc >= 1 && argc <= 32)                       /* LC_UNIXTHREAD entry: trust argv only if sane */
    for (int i = 1; i < argc; i++) {
      if (seq(argv[i], "-h") || seq(argv[i], "--help")) { usage(); return 0; }
      usage(); return 2;
    }

  static struct kutsname u;
  long r = S1(SYS_uname, &u);
  out("kinfo 1.0 - Krnl11* device report\n");
  if (r < 0) { wr(2, "kinfo: uname failed\n"); return 1; }
  field("sysname:   ", u.sysname);
  field("nodename:  ", u.nodename);
  field("release:   ", u.release);
  field("version:   ", u.version);
  field("machine:   ", u.machine);
  num("pid:       ", (unsigned long)S0(SYS_getpid));
  { char b[48], t[24]; out("uid/gid:   "); out(utoa((unsigned long)S0(SYS_getuid), b)); out("/"); out(utoa((unsigned long)S0(SYS_getgid), t)); out("\n"); }
  { static struct ktimeval tv; if (S2(SYS_gettimeofday, &tv, 0) == 0) { char b[40]; fmttime(tv.sec, b); field("time:      ", b); num("epoch:     ", (unsigned long)tv.sec); } }
  return 0;
}
int main(int argc, char **argv, char **envp) { return kmain(argc, argv, envp); }
