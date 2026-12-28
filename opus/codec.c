// Opus at 48 kHz, by libopus, in Ogg (RFC 7845, RFC 3533)
#include "../codec.h"
#include "opus.h"

enum { RATE = 48000, PACKET = 960, LONGEST = 5760, MOST = 1 << 17 };
void *alloc(size_t n) { return malloc(n); }

static unsigned crc_of(const unsigned char *bytes, size_t n, unsigned c) {
  static unsigned table[256];
  if (!table[1]) for (int i = 0; i < 256; i++) { unsigned r = (unsigned)i << 24; for (int j = 0; j < 8; j++) r = r & 0x80000000 ? r << 1 ^ 0x04c11db7 : r << 1; table[i] = r; }
  while (n--) c = c << 8 ^ table[c >> 24 ^ *bytes++];
  return c;
}
static void write(unsigned char *to, unsigned long long x, int bytes) { while (bytes--) { *to++ = x; x >>= 8; } }
static unsigned long long read(const unsigned char *from, int bytes) { unsigned long long x = 0; while (bytes--) x = x << 8 | from[bytes]; return x; }

// Writing. A page waits until the next packet does not fit, so the last one is known.
static OpusEncoder *encoder;
static int sides, held, packets, laces, body;
static unsigned sequence;
static double at, total, made;
static float part[PACKET * 2];
static unsigned char head[27 + 255], bytes[65536];
static void page(int first, int last) {
  memcpy(head, "OggS", 5); head[5] = (first ? 2 : 0) | (last ? 4 : 0);
  write(head + 6, sequence < 2 ? 0 : made < total ? made : total, 8);
  write(head + 14, 1, 4); write(head + 18, sequence++, 4); write(head + 22, 0, 4); head[26] = laces;
  write(head + 22, crc_of(bytes, body, crc_of(head, 27 + laces, 0)), 4);
  put(head, 27 + laces, at); at += 27 + laces;
  put(bytes, body, at); at += body;
  packets = laces = body = 0;
}
static void add(const void *packet, int n) {
  memcpy(bytes + body, packet, n); body += n; packets++;
  for (; n >= 255; n -= 255) head[27 + laces++] = 255;
  head[27 + laces++] = n;
}
static int send(void) {
  static unsigned char packet[4000];
  int n = opus_encode_float(encoder, part, PACKET, packet, sizeof packet);
  if (n < 0) return 0;
  if (packets == 50 || laces + n / 255 + 1 > 255) page(0, 0);
  add(packet, n); made += PACKET; held = 0;
  return 1;
}
int encode_start(int rate, int channels, int bits, double frames, const char *title, int bitrate) {
  int error, delay;
  size_t length = strlen(title);
  if (rate != RATE || bits != 32 || channels < 1 || channels > 2) return 0;
  if (length > 30000) length = 30000;
  if (!(encoder = opus_encoder_create(RATE, channels, OPUS_APPLICATION_AUDIO, &error))) return 0;
  if ((bitrate && opus_encoder_ctl(encoder, OPUS_SET_BITRATE(bitrate))) || opus_encoder_ctl(encoder, OPUS_GET_LOOKAHEAD(&delay))) return 0;
  sides = channels; total = delay + frames;
  unsigned char about[19] = "OpusHead";
  about[8] = 1; about[9] = channels; write(about + 10, delay, 2); write(about + 12, RATE, 4); write(about + 16, 0, 3);
  add(about, sizeof about); page(1, 0);
  const char *vendor = opus_get_version_string();
  size_t v = strlen(vendor), n = 16 + v + (length ? 10 + length : 0);
  unsigned char *tags = malloc(n);
  if (!tags) return 0;
  memcpy(tags, "OpusTags", 8); write(tags + 8, v, 4); memcpy(tags + 12, vendor, v); write(tags + 12 + v, length > 0, 4);
  if (length) { write(tags + 16 + v, 6 + length, 4); memcpy(tags + 20 + v, "TITLE=", 6); memcpy(tags + 26 + v, title, length); }
  add(tags, n); free(tags); page(0, 0);
  return 1;
}
int encode(void *samples, int frames) {
  for (const float *x = samples; frames;) {
    int n = PACKET - held < frames ? PACKET - held : frames;
    memcpy(part + held * sides, x, 4 * n * sides);
    x += n * sides; frames -= n; held += n;
    if (held == PACKET && !send()) return 0;
  }
  return 1;
}
/** Silence pushes the delay of the encoder out. */
int encode_end(void) {
  while (made < total) { memset(part + held * sides, 0, 4 * (PACKET - held) * sides); if (!send()) return 0; }
  page(0, 1);
  return 1;
}

// Reading
static OpusDecoder *decoder;
static struct about about;
static int lace, filled, skip, ended;
static double left;
static unsigned stream, expected;
static float sound[LONGEST * 2];
static unsigned char packet[MOST];
/** Reads the head of the next page. 1 when there is one, 0 at the end of the file, -1 when something else is there. */
static int next(void) {
  size_t n = get(head, 27);
  if (!n) return 0;
  if (n < 27 || memcmp(head, "OggS", 5) || get(head + 27, head[26]) < head[26]) return -1;
  laces = head[26]; body = lace = 0;
  for (int i = 0; i < laces; i++) body += head[27 + i];
  return 1;
}
/** Reads the next page of the stream with its sound. */
static int turn(void) {
  for (;;) {
    int got = next();
    if (got < 1) return got;
    if (get(bytes, body) < (size_t)body) return -1;
    if (read(head + 14, 4) != stream) continue;
    unsigned crc = read(head + 22, 4);
    write(head + 22, 0, 4);
    if (crc != crc_of(bytes, body, crc_of(head, 27 + laces, 0)) || read(head + 18, 4) != expected++) return -1;
    held = 0;
    return 1;
  }
}
/** The size of the next packet, -1 at the end, -2 when the file is broken. */
static int packet_of(void) {
  for (filled = 0;;) {
    if (lace == laces) { int got = turn(); if (got < 1) return got || filled ? -2 : -1; continue; }
    int n = head[27 + lace++];
    if (filled + n > MOST) return -2;
    memcpy(packet + filled, bytes + held, n); filled += n; held += n;
    if (n < 255) return filled;
  }
}
const struct about *decode_start(void) {
  double end = 0;
  int got = next(), error;
  if (got < 1) return 0;
  stream = read(head + 14, 4); lace = laces = 0;
  for (go(0); (got = next()) == 1; go(place() + body)) if (read(head + 14, 4) == stream && read(head + 6, 8) != ~0ull) end = read(head + 6, 8);
  if (got < 0) return 0;
  go(0); lace = laces = 0; expected = 0;
  if (turn() < 1 || packet_of() < 19 || memcmp(packet, "OpusHead", 8) || packet[8] > 15 || packet[18] || packet[9] < 1 || packet[9] > 2) return 0;
  sides = packet[9]; skip = read(packet + 10, 2);
  if (!(decoder = opus_decoder_create(RATE, sides, &error)) || opus_decoder_ctl(decoder, OPUS_SET_GAIN((opus_int16)read(packet + 16, 2)))) return 0;
  if (packet_of() < 8 || memcmp(packet, "OpusTags", 8)) return 0;
  left = end > skip ? end - skip : 0;
  about.rate = RATE; about.channels = sides; about.bits = 32; about.is_float = 1; about.frames = left;
  return &about;
}
int decode(void) {
  while (left > 0) {
    int size = packet_of(), n;
    if (size < 0 || (n = opus_decode_float(decoder, packet, size, sound, LONGEST, 0)) < 0) return -1;
    int cut = skip < n ? skip : n;
    skip -= cut; n -= cut;
    if (!n) continue;
    if (n > left) n = left;
    left -= n;
    if (cut) memmove(sound, sound + cut * sides, 4 * n * sides);
    return n;
  }
  return 0;
}
const void *decoded(void) { return sound; }
