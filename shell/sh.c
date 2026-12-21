/* krnl11-sh — the Krnl11* root shell. Freestanding: no libc, no dyld, raw syscalls only (sys.h).
 * Runs real binaries via PATH (fork + execve), pipelines, redirection (< > >> 2> 2>&1), ; && ||, quoting,
 * $VAR / $? expansion. Built-ins only where a shell must own the state (cd, exit, export, unset) plus a few
 * fallbacks (echo, cat, ls) that run ONLY when no real binary of that name is on PATH; `type` says which ran. */
#include "sys.h"

/* ---------------- tiny runtime ---------------- */
static size_t slen(const char *s) { size_t n = 0; while (s[n]) n++; return n; }
static int seq(const char *a, const char *b) { while (*a && *a == *b) a++, b++; return *a == *b; }
static int spre(const char *s, const char *p) { while (*p) if (*s++ != *p++) return 0; return 1; }
static void *mcpy(void *d, const void *s, size_t n) { char *o = d; const char *i = s; while (n--) *o++ = *i++; return d; }
void *memcpy(void *d, const void *s, size_t n) { return mcpy(d, s, n); }
void *memset(void *d, int c, size_t n) { char *o = d; while (n--) *o++ = (char)c; return d; }
static void wr(int fd, const char *s) { size_t n = slen(s); while (n) { long r = S3(SYS_write, fd, s, n); if (r <= 0) return; s += r; n -= r; } }
static void out(const char *s) { wr(1, s); }
static void err(const char *s) { wr(2, s); }
static char *utoa(unsigned long v, char *b) { char t[24]; int i = 0; do t[i++] = '0' + v % 10; while (v /= 10); int j = 0; while (i) b[j++] = t[--i]; b[j] = 0; return b; }
static void errn(const char *pre, long e) { char b[24]; err("krnl11-sh: "); err(pre); err(": error "); err(utoa(-e, b)); err("\n"); }

static char heap[1 << 20]; static size_t hp;          /* per-line arena, reset after each command line */
static char *alloc(size_t n) { n = (n + 7) & ~7UL; if (hp + n > sizeof heap) return NULL; char *p = heap + hp; hp += n; return p; }
static char *sdup(const char *s, size_t n) { char *p = alloc(n + 1); if (!p) return NULL; mcpy(p, s, n); p[n] = 0; return p; }

/* ---------------- environment ---------------- */
#define NENV 256
#define ENVSZ 1024
static char envbuf[NENV][ENVSZ]; static char *envp_[NENV + 1]; static int nenv;
static const char *getenv_(const char *k) { size_t kl = slen(k); for (int i = 0; i < nenv; i++) if (spre(envbuf[i], k) && envbuf[i][kl] == '=') return envbuf[i] + kl + 1; return NULL; }
static void setenv_(const char *k, const char *v) {
  size_t kl = slen(k), vl = slen(v); if (kl + vl + 2 > ENVSZ) return; int i = 0;
  for (; i < nenv; i++) if (spre(envbuf[i], k) && envbuf[i][kl] == '=') break;
  if (i == nenv) { if (nenv == NENV) return; nenv++; }
  mcpy(envbuf[i], k, kl); envbuf[i][kl] = '='; mcpy(envbuf[i] + kl + 1, v, vl + 1);
}
static void unsetenv_(const char *k) { size_t kl = slen(k); for (int i = 0; i < nenv; i++) if (spre(envbuf[i], k) && envbuf[i][kl] == '=') { mcpy(envbuf[i], envbuf[nenv - 1], ENVSZ); nenv--; return; } }
static char **envv(void) { for (int i = 0; i < nenv; i++) envp_[i] = envbuf[i]; envp_[nenv] = NULL; return envp_; }

/* ---------------- lexer ---------------- */
enum { T_WORD, T_PIPE, T_AND, T_OR, T_SEMI, T_LT, T_GT, T_GTGT, T_2GT, T_2GTAMP1, T_GTAMP2, T_END };
struct tok { int t; char *s; };
static int laststatus;
/* Lexes one list element (up to and including ; && ||) so $? and $VAR see the previous element's effects. */
static int lex(const char *ln, struct tok *tv, int max, const char **rest) {
  int n = 0; const char *p = ln;
  while (n < max - 1) {
    while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++;
    if (!*p || *p == '#') break;
    if (p[0] == '|' && p[1] == '|') { tv[n++].t = T_OR; p += 2; break; }
    if (p[0] == '&' && p[1] == '&') { tv[n++].t = T_AND; p += 2; break; }
    if (*p == '|') { tv[n++].t = T_PIPE; p++; continue; }
    if (*p == ';') { tv[n++].t = T_SEMI; p++; break; }
    if (p[0] == '1' && p[1] == '>' && p[2] == '&' && p[3] == '2') { tv[n++].t = T_GTAMP2; p += 4; continue; }
    if (p[0] == '>' && p[1] == '&' && p[2] == '2') { tv[n++].t = T_GTAMP2; p += 3; continue; }
    if (p[0] == '2' && p[1] == '>' && p[2] == '&' && p[3] == '1') { tv[n++].t = T_2GTAMP1; p += 4; continue; }
    if (p[0] == '2' && p[1] == '>') { tv[n++].t = T_2GT; p += 2; continue; }
    if (p[0] == '>' && p[1] == '>') { tv[n++].t = T_GTGT; p += 2; continue; }
    if (*p == '>') { tv[n++].t = T_GT; p++; continue; }
    if (*p == '<') { tv[n++].t = T_LT; p++; continue; }
    char buf[4096]; size_t b = 0;                        /* a word: quotes, escapes, $ expansion */
    while (*p && !(*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r' || *p == '|' || *p == ';' || *p == '<' || *p == '>' || (p[0] == '&' && p[1] == '&'))) {
      if (*p == '\\' && p[1]) { if (b < sizeof buf - 1) buf[b++] = p[1]; p += 2; continue; }
      if (*p == '\'') { p++; while (*p && *p != '\'') { if (b < sizeof buf - 1) buf[b++] = *p; p++; } if (*p) p++; continue; }
      int dq = 0; if (*p == '"') { dq = 1; p++; }
      do {
        if (dq && *p == '"') { p++; break; }
        if (dq && *p == '\\' && (p[1] == '"' || p[1] == '\\' || p[1] == '$')) { if (b < sizeof buf - 1) buf[b++] = p[1]; p += 2; continue; }
        if (*p == '$' && p[1] == '?') { char t[24]; utoa((unsigned)laststatus, t); for (char *q = t; *q && b < sizeof buf - 1; q++) buf[b++] = *q; p += 2; continue; }
        if (*p == '$' && (p[1] == '_' || (p[1] >= 'A' && p[1] <= 'Z') || (p[1] >= 'a' && p[1] <= 'z'))) {
          char k[128]; size_t kl = 0; p++;
          while ((*p == '_' || (*p >= 'A' && *p <= 'Z') || (*p >= 'a' && *p <= 'z') || (*p >= '0' && *p <= '9')) && kl < 127) k[kl++] = *p++;
          k[kl] = 0; const char *v = getenv_(k); if (v) while (*v && b < sizeof buf - 1) buf[b++] = *v++; continue;
        }
        if (!dq) { if (b < sizeof buf - 1) buf[b++] = *p; p++; break; }
        if (*p) { if (b < sizeof buf - 1) buf[b++] = *p; p++; }
      } while (dq && *p);
    }
    tv[n].t = T_WORD; tv[n].s = sdup(buf, b); if (!tv[n].s) break; n++;
  }
  tv[n].t = T_END; *rest = p; return n;
}

/* ---------------- command lookup ---------------- */
static int isexec(const char *path) { return S2(SYS_access, path, 1) == 0; }   /* X_OK */
static char *lookup(const char *cmd) {                    /* PATH search; NULL when no binary exists */
  for (const char *c = cmd; *c; c++) if (*c == '/') return isexec(cmd) ? (char *)cmd : NULL;
  const char *path = getenv_("PATH"); if (!path) path = "/usr/bin:/bin:/usr/sbin:/sbin";
  while (*path) {
    const char *e = path; while (*e && *e != ':') e++;
    size_t dl = e - path, cl = slen(cmd); char *full = alloc(dl + cl + 2);
    if (full) { mcpy(full, path, dl); full[dl] = '/'; mcpy(full + dl + 1, cmd, cl + 1); if (dl && isexec(full)) return full; }
    path = *e ? e + 1 : e;
  }
  return NULL;
}

/* ---------------- built-ins ---------------- */
static const char *const shell_builtins[] = { "cd", "exit", "export", "unset", "type", "pwd", "help",
#ifdef KSH_DARWIN
  "fbtest", "gputest", "kps",   /* in-process: dlopen in a fork()ed child asserted in dyld (r106) */
#endif
  0 };
#ifdef KSH_DARWIN
#include "gpu.h"
#include "fb.h"
static const char *const fallback_builtins[] = { "echo", "cat", "ls", 0 };
#else
static const char *const fallback_builtins[] = { "echo", "cat", "ls", 0 };
#endif   /* only when no binary on PATH */
static int in(const char *const *l, const char *s) { for (; *l; l++) if (seq(*l, s)) return 1; return 0; }
static int b_echo(char **av) { int nl = 1, i = 1; if (av[1] && seq(av[1], "-n")) { nl = 0; i = 2; } for (; av[i]; i++) { out(av[i]); if (av[i + 1]) out(" "); } if (nl) out("\n"); return 0; }
static int b_cat(char **av) {
  int rc = 0; char b[4096];
  for (int i = 1; av[i] || i == 1; i++) {
    long fd = av[i] ? S3(SYS_open, av[i], O_RDONLY, 0) : 0;
    if (fd < 0) { errn(av[i], fd); rc = 1; if (!av[i]) break; continue; }
    long r; while ((r = S3(SYS_read, fd, b, sizeof b)) > 0) S3(SYS_write, 1, b, r);
    if (av[i]) S1(SYS_close, fd); if (!av[i]) break;
  }
  return rc;
}
static int b_ls(char **av) {
  const char *d = av[1] ? av[1] : "."; long fd = S3(SYS_open, d, O_RDONLY | O_DIRECTORY, 0);
  if (fd < 0) { errn(d, fd); return 1; }
  static char b[8192]; long n;
  while ((n = sys_readdir((int)fd, b, sizeof b)) > 0)
    for (long o = 0; o < n; o += DIRENT_RECLEN(b + o)) { const char *nm = DIRENT_NAME(b + o); if (nm[0] != '.') { out(nm); out("\n"); } if (!DIRENT_RECLEN(b + o)) break; }
  S1(SYS_close, fd); return n < 0 ? 1 : 0;
}
#ifdef KSH_DARWIN
/* kps: process list without /bin/ps (which hangs reading other processes' arguments here): sysctl {CTL_KERN, KERN_PROC, KERN_PROC_ALL} -> struct kinfo_proc (648 bytes on arm64): p_stat at +36, p_pid at +40,
   p_comm[17] at +243; eproc e_ppid at +560. */
static int b_ps(char **av) {
  (void)av; static char b[648 * 600]; int mib[4] = { 1, 14, 0, 0 }; size_t n = sizeof b;
  long r = sc(202, (long)mib, 3, (long)b, (long)&n, 0, 0); if (r < 0) { errn("ps", r); return 1; }
  static const char st[] = "?ISRTZ"; out("  PID  PPID S COMMAND\n");
  for (size_t o = 0; o + 648 <= n; o += 648) {
    char ln[64]; int k = 0; int pid = *(int *)(b + o + 40), pp = *(int *)(b + o + 560); unsigned char s = (unsigned char)b[o + 36];
    char num[12]; for (int w = 0; w < 2; w++) { int v = w ? pp : pid, j = 0; do { num[j++] = (char)('0' + v % 10); v /= 10; } while (v && j < 11);
      for (int pad = j; pad < 5; pad++) ln[k++] = ' '; while (j) ln[k++] = num[--j]; ln[k++] = ' '; }
    ln[k++] = s < 6 ? st[s] : '?'; ln[k++] = ' '; ln[k] = 0; out(ln);
    char cm[18]; for (int j = 0; j < 17; j++) cm[j] = b[o + 243 + j]; cm[17] = 0; out(cm); out("\n");
  }
  return 0;
}
#endif
static int run_builtin(char **av, int *handled) {
  *handled = 1; const char *c = av[0];
  if (seq(c, "cd")) { const char *d = av[1] ? av[1] : getenv_("HOME"); if (!d) d = "/"; long r = S1(SYS_chdir, d); if (r < 0) { errn(d, r); return 1; } char cw[1024]; if (!sys_getcwd(cw, sizeof cw)) setenv_("PWD", cw); return 0; }
  if (seq(c, "pwd")) { char cw[1024]; long r = sys_getcwd(cw, sizeof cw); if (r < 0) { errn("pwd", r); return 1; } out(cw); out("\n"); return 0; }
  if (seq(c, "exit")) { long v = 0; if (av[1]) for (const char *q = av[1]; *q >= '0' && *q <= '9'; q++) v = v * 10 + (*q - '0'); else v = laststatus; S1(SYS_exit, v & 0xff); }
  if (seq(c, "export")) { for (int i = 1; av[i]; i++) { char *eq = av[i]; while (*eq && *eq != '=') eq++; if (*eq) { *eq = 0; setenv_(av[i], eq + 1); } } if (!av[1]) for (int i = 0; i < nenv; i++) { out(envbuf[i]); out("\n"); } return 0; }
  if (seq(c, "unset")) { for (int i = 1; av[i]; i++) unsetenv_(av[i]); return 0; }
  if (seq(c, "type")) { int rc = 0; for (int i = 1; av[i]; i++) { out(av[i]);
      if (in(shell_builtins, av[i])) out(" is a shell builtin\n");
      else { char *p = lookup(av[i]); if (p) { out(" is "); out(p); out(" (external binary)\n"); } else if (in(fallback_builtins, av[i])) out(" is a krnl11-sh fallback builtin (no binary on PATH)\n"); else { out(": not found\n"); rc = 1; } } }
    return rc; }
#ifdef KSH_DARWIN
  if (seq(c, "fbtest")) { int n = 0; while (av[n]) n++; return fb_main(n, av); }
  if (seq(c, "gputest")) { int n = 0; while (av[n]) n++; return gpu_main(n, av); }
  if (seq(c, "kps")) return b_ps(av);
#endif
  if (seq(c, "help")) { out("krnl11-sh: real binaries via PATH; | < > >> 2> 2>&1 ; && || '' \"\" $VAR $?\nshell builtins: cd pwd exit export unset type help kps\nfallbacks (only if no binary on PATH): echo cat ls ps\n"); return 0; }
  *handled = 0; return 0;
}
static int run_fallback(char **av) {
  if (seq(av[0], "echo")) return b_echo(av); if (seq(av[0], "cat")) return b_cat(av);
  return b_ls(av); }

/* ---------------- execution ---------------- */
struct cmd { char *av[128]; int ac; char *in, *outf, *errf; int app, err2out, out2err; };
static int redirect(struct cmd *c) {                       /* in the child (or around a builtin) */
  if (c->in) { long fd = S3(SYS_open, c->in, O_RDONLY, 0); if (fd < 0) { errn(c->in, fd); return -1; } S2(SYS_dup2, fd, 0); S1(SYS_close, fd); }
  if (c->outf) { long fd = S3(SYS_open, c->outf, O_WRONLY | O_CREAT | (c->app ? O_APPEND : O_TRUNC), 0644); if (fd < 0) { errn(c->outf, fd); return -1; } S2(SYS_dup2, fd, 1); S1(SYS_close, fd); }
  if (c->errf) { long fd = S3(SYS_open, c->errf, O_WRONLY | O_CREAT | O_TRUNC, 0644); if (fd < 0) { errn(c->errf, fd); return -1; } S2(SYS_dup2, fd, 2); S1(SYS_close, fd); }
  if (c->err2out) S2(SYS_dup2, 1, 2);
  if (c->out2err) S2(SYS_dup2, 2, 1);
  return 0;
}
static int wstatus(int st) { return (st & 0x7f) ? 128 + (st & 0x7f) : (st >> 8) & 0xff; }
static int run_pipeline(struct cmd *cv, int nc) {
  if (nc == 1 && cv[0].ac && in(shell_builtins, cv[0].av[0])) {   /* shell-state builtins run in the shell itself */
    long s0 = S3(SYS_fcntl, 0, 0, 10), s1 = S3(SYS_fcntl, 1, 0, 10), s2 = S3(SYS_fcntl, 2, 0, 10);  /* F_DUPFD (0): save fds >= 10 */
    int h, rc = redirect(&cv[0]) < 0 ? 1 : run_builtin(cv[0].av, &h);
    S2(SYS_dup2, s0, 0); S2(SYS_dup2, s1, 1); S2(SYS_dup2, s2, 2); S1(SYS_close, s0); S1(SYS_close, s1); S1(SYS_close, s2);
    return rc;
  }
  long pids[32]; int prev = -1, n = 0;
  for (int i = 0; i < nc && i < 32; i++) {
    int pf[2] = { -1, -1 };
    if (i + 1 < nc && sys_pipe(pf) < 0) { err("krnl11-sh: pipe failed\n"); return 1; }
    char *path = cv[i].ac ? lookup(cv[i].av[0]) : NULL;
    long pid = sys_fork();
    if (pid < 0) { errn("fork", pid); return 1; }
    if (pid == 0) {
      sys_signal(SIG_INT, 0); sys_signal(SIG_QUIT, 0);
      if (prev >= 0) { S2(SYS_dup2, prev, 0); S1(SYS_close, prev); }
      if (pf[1] >= 0) { S2(SYS_dup2, pf[1], 1); S1(SYS_close, pf[1]); S1(SYS_close, pf[0]); }
      if (redirect(&cv[i]) < 0) S1(SYS_exit, 1);
      if (!cv[i].ac) S1(SYS_exit, 0);
      if (path) { long r = S3(SYS_execve, path, cv[i].av, envv()); errn(path, r); S1(SYS_exit, 126); }
      if (in(fallback_builtins, cv[i].av[0])) S1(SYS_exit, run_fallback(cv[i].av));
      err("krnl11-sh: "); err(cv[i].av[0]); err(": command not found\n"); S1(SYS_exit, 127);
    }
    pids[n++] = pid;
    if (prev >= 0) S1(SYS_close, prev);
    if (pf[1] >= 0) { S1(SYS_close, pf[1]); prev = pf[0]; }
  }
  int rc = 0;
  for (int i = 0; i < n; i++) { int st = 0; long r; do r = S4(SYS_wait4, pids[i], &st, 0, 0); while (r == -4); if (i == n - 1) rc = r < 0 ? 1 : wstatus(st); }
  return rc;
}
static int parse_pipeline(struct tok *tv, int *ip, struct cmd *cv, int *nc) {
  int i = *ip, n = 0; memset(&cv[0], 0, sizeof cv[0]);
  for (;; i++) {
    struct cmd *c = &cv[n]; int t = tv[i].t;
    if (t == T_WORD) { if (c->ac < 127) c->av[c->ac++] = tv[i].s; continue; }
    if (t == T_LT || t == T_GT || t == T_GTGT || t == T_2GT) {
      if (tv[i + 1].t != T_WORD) { err("krnl11-sh: syntax error: redirection without a file\n"); return -1; }
      char *f = tv[++i].s; if (t == T_LT) c->in = f; else if (t == T_2GT) c->errf = f; else { c->outf = f; c->app = t == T_GTGT; } continue;
    }
    if (t == T_2GTAMP1) { c->err2out = 1; continue; }
    if (t == T_GTAMP2) { c->out2err = 1; continue; }
    if (t == T_PIPE) { if (!c->ac) { err("krnl11-sh: syntax error near |\n"); return -1; } if (++n == 32) return -1; memset(&cv[n], 0, sizeof cv[n]); continue; }
    break;
  }
  cv[n].av[cv[n].ac] = NULL; for (int k = 0; k < n; k++) cv[k].av[cv[k].ac] = NULL;
  *nc = n + 1; *ip = i; return 0;
}
static int isassign(const char *w) {                       /* NAME=value */
  if (!(*w == '_' || (*w >= 'A' && *w <= 'Z') || (*w >= 'a' && *w <= 'z'))) return 0;
  for (; *w && *w != '='; w++) if (!(*w == '_' || (*w >= 'A' && *w <= 'Z') || (*w >= 'a' && *w <= 'z') || (*w >= '0' && *w <= '9'))) return 0;
  return *w == '=';
}
static int assign(const char *w) { char k[128]; size_t i = 0; while (w[i] != '=' && i < 127) { k[i] = w[i]; i++; } k[i] = 0; setenv_(k, w + i + 1); return 0; }
static struct cmd cmds[32];
static void run_line(const char *ln) {
  static struct tok tv[1024]; hp = 0;
  int skip = 0; const char *p = ln;
  while (*p) {
    if (!lex(p, tv, 1024, &p)) { if (!*p) break; continue; }
    int i = 0, nc = 0;
    if (tv[0].t == T_PIPE || tv[0].t == T_AND || tv[0].t == T_OR) { err("krnl11-sh: syntax error\n"); laststatus = 2; return; }
    if (parse_pipeline(tv, &i, cmds, &nc) < 0) { laststatus = 2; return; }
    if (!skip && cmds[0].ac) {
      if (nc == 1 && cmds[0].ac == 1 && isassign(cmds[0].av[0])) laststatus = assign(cmds[0].av[0]);
      else laststatus = run_pipeline(cmds, nc);
    }
    int op = tv[i].t; if (op == T_END) break;
    skip = (op == T_AND && laststatus != 0) || (op == T_OR && laststatus == 0);
  }
}

/* ---------------- main loop ---------------- */
static int readline(char *b, size_t n) {                   /* canonical tty: the kernel's line discipline edits */
  size_t k = 0;
  while (k + 1 < n) { long r = S3(SYS_read, 0, b + k, 1); if (r == -4) continue; if (r <= 0) { if (!k) return -1; break; } if (b[k++] == '\n') break; }
  b[k] = 0; return (int)k;
}
int kmain(int argc, char **argv, char **envp) {
  for (char **e = envp; e && *e && nenv < NENV; e++) { size_t l = slen(*e); if (l < ENVSZ) { mcpy(envbuf[nenv], *e, l + 1); nenv++; } }
  if (!getenv_("PATH")) setenv_("PATH", "/usr/bin:/bin:/usr/sbin:/sbin:/usr/libexec:/private/var/krnl11/bin");
  if (!getenv_("HOME")) setenv_("HOME", "/var/root");
  if (!getenv_("TERM")) setenv_("TERM", "vt100");
  sys_signal(SIG_INT, 1); sys_signal(SIG_QUIT, 1);
  static char line[8192];
  if (argc > 2 && seq(argv[1], "-c")) { run_line(argv[2]); return laststatus; }
  int interactive = S3(SYS_ioctl, 0, TTY_GET, line) == 0;      /* succeeds only on a terminal */
  if (interactive) {
    /* A login shell on the console: own a session and make the console its controlling terminal, so tools that
       look at "my terminal" (ps without -A, tty) see it as on a device's console login. */
    S1(SYS_setsid, 0); S3(SYS_ioctl, 0, TTY_SCTTY, 0);
    out("\nkrnl11-sh: root shell on the console (type help)\n");
  }
  for (;;) {
    if (interactive) { if (laststatus) { char b[24]; out("["); out(utoa((unsigned)laststatus, b)); out("] "); } out("krnl11# "); }
    if (readline(line, sizeof line) < 0) break;
    run_line(line);
  }
  return laststatus;
}

#ifdef KSH_DARWIN
/* Darwin: an ordinary dyld-launched executable (LC_MAIN). It links libSystem only so dyld accepts it;
   every service is a raw syscall, so nothing is imported. */
int main(int argc, char **argv, char **envp) { return kmain(argc, argv, envp); }
#endif
