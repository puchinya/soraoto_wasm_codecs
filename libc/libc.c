#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdio.h>

// Blocks have sizes of powers of two. A free one waits in the list of its size.
extern unsigned char __heap_base;
struct block { size_t kind; struct block *next; };
static struct block *waiting[32];
static size_t top;
void *malloc(size_t n) {
  size_t kind = 5;
  while (kind < 31 && ((size_t)1 << kind) < n + 16) kind++;
  if (((size_t)1 << kind) < n + 16) return 0;
  struct block *b = waiting[kind];
  if (b) { waiting[kind] = b->next; return (char *)b + 16; }
  if (!top) top = ((size_t)&__heap_base + 15) & ~(size_t)15;
  size_t end = top + ((size_t)1 << kind), have = __builtin_wasm_memory_size(0) << 16;
  if (end < top || (end > have && __builtin_wasm_memory_grow(0, (end - have + 65535) >> 16) == (size_t)-1)) return 0;
  b = (struct block *)top; top = end; b->kind = kind;
  return (char *)b + 16;
}
void free(void *p) { if (p) { struct block *b = (struct block *)((char *)p - 16); b->next = waiting[b->kind]; waiting[b->kind] = b; } }
void *calloc(size_t n, size_t size) { if (size && n > (size_t)-1 / size) return 0; void *p = malloc(n * size); return p ? memset(p, 0, n * size) : 0; }
void *realloc(void *p, size_t n) {
  if (!p) return malloc(n);
  size_t has = ((size_t)1 << ((struct block *)((char *)p - 16))->kind) - 16;
  if (n <= has) return p;
  void *q = malloc(n);
  if (q) { memcpy(q, p, has); free(p); }
  return q;
}
void abort(void) { __builtin_trap(); }

// The compiler makes an instruction of these three.
void *memcpy(void *to, const void *from, size_t n) { return __builtin_memcpy(to, from, n); }
void *memmove(void *to, const void *from, size_t n) { return __builtin_memmove(to, from, n); }
void *memset(void *to, int c, size_t n) { return __builtin_memset(to, c, n); }
int memcmp(const void *a, const void *b, size_t n) { const unsigned char *x = a, *y = b; for (; n; n--, x++, y++) if (*x != *y) return *x - *y; return 0; }
int strcmp(const char *a, const char *b) { while (*a && *a == *b) a++, b++; return (unsigned char)*a - (unsigned char)*b; }
int strncmp(const char *a, const char *b, size_t n) { for (; n; n--, a++, b++) if (*a != *b || !*a) return (unsigned char)*a - (unsigned char)*b; return 0; }
size_t strlen(const char *s) { const char *e = s; while (*e) e++; return e - s; }
char *strcpy(char *to, const char *from) { return memcpy(to, from, strlen(from) + 1); }
char *strdup(const char *s) { size_t n = strlen(s) + 1; char *p = malloc(n); return p ? memcpy(p, s, n) : 0; }
char *strcat(char *to, const char *from) { strcpy(to + strlen(to), from); return to; }
static int lower(unsigned char c) { return c >= 'A' && c <= 'Z' ? c + 32 : c; }
int strncasecmp(const char *a, const char *b, size_t n) { for (; n; n--, a++, b++) if (lower(*a) != lower(*b) || !*a) return lower(*a) - lower(*b); return 0; }
int strcasecmp(const char *a, const char *b) { return strncasecmp(a, b, (size_t)-1); }
char *strchr(const char *s, int c) { for (;; s++) { if (*s == (char)c) return (char *)s; if (!*s) return 0; } }
/** As exact as the settings of FLAC need, such as `5e-1`. */
double strtod(const char *s, char **end) {
  double x = 0, sign = 1;
  int e = 0, by = 0, down = 0;
  if (*s == '-') sign = -1, s++;
  for (; *s >= '0' && *s <= '9'; s++) x = 10 * x + (*s - '0');
  if (*s == '.') for (s++; *s >= '0' && *s <= '9'; s++, e--) x = 10 * x + (*s - '0');
  if (*s == 'e' || *s == 'E') { s++; if (*s == '-' || *s == '+') down = *s++ == '-'; for (; *s >= '0' && *s <= '9'; s++) by = 10 * by + (*s - '0'); e += down ? -by : by; }
  for (; e > 0; e--) x *= 10;
  for (; e < 0; e++) x /= 10;
  if (end) *end = (char *)s;
  return sign * x;
}
void qsort(void *all, size_t n, size_t size, int (*compare)(const void *, const void *)) {
  char *x = all;
  for (size_t i = 1; i < n; i++) for (size_t j = i; j && compare(x + (j - 1) * size, x + j * size) > 0; j--) for (size_t k = 0; k < size; k++) { char t = x[j * size + k]; x[j * size + k] = x[(j - 1) * size + k]; x[(j - 1) * size + k] = t; }
}
double round(double x) { double n = __builtin_trunc(x); return __builtin_fabs(x - n) >= 0.5 ? n + __builtin_copysign(1, x) : n; }
double frexp(double x, int *e) {
  union { double x; unsigned long long bits; } v = { x };
  int kind = v.bits >> 52 & 2047;
  if (kind == 2047 || x == 0) { *e = 0; return x; }
  if (!kind) { x = frexp(x * 0x1p64, e); *e -= 64; return x; }
  *e = kind - 1022; v.bits = (v.bits & ~(2047ull << 52)) | 1022ull << 52;
  return v.x;
}

// There are no files. The libraries ask for them only when they are told a name.
FILE *stdin, *stdout, *stderr;
int fclose(FILE *f) { return EOF; }

// The page has these.
#define FROM_PAGE(name, takes, ...) __attribute__((import_module("math"), import_name(#name))) double page_##name takes; double name takes { return page_##name(__VA_ARGS__); }
FROM_PAGE(sin, (double x), x)
FROM_PAGE(cos, (double x), x)
FROM_PAGE(tan, (double x), x)
FROM_PAGE(acos, (double x), x)
FROM_PAGE(atan, (double x), x)
FROM_PAGE(exp, (double x), x)
FROM_PAGE(log, (double x), x)
FROM_PAGE(log10, (double x), x)
FROM_PAGE(log2, (double x), x)
FROM_PAGE(cosh, (double x), x)
FROM_PAGE(atan2, (double x, double y), x, y)
FROM_PAGE(pow, (double x, double y), x, y)
/** Not by `pow`, which the compiler would turn into a call of this again. */
double exp2(double x) { return page_pow(2, x); }
