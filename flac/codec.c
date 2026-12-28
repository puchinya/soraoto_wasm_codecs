// FLAC, by libFLAC
#include "../codec.h"
#include "FLAC/metadata.h"
#include "FLAC/stream_decoder.h"
#include "FLAC/stream_encoder.h"

void *alloc(size_t n) { return malloc(n); }

static FLAC__StreamEncoder *encoder;
static double at;
static FLAC__StreamEncoderWriteStatus written(const FLAC__StreamEncoder *e, const FLAC__byte bytes[], size_t n, uint32_t samples, uint32_t frame, void *data) { put(bytes, n, at); at += n; return FLAC__STREAM_ENCODER_WRITE_STATUS_OK; }
static FLAC__StreamEncoderSeekStatus sought(const FLAC__StreamEncoder *e, FLAC__uint64 to, void *data) { at = to; return FLAC__STREAM_ENCODER_SEEK_STATUS_OK; }
static FLAC__StreamEncoderTellStatus told(const FLAC__StreamEncoder *e, FLAC__uint64 *place, void *data) { *place = at; return FLAC__STREAM_ENCODER_TELL_STATUS_OK; }
int encode_start(int rate, int channels, int bits, double frames, const char *title, int bitrate) {
  if ((bits != 16 && bits != 24) || !(encoder = FLAC__stream_encoder_new())) return 0;
  FLAC__stream_encoder_set_streamable_subset(encoder, rate <= 48000);
  FLAC__stream_encoder_set_sample_rate(encoder, rate);
  FLAC__stream_encoder_set_channels(encoder, channels);
  FLAC__stream_encoder_set_bits_per_sample(encoder, bits);
  FLAC__stream_encoder_set_compression_level(encoder, 5);
  FLAC__stream_encoder_set_total_samples_estimate(encoder, frames);
  if (*title) {
    static FLAC__StreamMetadata *tags;
    FLAC__StreamMetadata_VorbisComment_Entry entry;
    if (!(tags = FLAC__metadata_object_new(FLAC__METADATA_TYPE_VORBIS_COMMENT)) || !FLAC__metadata_object_vorbiscomment_entry_from_name_value_pair(&entry, "TITLE", title) || !FLAC__metadata_object_vorbiscomment_append_comment(tags, entry, 0)) return 0;
    FLAC__stream_encoder_set_metadata(encoder, &tags, 1);
  }
  return FLAC__stream_encoder_init_stream(encoder, written, sought, told, 0, 0) == FLAC__STREAM_ENCODER_INIT_STATUS_OK;
}
int encode(void *samples, int frames) { return FLAC__stream_encoder_process_interleaved(encoder, samples, frames); }
int encode_end(void) { return FLAC__stream_encoder_finish(encoder); }

static struct about about;
static FLAC__StreamDecoder *decoder;
static FLAC__int32 *sound;
static size_t room, ready;
static int broken;
static FLAC__StreamDecoderReadStatus need(const FLAC__StreamDecoder *d, FLAC__byte bytes[], size_t *n, void *data) { *n = get(bytes, *n); return *n ? FLAC__STREAM_DECODER_READ_STATUS_CONTINUE : FLAC__STREAM_DECODER_READ_STATUS_END_OF_STREAM; }
static FLAC__StreamDecoderWriteStatus heard(const FLAC__StreamDecoder *d, const FLAC__Frame *f, const FLAC__int32 *const x[], void *data) {
  size_t n = f->header.blocksize, channels = f->header.channels;
  if (channels != about.channels || f->header.bits_per_sample != about.bits) return FLAC__STREAM_DECODER_WRITE_STATUS_ABORT;
  if (n * channels > room) { free(sound); room = n * channels; if (!(sound = malloc(4 * room))) return FLAC__STREAM_DECODER_WRITE_STATUS_ABORT; }
  for (size_t c = 0; c < channels; c++) for (size_t i = 0; i < n; i++) sound[i * channels + c] = x[c][i];
  ready = n;
  return FLAC__STREAM_DECODER_WRITE_STATUS_CONTINUE;
}
static void learned(const FLAC__StreamDecoder *d, const FLAC__StreamMetadata *m, void *data) {
  if (m->type != FLAC__METADATA_TYPE_STREAMINFO) return;
  about.rate = m->data.stream_info.sample_rate; about.channels = m->data.stream_info.channels; about.bits = m->data.stream_info.bits_per_sample; about.frames = m->data.stream_info.total_samples;
}
static void failed(const FLAC__StreamDecoder *d, FLAC__StreamDecoderErrorStatus status, void *data) { broken = 1; }
const struct about *decode_start(void) {
  if (!(decoder = FLAC__stream_decoder_new())) return 0;
  FLAC__stream_decoder_set_md5_checking(decoder, 1);
  if (FLAC__stream_decoder_init_stream(decoder, need, 0, 0, 0, 0, heard, learned, failed, 0) != FLAC__STREAM_DECODER_INIT_STATUS_OK) return 0;
  return FLAC__stream_decoder_process_until_end_of_metadata(decoder) && about.rate && !broken ? &about : 0;
}
int decode(void) {
  for (ready = 0; !ready;) {
    if (FLAC__stream_decoder_get_state(decoder) == FLAC__STREAM_DECODER_END_OF_STREAM) return FLAC__stream_decoder_finish(decoder) && !broken ? 0 : -1;
    if (!FLAC__stream_decoder_process_single(decoder) || broken) return -1;
  }
  return ready;
}
const void *decoded(void) { return sound; }
