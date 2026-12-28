// The interface that every codec has, as `docs/specs/codec-interface.md` defines it.
//
// Samples are interleaved and take 4 bytes each: an integer of `bits` bits, or a float when `bits` is 32.
// Text is UTF-8 with its size in bytes, and no zero at its end.
#pragma once
#include <stdlib.h>
#include <string.h>
#define EXPORT(name) __attribute__((export_name(#name)))
#define PAGE(name) __attribute__((import_module("page"), import_name(#name)))

// What the caller provides. `file` is the number that the caller gave to the encoder or decoder.
/** Takes bytes of the file, which belong at `at`. */
PAGE(put) void put(int file, const void *bytes, size_t n, double at);
/** Fills in up to `n` bytes from the place in the file, and moves the place. */
PAGE(get) size_t get(int file, void *bytes, size_t n);
PAGE(place) double place(int file);
PAGE(size) double size(int file);
PAGE(go) void go(int file, double at);

// What a codec provides
EXPORT(alloc) void *alloc(size_t n);
EXPORT(release) void release(void *p);

typedef struct encoder encoder;
struct tag { const char *name; size_t name_bytes; const char *value; size_t value_bytes; };
/** `frames` is the exact length. `bitrate` is for lossy codecs, and 0 lets them decide. 0 when the codec cannot do that. */
EXPORT(encoder_new) encoder *encoder_new(int file, int rate, int channels, int bits, double frames, int bitrate, const struct tag *tags, int tag_count);
/** False when it fails, like `encoder_end`. */
EXPORT(encoder_write) int encoder_write(encoder *, const void *samples, int frames);
EXPORT(encoder_end) int encoder_end(encoder *);
/** At any time, also without the end. Calls nothing of the page. */
EXPORT(encoder_delete) void encoder_delete(encoder *);

typedef struct decoder decoder;
/** `frames` is 0 when the file does not say it. */
struct about { double rate, channels, bits, is_float, frames; };
/** 0 when this is not a file of the codec. */
EXPORT(decoder_new) decoder *decoder_new(int file);
EXPORT(decoder_about) const struct about *decoder_about(const decoder *);
/** The frames of the next part, 0 at the end, -1 when the file is broken. */
EXPORT(decoder_read) int decoder_read(decoder *);
/** The samples of that part. */
EXPORT(decoder_samples) const void *decoder_samples(const decoder *);
EXPORT(decoder_delete) void decoder_delete(decoder *);
