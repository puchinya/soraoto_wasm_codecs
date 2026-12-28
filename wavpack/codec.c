// WavPack without loss, by libwavpack
#include "../codec.h"
#include "wavpack.h"

void *alloc(size_t n) { return malloc(n); }

static WavpackContext *file;
static double at;
static const char *name;
static int written(void *id, void *bytes, int32_t n) { put(bytes, n, at); at += n; return 1; }
int encode_start(int rate, int channels, int bits, double frames, const char *title, int bitrate) {
  if (bits != 16 && bits != 24 && bits != 32) return 0;
  name = title;
  WavpackConfig config = {0};
  config.sample_rate = rate; config.num_channels = channels; config.channel_mask = channels == 1 ? 4 : 3;
  config.bits_per_sample = bits; config.bytes_per_sample = bits / 8;
  if (bits == 32) config.float_norm_exp = 127;
  return (file = WavpackOpenFileOutput(written, 0, 0)) && WavpackSetConfiguration64(file, &config, frames, 0) && WavpackPackInit(file);
}
int encode(void *samples, int frames) { return WavpackPackSamples(file, samples, frames); }
int encode_end(void) { return WavpackFlushSamples(file) && (!*name || (WavpackAppendTagItem(file, "Title", name, strlen(name)) && WavpackWriteTag(file))) && !*WavpackGetErrorMessage(file); }

enum { PART = 4096 };
static struct about about;
static int32_t *sound;
static int held = -1;
static int32_t read_bytes(void *id, void *to, int32_t n) {
  int32_t first = 0;
  if (held >= 0 && n) { *(unsigned char *)to = held; held = -1; first = 1; }
  return first + get((char *)to + first, n - first);
}
static int64_t get_pos(void *id) { return place() - (held >= 0); }
static int set_pos_abs(void *id, int64_t to) { held = -1; go(to); return 0; }
static int set_pos_rel(void *id, int64_t by, int mode) { double to = mode == 0 ? by : mode == 1 ? get_pos(id) + by : size() + by; held = -1; go(to); return 0; }
static int push_back(void *id, int c) { return held = c; }
static int64_t get_length(void *id) { return size(); }
static int can_seek(void *id) { return 1; }
static WavpackStreamReader64 page = { read_bytes, 0, get_pos, set_pos_abs, set_pos_rel, push_back, get_length, can_seek, 0, 0 };
const struct about *decode_start(void) {
  char error[80];
  if (!(file = WavpackOpenFileInputEx64(&page, &file, 0, error, OPEN_NORMALIZE, 0))) return 0;
  int mode = WavpackGetMode(file);
  about.rate = WavpackGetSampleRate(file); about.channels = WavpackGetNumChannels(file); about.is_float = !!(mode & MODE_FLOAT);
  about.bits = about.is_float ? 32 : WavpackGetBytesPerSample(file) * 8;
  int64_t frames = WavpackGetNumSamples64(file);
  about.frames = frames < 0 ? 0 : frames;
  return (sound = malloc(4 * PART * (int)about.channels)) ? &about : 0;
}
/** The library takes the end of the file for the end of the sound, wherever it is. */
int decode(void) {
  static double done;
  int n = WavpackUnpackSamples(file, sound, PART);
  done += n;
  return WavpackGetNumErrors(file) || (!n && done < about.frames) ? -1 : n;
}
const void *decoded(void) { return sound; }
