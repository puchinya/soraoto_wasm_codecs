// What is the same in every codec. Each includes this once.
#pragma once
#include "codec.h"

void *alloc(size_t n) { return malloc(n); }
void release(void *p) { free(p); }

/** Whether this is UTF-8 without U+0000. */
static int is_text(const char *text, size_t n) {
  const unsigned char *s = (const unsigned char *)text, *end = s + n;
  while (s < end) {
    unsigned c = *s++;
    if (c < 0x80) { if (!c) return 0; continue; }
    int more = c >= 0xc2 && c < 0xe0 ? 1 : c >= 0xe0 && c < 0xf0 ? 2 : c >= 0xf0 && c < 0xf5 ? 3 : 0;
    if (!more || end - s < more) return 0;
    unsigned x = c & (0x3f >> more);
    for (int i = 0; i < more; i++) { if ((s[i] & 0xc0) != 0x80) return 0; x = x << 6 | (s[i] & 0x3f); }
    if ((more == 2 && (x < 0x800 || (x >= 0xd800 && x < 0xe000))) || (more == 3 && (x < 0x10000 || x > 0x10ffff))) return 0;
    s += more;
  }
  return 1;
}
static int same_name(const struct tag *a, const struct tag *b) { return a->name_bytes == b->name_bytes && !strncasecmp(a->name, b->name, a->name_bytes); }
/** Whether every format can hold these tags. */
static int tags_fit(const struct tag *tags, int count) {
  static const char *const taken[] = { "ID3", "TAG", "OggS", "MP+" };
  size_t sum = 0;
  if (count < 0) return 0;
  for (int i = 0; i < count; i++) {
    const struct tag *t = tags + i;
    if (t->name_bytes < 2 || t->name_bytes > 255 || !t->value_bytes || t->value_bytes > 60000 || (sum += t->name_bytes + t->value_bytes + 8) > 60000 || !is_text(t->value, t->value_bytes)) return 0;
    for (size_t j = 0; j < t->name_bytes; j++) if (t->name[j] < 0x20 || t->name[j] > 0x7d || t->name[j] == '=') return 0;
    for (int j = 0; j < 4; j++) if (strlen(taken[j]) == t->name_bytes && !strncasecmp(taken[j], t->name, t->name_bytes)) return 0;
    for (int j = 0; j < i; j++) if (same_name(t, tags + j)) return 0;
  }
  return 1;
}
