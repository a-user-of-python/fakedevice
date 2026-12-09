/* krnl11-sh syscall layer. Darwin arm64 (the target): svc #0x80, x16 = number, carry set on error with x0 = errno.
 * Linux x86-64 (host tests only): the same shell logic over Linux syscalls. Nothing else in the shell is per-OS. */
#pragma once
typedef unsigned long size_t; typedef long ssize_t; typedef long intptr_t;
#define NULL ((void *)0)

#if defined(__APPLE__) || defined(KSH_DARWIN)
enum { SYS_exit = 1, SYS_fork = 2, SYS_read = 3, SYS_write = 4, SYS_open = 5, SYS_close = 6, SYS_wait4 = 7,
       SYS_chdir = 12, SYS_getpid = 20, SYS_kill = 37, SYS_pipe = 42, SYS_ioctl = 54, SYS_execve = 59,
       SYS_dup2 = 90, SYS_fcntl = 92, SYS_sigaction = 46, SYS_getdirentries64 = 344, SYS_access = 33, SYS_stat64 = 338, SYS_setsid = 147 };
#define TTY_SCTTY 0x20007461UL   /* TIOCSCTTY */
enum { O_RDONLY = 0, O_WRONLY = 1, O_CREAT = 0x200, O_TRUNC = 0x400, O_APPEND = 8, O_DIRECTORY = 0x100000 };
enum { F_GETPATH = 50, SIG_INT = 2, SIG_QUIT = 3 };
#define TTY_GET 0x40487413   /* TIOCGETA */
static long sc(long n, long a, long b, long c, long d, long e, long *r1) {
  register long x0 __asm__("x0") = a, x1 __asm__("x1") = b, x2 __asm__("x2") = c, x3 __asm__("x3") = d,
      x4 __asm__("x4") = e, x16 __asm__("x16") = n; long cf;
  __asm__ volatile("svc #0x80\n cset %[cf], cs" : "+r"(x0), "+r"(x1), [cf] "=r"(cf) : "r"(x2), "r"(x3), "r"(x4), "r"(x16) : "memory", "cc");
  if (r1) *r1 = x1;
  return cf ? -x0 : x0;
}
static long sys_fork(void) { long r1 = 0, r = sc(SYS_fork, 0, 0, 0, 0, 0, &r1); if (r < 0) return r; return r1 ? 0 : r; }  /* child: x1 = 1 */
static long sys_pipe(int fd[2]) { long r1 = 0, r = sc(SYS_pipe, 0, 0, 0, 0, 0, &r1); if (r < 0) return r; fd[0] = (int)r; fd[1] = (int)r1; return 0; }
static long sys_getcwd(char *buf, size_t n) {           /* no getcwd syscall on Darwin: F_GETPATH on "." */
  long fd = sc(SYS_open, (long)".", O_RDONLY | O_DIRECTORY, 0, 0, 0, 0); if (fd < 0) return fd;
  char tmp[1024]; long r = sc(SYS_fcntl, fd, F_GETPATH, (long)tmp, 0, 0, 0); sc(SYS_close, fd, 0, 0, 0, 0, 0);
  if (r < 0) return r; size_t i = 0; while (tmp[i] && i + 1 < n) { buf[i] = tmp[i]; i++; } buf[i] = 0; return 0;
}
struct ksigaction { void *handler; void *tramp; unsigned mask; int flags; };   /* __sigaction (user) */
static long sys_signal(int sig, int ignore) { struct ksigaction a = { (void *)(long)(ignore ? 1 : 0), 0, 0, 0 }; return sc(SYS_sigaction, sig, (long)&a, 0, 0, 0, 0); }
static long sys_readdir(int fd, char *buf, size_t n) { long base = 0; return sc(SYS_getdirentries64, fd, (long)buf, (long)n, (long)&base, 0, 0); }
#define DIRENT_NAME(p) ((p) + 21)        /* struct dirent64: ino 8, seekoff 8, reclen 2, namlen 2, type 1, name */
#define DIRENT_RECLEN(p) (*(unsigned short *)((p) + 16))
#else  /* Linux x86-64, host tests */
enum { SYS_read = 0, SYS_write = 1, SYS_open = 2, SYS_close = 3, SYS_stat64 = 4, SYS_access = 21, SYS_pipe = 22,
       SYS_dup2 = 33, SYS_getpid = 39, SYS_fork = 57, SYS_execve = 59, SYS_exit = 60, SYS_wait4 = 61, SYS_kill = 62,
       SYS_fcntl = 72, SYS_chdir = 80, SYS_getcwd_ = 79, SYS_ioctl = 16, SYS_rt_sigaction = 13, SYS_getdents64 = 217, SYS_setsid = 112 };
#define TTY_SCTTY 0x540EUL       /* TIOCSCTTY */
enum { O_RDONLY = 0, O_WRONLY = 1, O_CREAT = 0x40, O_TRUNC = 0x200, O_APPEND = 0x400, O_DIRECTORY = 0x10000 };
enum { SIG_INT = 2, SIG_QUIT = 3 };
#define TTY_GET 0x5401       /* TCGETS */
static long sc(long n, long a, long b, long c, long d, long e, long *r1) {
  register long r10 __asm__("r10") = d, r8 __asm__("r8") = e; long r; (void)r1;
  __asm__ volatile("syscall" : "=a"(r) : "a"(n), "D"(a), "S"(b), "d"(c), "r"(r10), "r"(r8) : "rcx", "r11", "memory");
  return r;
}
static long sys_fork(void) { return sc(SYS_fork, 0, 0, 0, 0, 0, 0); }
static long sys_pipe(int fd[2]) { return sc(SYS_pipe, (long)fd, 0, 0, 0, 0, 0); }
static long sys_getcwd(char *buf, size_t n) { long r = sc(SYS_getcwd_, (long)buf, (long)n, 0, 0, 0, 0); return r < 0 ? r : 0; }
struct ksigaction { void *handler; unsigned long flags; void *restorer; unsigned long mask; };
static long sys_signal(int sig, int ignore) { struct ksigaction a = { (void *)(long)(ignore ? 1 : 0), 0, 0, 0 }; return sc(SYS_rt_sigaction, sig, (long)&a, 0, 8, 0, 0); }
static long sys_readdir(int fd, char *buf, size_t n) { return sc(SYS_getdents64, fd, (long)buf, (long)n, 0, 0, 0); }
#define DIRENT_NAME(p) ((p) + 19)        /* linux_dirent64: ino 8, off 8, reclen 2, type 1, name */
#define DIRENT_RECLEN(p) (*(unsigned short *)((p) + 16))
#endif
#define S1(n, a) sc(n, (long)(a), 0, 0, 0, 0, 0)
#define S2(n, a, b) sc(n, (long)(a), (long)(b), 0, 0, 0, 0)
#define S3(n, a, b, c) sc(n, (long)(a), (long)(b), (long)(c), 0, 0, 0)
#define S4(n, a, b, c, d) sc(n, (long)(a), (long)(b), (long)(c), (long)(d), 0, 0)
