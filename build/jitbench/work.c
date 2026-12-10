typedef unsigned long u64; typedef unsigned int u32; typedef unsigned char u8; typedef int i32;
static u32 rng = 12345;
static inline u32 rnd(void) { rng = rng * 1664525u + 1013904223u; return rng; }

#ifdef W_FIB
static u32 fib(u32 n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
u64 run(void) { return fib(30); }
#endif

#ifdef W_CRC
static u8 buf[65536]; static u32 tab[256];
u64 run(void) {
  for (u32 i = 0; i < 256; i++) { u32 c = i; for (int k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320u ^ (c >> 1) : c >> 1; tab[i] = c; }
  for (u32 i = 0; i < sizeof buf; i++) buf[i] = rnd() >> 24;
  u32 crc = ~0u;
  for (int r = 0; r < 40; r++) for (u32 i = 0; i < sizeof buf; i++) crc = tab[(crc ^ buf[i]) & 0xff] ^ (crc >> 8);
  return crc;
}
#endif

#ifdef W_SORT
static i32 a[1500];
u64 run(void) {
  u64 s = 0;
  for (int r = 0; r < 6; r++) {
    for (int i = 0; i < 1500; i++) a[i] = rnd() >> 8;
    for (int i = 1; i < 1500; i++) { i32 v = a[i]; int j = i - 1; while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; } a[j + 1] = v; }
    s += a[0] + a[750] * 3 + a[1499];
  }
  return s;
}
#endif

#ifdef W_MATMUL
#define N 48
static i32 A[N][N], B[N][N], C[N][N];
u64 run(void) {
  for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) { A[i][j] = rnd() & 255; B[i][j] = rnd() & 255; }
  u64 s = 0;
  for (int r = 0; r < 12; r++) {
    for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) { i32 t = 0; for (int k = 0; k < N; k++) t += A[i][k] * B[k][j]; C[i][j] = t; }
    s += C[r][r] + C[N-1][0];
  }
  return s;
}
#endif

#ifdef W_MEM
static u64 src[8192], dst[8192];
u64 run(void) {
  for (int i = 0; i < 8192; i++) src[i] = ((u64)rnd() << 32) | rnd();
  for (int r = 0; r < 200; r++) { for (int i = 0; i < 8192; i++) dst[i] = src[i] + r; }
  u64 s = 0; for (int i = 0; i < 8192; i += 7) s += dst[i];
  return s;
}
#endif

#ifdef W_VM
// bytecode interpreter: switch dispatch (indirect branches via jump table)
static const u8 prog[] = { 0,5, 1, 2, 3, 4, 1, 5, 6, 0,3, 2, 7, 4, 8 };
u64 run(void) {
  u64 acc = 1, cnt = 0; u32 stk[16]; int sp = 0;
  for (u32 it = 0; it < 400000; it++) {
    int pc = 0;
    while (1) {
      switch (prog[pc++]) {
        case 0: stk[sp++ & 15] = prog[pc++]; break;
        case 1: acc += stk[--sp & 15]; break;
        case 2: acc ^= acc << 7; break;
        case 3: acc *= 3; break;
        case 4: acc += it; break;
        case 5: acc = (acc >> 3) | (acc << 61); break;
        case 6: acc -= 17; break;
        case 7: cnt++; break;
        default: goto done;
      }
    }
    done: ;
  }
  return acc + cnt;
}
#endif

#ifdef W_MIX
u64 run(void) {
  u32 a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476, e = 0xc3d2e1f0;
  for (u32 i = 0; i < 3000000; i++) {
    u32 f = (b & c) | (~b & d);
    u32 t = ((a << 5) | (a >> 27)) + f + e + 0x5a827999 + i;
    e = d; d = c; c = (b << 30) | (b >> 2); b = a; a = t;
  }
  return ((u64)a << 32) ^ b ^ c ^ d ^ e;
}
#endif
