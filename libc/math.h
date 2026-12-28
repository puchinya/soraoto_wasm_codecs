#pragma once
#define M_PI 3.14159265358979323846
#define M_LN2 0.69314718055994530942
#define HUGE_VAL __builtin_huge_val()
#define isnan(x) __builtin_isnan(x)
#define isinf(x) __builtin_isinf(x)
double sin(double), cos(double), tan(double), acos(double), atan(double), atan2(double, double), exp(double), exp2(double), log(double), log10(double), log2(double), pow(double, double), cosh(double);
#define cosf(x) ((float)cos(x))
#define lround(x) ((long)round(x))
#define sqrt(x) __builtin_sqrt(x)
#define sqrtf(x) __builtin_sqrtf(x)
#define floor(x) __builtin_floor(x)
#define floorf(x) __builtin_floorf(x)
#define ceil(x) __builtin_ceil(x)
#define fabs(x) __builtin_fabs(x)
#define fabsf(x) __builtin_fabsf(x)
#define rint(x) __builtin_rint(x)
#define rintf(x) __builtin_rintf(x)
#define lrint(x) ((long)__builtin_rint(x))
#define lrintf(x) ((long)__builtin_rintf(x))
#define llrint(x) ((long long)__builtin_rint(x))
#define llrintf(x) ((long long)__builtin_rintf(x))
double frexp(double x, int *e), round(double x);
#define ldexp(x, e) ((x) * pow(2, e))
#define fmax(a, b) __builtin_fmax(a, b)
#define fmin(a, b) __builtin_fmin(a, b)
