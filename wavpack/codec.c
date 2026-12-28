// WavPack without loss, by libwavpack
#include "../common.h"
#include "wavpack.h"

struct encoder { WavpackContext *pack; double at; int file, tagged; };
static int written(void *id, void *bytes, int32_t n) { encoder *e = id; put(e->file, bytes, n, e->at); e->at += n; return 1; }
/** APEv2 writes the names in its own way, and has other ones for two of them. */
static int add(WavpackContext *pack, const struct tag *t) {
  static const struct { const char *name, *own; } names[] = { { "TITLE", "Title" }, { "ARTIST", "Artist" }, { "ALBUM", "Album" }, { "COMPOSER", "Composer" }, { "GENRE", "Genre" }, { "DATE", "Year" }, { "TRACKNUMBER", "Track" }, { "COPYRIGHT", "Copyright" }, { "COMMENT", "Comment" } };
  char name[256];
  memcpy(name, t->name, t->name_bytes); name[t->name_bytes] = 0;
  for (int i = 0; i < 9; i++) if (!strcasecmp(name, names[i].name)) strcpy(name, names[i].own);
  return WavpackAppendTagItem(pack, name, t->value, t->value_bytes);
}
encoder *encoder_new(int file, int rate, int channels, int bits, double frames, int bitrate, const struct tag *tags, int count) {
  encoder *e;
  if ((bits != 16 && bits != 24 && bits != 32) || frames < 1 || !tags_fit(tags, count) || !(e = calloc(1, sizeof *e))) return 0;
  WavpackConfig config = {0};
  config.sample_rate = rate; config.num_channels = channels; config.channel_mask = channels == 1 ? 4 : 3;
  config.bits_per_sample = bits; config.bytes_per_sample = bits / 8;
  if (bits == 32) config.float_norm_exp = 127;
  e->file = file; e->tagged = count > 0;
  int ok = (e->pack = WavpackOpenFileOutput(written, e, 0)) && WavpackSetConfiguration64(e->pack, &config, frames, 0) && WavpackPackInit(e->pack);
  for (int i = 0; ok && i < count; i++) ok = add(e->pack, tags + i);
  if (ok) return e;
  encoder_delete(e);
  return 0;
}
int encoder_write(encoder *e, const void *samples, int frames) { return WavpackPackSamples(e->pack, (int32_t *)samples, frames); }
int encoder_end(encoder *e) { return WavpackFlushSamples(e->pack) && (!e->tagged || WavpackWriteTag(e->pack)) && !*WavpackGetErrorMessage(e->pack); }
void encoder_delete(encoder *e) { if (!e) return; if (e->pack) WavpackCloseFile(e->pack); free(e); }

enum { PART = 4096 };
struct decoder { struct about about; WavpackContext *pack; int32_t *sound; double done; int file, held; };
static int32_t read_bytes(void *id, void *to, int32_t n) {
  decoder *d = id;
  int32_t first = 0;
  if (d->held >= 0 && n) { *(unsigned char *)to = d->held; d->held = -1; first = 1; }
  return first + get(d->file, (char *)to + first, n - first);
}
static int64_t get_pos(void *id) { decoder *d = id; return place(d->file) - (d->held >= 0); }
static int64_t get_length(void *id) { return size(((decoder *)id)->file); }
static int set_pos_abs(void *id, int64_t to) { decoder *d = id; d->held = -1; go(d->file, to); return 0; }
static int set_pos_rel(void *id, int64_t by, int mode) { return set_pos_abs(id, mode == 0 ? by : mode == 1 ? get_pos(id) + by : get_length(id) + by); }
static int push_back(void *id, int c) { return ((decoder *)id)->held = c; }
static int can_seek(void *id) { return 1; }
static WavpackStreamReader64 page = { read_bytes, 0, get_pos, set_pos_abs, set_pos_rel, push_back, get_length, can_seek, 0, 0 };
decoder *decoder_new(int file) {
  char error[80];
  decoder *d = calloc(1, sizeof *d);
  if (!d) return 0;
  d->file = file; d->held = -1;
  if ((d->pack = WavpackOpenFileInputEx64(&page, d, 0, error, OPEN_NORMALIZE, 0))) {
    struct about *a = &d->about;
    int64_t frames = WavpackGetNumSamples64(d->pack);
    a->rate = WavpackGetSampleRate(d->pack); a->channels = WavpackGetNumChannels(d->pack); a->is_float = !!(WavpackGetMode(d->pack) & MODE_FLOAT);
    a->bits = a->is_float ? 32 : WavpackGetBytesPerSample(d->pack) * 8;
    a->frames = frames < 0 ? 0 : frames;
    if ((d->sound = malloc(4 * PART * (int)a->channels))) return d;
  }
  decoder_delete(d);
  return 0;
}
const struct about *decoder_about(const decoder *d) { return &d->about; }
/** The library takes the end of the file for the end of the sound, wherever it is. */
int decoder_read(decoder *d) {
  int n = WavpackUnpackSamples(d->pack, d->sound, PART);
  d->done += n;
  return WavpackGetNumErrors(d->pack) || (!n && d->done < d->about.frames) ? -1 : n;
}
const void *decoder_samples(const decoder *d) { return d->sound; }
void decoder_delete(decoder *d) { if (!d) return; if (d->pack) WavpackCloseFile(d->pack); free(d->sound); free(d); }
