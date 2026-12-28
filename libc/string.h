#pragma once
#include <stddef.h>
void *memcpy(void *to, const void *from, size_t n), *memmove(void *to, const void *from, size_t n), *memset(void *to, int c, size_t n), *memchr(const void *s, int c, size_t n);
int memcmp(const void *a, const void *b, size_t n), strcmp(const char *a, const char *b), strncmp(const char *a, const char *b, size_t n);
size_t strlen(const char *s);
char *strcpy(char *to, const char *from), *strncpy(char *to, const char *from, size_t n), *strcat(char *to, const char *from), *strchr(const char *s, int c), *strrchr(const char *s, int c), *strstr(const char *s, const char *t), *strdup(const char *s), *strerror(int e);
int strcasecmp(const char *a, const char *b), strncasecmp(const char *a, const char *b, size_t n);
