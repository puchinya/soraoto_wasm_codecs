// What each codec can do. The build puts it into the module and beside it.
import type { CodecInfo } from "./src/index.ts";

const any = { min: 8000, max: 192000 }, stereo = { min: 1, max: 2 }, tags = ["TITLE", "ARTIST", "ALBUM", "COMPOSER", "GENRE", "DATE", "TRACKNUMBER", "COPYRIGHT", "COMMENT"];
export const INFO: Record<string, CodecInfo> = {
  flac: { interface: 2, name: "FLAC", extension: "flac", mediaType: "audio/flac", lossless: true, bitDepths: [16, 24], sampleRate: any, channels: stereo, bitrate: null, tags },
  wavpack: { interface: 2, name: "WavPack", extension: "wv", mediaType: "audio/x-wavpack", lossless: true, bitDepths: [16, 24, 32], sampleRate: any, channels: stereo, bitrate: null, tags },
  opus: { interface: 2, name: "Opus", extension: "opus", mediaType: "audio/ogg", lossless: false, bitDepths: [32], sampleRate: { min: 48000, max: 48000 }, channels: stereo, bitrate: { min: 6000, max: 510000 }, tags },
};
