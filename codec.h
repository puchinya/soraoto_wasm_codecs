// The interface that every codec has, as `docs/specs/codec-interface.md` defines it. One instance reads or writes one file.
//
// Samples are interleaved and take 4 bytes each: an integer of `bits` bits, or a float when `bits` is 32.
#pragma once
#include <stdlib.h>
#include <string.h>
#define EXPORT(name) __attribute__((export_name(#name)))
#define PAGE(name) __attribute__((import_module("page"), import_name(#name)))

// What the caller provides
/** Takes bytes of the file, which belong at `at`. */
PAGE(put) void put(const void *bytes, size_t n, double at);
/** Fills in up to `n` bytes from the place in the file, and moves the place. */
PAGE(get) size_t get(void *bytes, size_t n);
PAGE(place) double place(void);
PAGE(size) double size(void);
PAGE(go) void go(double at);

// What a codec provides
EXPORT(alloc) void *alloc(size_t n);
/** `frames` is the exact length. `title` may be empty. `bitrate` is for lossy codecs, and 0 lets them decide. False when the codec cannot do that. */
EXPORT(encode_start) int encode_start(int rate, int channels, int bits, double frames, const char *title, int bitrate);
EXPORT(encode) int encode(void *samples, int frames);
EXPORT(encode_end) int encode_end(void);

/** `frames` is 0 when the file does not say it. */
struct about { double rate, channels, bits, is_float, frames; };
/** 0 when this is not a file of the codec. */
EXPORT(decode_start) const struct about *decode_start(void);
/** The frames of the next part, 0 at the end, -1 when the file is broken. */
EXPORT(decode) int decode(void);
/** The samples of that part. */
EXPORT(decoded) const void *decoded(void);
