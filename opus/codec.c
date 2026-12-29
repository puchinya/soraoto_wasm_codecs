// Opus at 48 kHz, by libopus, in Ogg (RFC 7845, RFC 3533)
#include "../common.h"
#include "opus.h"

enum { RATE = 48000, PACKET = 960, LONGEST = 5760, MOST = 1 << 17 };

static unsigned crc_of(const unsigned char *bytes, size_t n, unsigned c) {
  static unsigned table[256];
  if (!table[1]) for (int i = 0; i < 256; i++) { unsigned r = (unsigned)i << 24; for (int j = 0; j < 8; j++) r = r & 0x80000000 ? r << 1 ^ 0x04c11db7 : r << 1; table[i] = r; }
  while (n--) c = c << 8 ^ table[c >> 24 ^ *bytes++];
  return c;
}
static void write(unsigned char *to, unsigned long long x, int bytes) { while (bytes--) { *to++ = x; x >>= 8; } }
static unsigned long long read(const unsigned char *from, int bytes) { unsigned long long x = 0; while (bytes--) x = x << 8 | from[bytes]; return x; }

/** A page of Ogg: its head with the sizes of the pieces, and its content. */
struct page { unsigned char head[27 + 255], bytes[65536]; int laces, body; };
static unsigned crc_of_page(const struct page *p) { return crc_of(p->bytes, p->body, crc_of(p->head, 27 + p->laces, 0)); }

// Writing. A page waits until the next packet does not fit, so the last one is known.
struct encoder { OpusEncoder *opus; double at, total, made; int file, sides, held, packets; unsigned sequence; float part[PACKET * 2]; struct page page; };
static void send_page(encoder *e, int first, int last) {
  struct page *p = &e->page;
  memcpy(p->head, "OggS", 5); p->head[5] = (first ? 2 : 0) | (last ? 4 : 0);
  write(p->head + 6, e->sequence < 2 ? 0 : e->made < e->total ? e->made : e->total, 8);
  write(p->head + 14, 1, 4); write(p->head + 18, e->sequence++, 4); write(p->head + 22, 0, 4); p->head[26] = p->laces;
  write(p->head + 22, crc_of_page(p), 4);
  put(e->file, p->head, 27 + p->laces, e->at); e->at += 27 + p->laces;
  put(e->file, p->bytes, p->body, e->at); e->at += p->body;
  e->packets = p->laces = p->body = 0;
}
static void add(encoder *e, const void *packet, int n) {
  struct page *p = &e->page;
  memcpy(p->bytes + p->body, packet, n); p->body += n; e->packets++;
  for (; n >= 255; n -= 255) p->head[27 + p->laces++] = 255;
  p->head[27 + p->laces++] = n;
}
static int send(encoder *e) {
  unsigned char packet[4000];
  int n = opus_encode_float(e->opus, e->part, PACKET, packet, sizeof packet);
  if (n < 0) return 0;
  if (e->packets == 50 || e->page.laces + n / 255 + 1 > 255) send_page(e, 0, 0);
  add(e, packet, n); e->made += PACKET; e->held = 0;
  return 1;
}
static int start(encoder *e, int channels, double frames, int bitrate, const struct tag *tags, int count) {
  int error, delay;
  if (!(e->opus = opus_encoder_create(RATE, channels, OPUS_APPLICATION_AUDIO, &error))) return 0;
  if ((bitrate && opus_encoder_ctl(e->opus, OPUS_SET_BITRATE(bitrate))) || opus_encoder_ctl(e->opus, OPUS_GET_LOOKAHEAD(&delay))) return 0;
  const char *vendor = opus_get_version_string();
  size_t v = strlen(vendor), n = 16 + v;
  for (int i = 0; i < count; i++) n += 4 + tags[i].name_bytes + 1 + tags[i].value_bytes;
  unsigned char about[19] = "OpusHead", *text = malloc(n), *to = text;
  if (!text) return 0;
  e->sides = channels; e->total = delay + frames;
  about[8] = 1; about[9] = channels; write(about + 10, delay, 2); write(about + 12, RATE, 4); write(about + 16, 0, 3);
  add(e, about, sizeof about); send_page(e, 1, 0);
  memcpy(to, "OpusTags", 8); write(to + 8, v, 4); memcpy(to + 12, vendor, v); write(to + 12 + v, count, 4); to += 16 + v;
  for (int i = 0; i < count; i++) {
    const struct tag *t = tags + i;
    write(to, t->name_bytes + 1 + t->value_bytes, 4); memcpy(to + 4, t->name, t->name_bytes); to += 4 + t->name_bytes;
    *to++ = '='; memcpy(to, t->value, t->value_bytes); to += t->value_bytes;
  }
  add(e, text, n); free(text); send_page(e, 0, 0);
  return 1;
}
encoder *encoder_new(int file, int rate, int channels, int bits, double frames, int bitrate, const struct tag *tags, int count) {
  encoder *e;
  if (rate != RATE || bits != 32 || channels < 1 || channels > 2 || frames < 1 || !tags_fit(tags, count) || !(e = calloc(1, sizeof *e))) return 0;
  e->file = file;
  if (start(e, channels, frames, bitrate, tags, count)) return e;
  encoder_delete(e);
  return 0;
}
int encoder_write(encoder *e, const void *samples, int frames) {
  for (const float *x = samples; frames;) {
    int n = PACKET - e->held < frames ? PACKET - e->held : frames;
    memcpy(e->part + e->held * e->sides, x, 4 * n * e->sides);
    x += n * e->sides; frames -= n; e->held += n;
    if (e->held == PACKET && !send(e)) return 0;
  }
  return 1;
}
/** Silence pushes the delay of the encoder out. */
int encoder_end(encoder *e) {
  while (e->made < e->total) { memset(e->part + e->held * e->sides, 0, 4 * (PACKET - e->held) * e->sides); if (!send(e)) return 0; }
  send_page(e, 0, 1);
  return 1;
}
void encoder_delete(encoder *e) { if (!e) return; if (e->opus) opus_encoder_destroy(e->opus); free(e); }

// Reading
struct decoder { struct about about; OpusDecoder *opus; double left; int file, sides, held, lace, filled, skip; unsigned stream, expected; float sound[LONGEST * 2]; unsigned char packet[MOST]; struct page page; };
/** Reads the head of the next page. 1 when there is one, 0 at the end of the file, -1 when something else is there. */
static int next(decoder *d) {
  struct page *p = &d->page;
  size_t n = get(d->file, p->head, 27);
  if (!n) return 0;
  if (n < 27 || memcmp(p->head, "OggS", 5) || get(d->file, p->head + 27, p->head[26]) < p->head[26]) return -1;
  p->laces = p->head[26]; p->body = d->lace = 0;
  for (int i = 0; i < p->laces; i++) p->body += p->head[27 + i];
  return 1;
}
/** Reads the next page of the stream with its sound. */
static int turn(decoder *d) {
  struct page *p = &d->page;
  for (;;) {
    int got = next(d);
    if (got < 1) return got;
    if (get(d->file, p->bytes, p->body) < (size_t)p->body) return -1;
    if (read(p->head + 14, 4) != d->stream) continue;
    unsigned crc = read(p->head + 22, 4);
    write(p->head + 22, 0, 4);
    if (crc != crc_of_page(p) || read(p->head + 18, 4) != d->expected++) return -1;
    d->held = 0;
    return 1;
  }
}
/** The size of the next packet, -1 at the end, -2 when the file is broken. */
static int packet_of(decoder *d) {
  struct page *p = &d->page;
  for (d->filled = 0;;) {
    if (d->lace == p->laces) { int got = turn(d); if (got < 1) return got || d->filled ? -2 : -1; continue; }
    int n = p->head[27 + d->lace++];
    if (d->filled + n > MOST) return -2;
    memcpy(d->packet + d->filled, p->bytes + d->held, n); d->filled += n; d->held += n;
    if (n < 255) return d->filled;
  }
}
static int open(decoder *d) {
  struct page *p = &d->page;
  unsigned char *packet = d->packet;
  double end = 0;
  int got = next(d), error;
  if (got < 1) return 0;
  d->stream = read(p->head + 14, 4);
  for (go(d->file, 0); (got = next(d)) == 1; go(d->file, place(d->file) + p->body)) if (read(p->head + 14, 4) == d->stream && read(p->head + 6, 8) != ~0ull) end = read(p->head + 6, 8);
  if (got < 0) return 0;
  go(d->file, 0); d->lace = p->laces = 0;
  if (turn(d) < 1 || packet_of(d) < 19 || memcmp(packet, "OpusHead", 8) || packet[8] > 15 || packet[18] || packet[9] < 1 || packet[9] > 2) return 0;
  d->sides = packet[9]; d->skip = read(packet + 10, 2);
  if (!(d->opus = opus_decoder_create(RATE, d->sides, &error)) || opus_decoder_ctl(d->opus, OPUS_SET_GAIN((opus_int16)read(packet + 16, 2)))) return 0;
  if (packet_of(d) < 8 || memcmp(packet, "OpusTags", 8)) return 0;
  d->left = end > d->skip ? end - d->skip : 0;
  d->about.rate = RATE; d->about.channels = d->sides; d->about.bits = 32; d->about.is_float = 1; d->about.frames = d->left;
  return 1;
}
decoder *decoder_new(int file) {
  decoder *d = calloc(1, sizeof *d);
  if (!d) return 0;
  d->file = file;
  if (open(d)) return d;
  decoder_delete(d);
  return 0;
}
const struct about *decoder_about(const decoder *d) { return &d->about; }
int decoder_read(decoder *d) {
  while (d->left > 0) {
    int size = packet_of(d), n;
    if (size < 0 || (n = opus_decode_float(d->opus, d->packet, size, d->sound, LONGEST, 0)) < 0) return -1;
    int cut = d->skip < n ? d->skip : n;
    d->skip -= cut; n -= cut;
    if (!n) continue;
    if (n > d->left) n = d->left;
    d->left -= n;
    if (cut) memmove(d->sound, d->sound + cut * d->sides, 4 * n * d->sides);
    return n;
  }
  return 0;
}
const void *decoder_samples(const decoder *d) { return d->sound; }
void decoder_delete(decoder *d) { if (!d) return; if (d->opus) opus_decoder_destroy(d->opus); free(d); }

// Packets that come one by one, without Ogg
struct packets { OpusDecoder *opus; float sound[LONGEST * 2]; };
EXPORT(packets_new) struct packets *packets_new(int channels) {
  struct packets *p;
  int error;
  if (channels < 1 || channels > 2 || !(p = calloc(1, sizeof *p))) return 0;
  if ((p->opus = opus_decoder_create(RATE, channels, &error))) return p;
  free(p);
  return 0;
}
/** The frames of the packet, -1 when it is broken. Without bytes it would be a lost one, which nobody means here. */
EXPORT(packets_read) int packets_read(struct packets *p, const void *packet, int n) {
  int frames = n < 1 ? -1 : opus_decode_float(p->opus, packet, n, p->sound, LONGEST, 0);
  return frames < 0 ? -1 : frames;
}
EXPORT(packets_samples) const void *packets_samples(const struct packets *p) { return p->sound; }
EXPORT(packets_delete) void packets_delete(struct packets *p) { if (!p) return; opus_decoder_destroy(p->opus); free(p); }
