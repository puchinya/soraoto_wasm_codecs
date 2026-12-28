// The part of the C library that the codecs use. There is no system below them, so what is only declared here is never linked.
#pragma once
#include <stddef.h>
void *malloc(size_t n), *calloc(size_t n, size_t size), *realloc(void *p, size_t n);
void free(void *p), abort(void), qsort(void *all, size_t n, size_t size, int (*compare)(const void *, const void *));
int abs(int x), atoi(const char *s);
long labs(long x), strtol(const char *s, char **end, int base);
double strtod(const char *s, char **end);
char *getenv(const char *name);
