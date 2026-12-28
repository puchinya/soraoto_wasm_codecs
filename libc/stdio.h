#pragma once
#include <stddef.h>
#include <stdarg.h>
#include <sys/types.h>
typedef struct FILE FILE;
extern FILE *stdin, *stdout, *stderr;
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
#define EOF (-1)
int printf(const char *, ...), fprintf(FILE *, const char *, ...), sprintf(char *, const char *, ...), snprintf(char *, size_t, const char *, ...), vsnprintf(char *, size_t, const char *, va_list);
FILE *fopen(const char *, const char *);
int fclose(FILE *), fflush(FILE *), feof(FILE *), ferror(FILE *), fseek(FILE *, long, int), fseeko(FILE *, off_t, int), fileno(FILE *), ungetc(int, FILE *), fgetc(FILE *), remove(const char *), rename(const char *, const char *), setvbuf(FILE *, char *, int, size_t);
long ftell(FILE *);
off_t ftello(FILE *);
size_t fread(void *, size_t, size_t, FILE *), fwrite(const void *, size_t, size_t, FILE *);
