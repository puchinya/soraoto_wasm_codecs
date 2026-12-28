#pragma once
#include <sys/types.h>
struct stat { off_t st_size; int st_mode; };
int stat(const char *, struct stat *), fstat(int, struct stat *);
