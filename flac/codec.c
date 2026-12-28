// FLAC, by libFLAC
#include "../common.h"
#include "FLAC/metadata.h"
#include "FLAC/stream_decoder.h"
#include "FLAC/stream_encoder.h"

struct encoder { FLAC__StreamEncoder *flac; FLAC__StreamMetadata *tags; double at; int file, quiet; };
static FLAC__StreamEncoderWriteStatus written(const FLAC__StreamEncoder *f, const FLAC__byte bytes[], size_t n, uint32_t samples, uint32_t frame, void *data) { encoder *e = data; if (!e->quiet) put(e->file, bytes, n, e->at); e->at += n; return FLAC__STREAM_ENCODER_WRITE_STATUS_OK; }
static FLAC__StreamEncoderSeekStatus sought(const FLAC__StreamEncoder *f, FLAC__uint64 to, void *data) { ((encoder *)data)->at = to; return FLAC__STREAM_ENCODER_SEEK_STATUS_OK; }
static FLAC__StreamEncoderTellStatus told(const FLAC__StreamEncoder *f, FLAC__uint64 *place, void *data) { *place = ((encoder *)data)->at; return FLAC__STREAM_ENCODER_TELL_STATUS_OK; }
static int add(FLAC__StreamMetadata *tags, const struct tag *t) {
  FLAC__StreamMetadata_VorbisComment_Entry entry = { t->name_bytes + 1 + t->value_bytes, malloc(t->name_bytes + 1 + t->value_bytes) };
  if (!entry.entry) return 0;
  memcpy(entry.entry, t->name, t->name_bytes); entry.entry[t->name_bytes] = '='; memcpy(entry.entry + t->name_bytes + 1, t->value, t->value_bytes);
  int ok = FLAC__metadata_object_vorbiscomment_append_comment(tags, entry, 1);
  free(entry.entry);
  return ok;
}
static int start(encoder *e, int rate, int channels, int bits, double frames, const struct tag *tags, int count) {
  if (!(e->flac = FLAC__stream_encoder_new())) return 0;
  FLAC__stream_encoder_set_streamable_subset(e->flac, rate <= 48000);
  FLAC__stream_encoder_set_sample_rate(e->flac, rate);
  FLAC__stream_encoder_set_channels(e->flac, channels);
  FLAC__stream_encoder_set_bits_per_sample(e->flac, bits);
  FLAC__stream_encoder_set_compression_level(e->flac, 5);
  FLAC__stream_encoder_set_total_samples_estimate(e->flac, frames);
  if (count) {
    if (!(e->tags = FLAC__metadata_object_new(FLAC__METADATA_TYPE_VORBIS_COMMENT))) return 0;
    for (int i = 0; i < count; i++) if (!add(e->tags, tags + i)) return 0;
    FLAC__stream_encoder_set_metadata(e->flac, &e->tags, 1);
  }
  return FLAC__stream_encoder_init_stream(e->flac, written, sought, told, 0, e) == FLAC__STREAM_ENCODER_INIT_STATUS_OK;
}
encoder *encoder_new(int file, int rate, int channels, int bits, double frames, int bitrate, const struct tag *tags, int count) {
  encoder *e;
  if ((bits != 16 && bits != 24) || frames < 1 || !tags_fit(tags, count) || !(e = calloc(1, sizeof *e))) return 0;
  e->file = file;
  if (start(e, rate, channels, bits, frames, tags, count)) return e;
  encoder_delete(e);
  return 0;
}
int encoder_write(encoder *e, const void *samples, int frames) { return FLAC__stream_encoder_process_interleaved(e->flac, samples, frames); }
int encoder_end(encoder *e) { return FLAC__stream_encoder_finish(e->flac); }
void encoder_delete(encoder *e) {
  if (!e) return;
  e->quiet = 1;
  if (e->flac) FLAC__stream_encoder_delete(e->flac);
  if (e->tags) FLAC__metadata_object_delete(e->tags);
  free(e);
}

struct decoder { struct about about; FLAC__StreamDecoder *flac; FLAC__int32 *sound; size_t room, ready; int file, broken; };
static FLAC__StreamDecoderReadStatus need(const FLAC__StreamDecoder *f, FLAC__byte bytes[], size_t *n, void *data) { *n = get(((decoder *)data)->file, bytes, *n); return *n ? FLAC__STREAM_DECODER_READ_STATUS_CONTINUE : FLAC__STREAM_DECODER_READ_STATUS_END_OF_STREAM; }
static FLAC__StreamDecoderWriteStatus heard(const FLAC__StreamDecoder *f, const FLAC__Frame *frame, const FLAC__int32 *const x[], void *data) {
  decoder *d = data;
  size_t n = frame->header.blocksize, channels = frame->header.channels;
  if (channels != d->about.channels || frame->header.bits_per_sample != d->about.bits) return FLAC__STREAM_DECODER_WRITE_STATUS_ABORT;
  if (n * channels > d->room) { free(d->sound); d->room = 0; if (!(d->sound = malloc(4 * n * channels))) return FLAC__STREAM_DECODER_WRITE_STATUS_ABORT; d->room = n * channels; }
  for (size_t c = 0; c < channels; c++) for (size_t i = 0; i < n; i++) d->sound[i * channels + c] = x[c][i];
  d->ready = n;
  return FLAC__STREAM_DECODER_WRITE_STATUS_CONTINUE;
}
static void learned(const FLAC__StreamDecoder *f, const FLAC__StreamMetadata *m, void *data) {
  struct about *a = &((decoder *)data)->about;
  if (m->type != FLAC__METADATA_TYPE_STREAMINFO) return;
  a->rate = m->data.stream_info.sample_rate; a->channels = m->data.stream_info.channels; a->bits = m->data.stream_info.bits_per_sample; a->frames = m->data.stream_info.total_samples;
}
static void failed(const FLAC__StreamDecoder *f, FLAC__StreamDecoderErrorStatus status, void *data) { ((decoder *)data)->broken = 1; }
decoder *decoder_new(int file) {
  decoder *d = calloc(1, sizeof *d);
  if (!d) return 0;
  d->file = file;
  if ((d->flac = FLAC__stream_decoder_new())) {
    FLAC__stream_decoder_set_md5_checking(d->flac, 1);
    if (FLAC__stream_decoder_init_stream(d->flac, need, 0, 0, 0, 0, heard, learned, failed, d) == FLAC__STREAM_DECODER_INIT_STATUS_OK && FLAC__stream_decoder_process_until_end_of_metadata(d->flac) && d->about.rate && !d->broken) return d;
  }
  decoder_delete(d);
  return 0;
}
const struct about *decoder_about(const decoder *d) { return &d->about; }
int decoder_read(decoder *d) {
  for (d->ready = 0; !d->ready;) {
    if (FLAC__stream_decoder_get_state(d->flac) == FLAC__STREAM_DECODER_END_OF_STREAM) return FLAC__stream_decoder_finish(d->flac) && !d->broken ? 0 : -1;
    if (!FLAC__stream_decoder_process_single(d->flac) || d->broken) return -1;
  }
  return d->ready;
}
const void *decoder_samples(const decoder *d) { return d->sound; }
void decoder_delete(decoder *d) { if (!d) return; if (d->flac) FLAC__stream_decoder_delete(d->flac); free(d->sound); free(d); }
