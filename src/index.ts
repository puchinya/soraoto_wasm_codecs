/** What is known of a sound before its samples. */
export interface Info {
  sampleRate: number;
  channels: number;
  bitDepth: number;
  /** Whether the samples are a Float32Array. They are an Int32Array otherwise. */
  float: boolean;
  /** 0 when the file does not say it. */
  frames: number;
}
export interface EncoderOptions {
  sampleRate: number;
  channels: number;
  /** 32 is floating point. See `CODECS` for what each codec can do. */
  bitDepth: 16 | 24 | 32;
  /** The exact length. */
  frames: number;
  title?: string;
  /** Bits per second, only for Opus. */
  bitrate?: number;
}
/** Takes bytes of the file that belong at `at`. FLAC writes its head again at the end; everything else comes in order. */
export type Put = (bytes: Uint8Array<ArrayBuffer>, at: number) => void;
/** Interleaved: integers of `bitDepth` bits, or floats when it is 32. */
export type Samples = Int32Array<ArrayBuffer> | Float32Array<ArrayBuffer>;

export type Format = "flac" | "wavpack" | "opus";
/** `sampleRate` is there when a codec has only one. */
export const CODECS: Record<Format, { extension: string; mediaType: string; bitDepths: (16 | 24 | 32)[]; lossless: boolean; sampleRate?: number }> = {
  flac: { extension: "flac", mediaType: "audio/flac", bitDepths: [16, 24], lossless: true },
  wavpack: { extension: "wv", mediaType: "audio/x-wavpack", bitDepths: [16, 24, 32], lossless: true },
  opus: { extension: "opus", mediaType: "audio/ogg", bitDepths: [32], lossless: false, sampleRate: 48000 },
};

/** Every module has these. `codec.h` describes them. */
interface Exports {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  encode_start(rate: number, channels: number, bits: number, frames: number, title: number, bitrate: number): number;
  encode(at: number, frames: number): number;
  encode_end(): number;
  decode_start(): number;
  decode(): number;
  decoded(): number;
}
interface Page { put: (at: number, n: number, place: number) => void; get: (at: number, n: number) => number; place: () => number; size: () => number; go: (at: number) => void }
const start = (module: WebAssembly.Module, page: Partial<Page>) =>
  new WebAssembly.Instance(module, { math: Math as unknown as WebAssembly.ModuleImports, page: { put() {}, get: () => 0, place: () => 0, size: () => 0, go() {}, ...page } }).exports as unknown as Exports;
function room(x: Exports, size: number) { const at = x.alloc(size); if (!at) throw new RangeError("the codec has no memory left"); return at; }
const PART = 4096;

/** Writes one file in the format of the module. */
export class Encoder {
  readonly #x: Exports; readonly #at: number; readonly #channels: number; readonly #float: boolean; #left: number;
  constructor(module: WebAssembly.Module, { sampleRate, channels, bitDepth, frames, title = "", bitrate = 0 }: EncoderOptions, put: Put) {
    const x: Exports = this.#x = start(module, { put: (at, n, place) => put(new Uint8Array(x.memory.buffer as ArrayBuffer, at, n).slice(), place) });
    this.#channels = channels; this.#left = frames; this.#float = bitDepth === 32;
    const name = new TextEncoder().encode(`${title}\0`), at = room(x, name.length);
    new Uint8Array(x.memory.buffer, at, name.length).set(name);
    if (!x.encode_start(sampleRate, channels, bitDepth, frames, at, bitrate)) throw new RangeError(`the codec cannot write ${channels} channels, ${sampleRate} Hz, ${bitDepth} bits`);
    this.#at = room(x, 4 * PART * channels);
  }
  encode(samples: Samples) {
    const frames = samples.length / this.#channels, step = PART * this.#channels;
    if (samples instanceof Float32Array !== this.#float) throw new TypeError(`the samples must be a ${this.#float ? "Float32Array" : "Int32Array"}`);
    if (!Number.isInteger(frames) || frames > this.#left) throw new RangeError("the length differs from what was promised");
    this.#left -= frames;
    for (let i = 0; i < samples.length; i += step) {
      const part = samples.subarray(i, i + step);
      new (this.#float ? Float32Array : Int32Array)(this.#x.memory.buffer, this.#at, part.length).set(part);
      if (!this.#x.encode(this.#at, part.length / this.#channels)) throw new Error("the codec failed to encode");
    }
  }
  end() {
    if (this.#left) throw new RangeError("the length differs from what was promised");
    if (!this.#x.encode_end()) throw new Error("the codec failed to end the file");
  }
}

/** Reads one file in the format of the module. Throws when the file has another one. */
export class Decoder {
  readonly info: Info; readonly #x: Exports; #ended = false;
  constructor(module: WebAssembly.Module, file: Uint8Array) {
    let place = 0;
    const x: Exports = this.#x = start(module, {
      get(at, n) { const part = file.subarray(place, place + n); new Uint8Array(x.memory.buffer, at, part.length).set(part); place += part.length; return part.length; },
      place: () => place, size: () => file.length, go(at) { place = Math.max(0, Math.min(file.length, at)); },
    });
    const at = x.decode_start();
    if (!at) throw new Error("the codec cannot read this file");
    const [sampleRate, channels, bitDepth, float, frames] = new Float64Array(x.memory.buffer, at, 5);
    this.info = { sampleRate, channels, bitDepth, float: !!float, frames };
  }
  /** The next samples, or null at the end. Throws when the file is broken. */
  read(): Samples | null {
    if (this.#ended) return null;
    const n = this.#x.decode();
    if (n < 0) throw new Error("the file is broken");
    if (!n) { this.#ended = true; return null; }
    return new (this.info.float ? Float32Array : Int32Array)(this.#x.memory.buffer as ArrayBuffer, this.#x.decoded(), n * this.info.channels).slice();
  }
}
