export interface Range { min: number; max: number }
/** What a codec can write, as its module says in the custom section `codec`. */
export interface CodecInfo {
  /** The version of the functions of the module. */
  interface: number;
  name: string;
  extension: string;
  mediaType: string;
  lossless: boolean;
  /** 32 is floating point. */
  bitDepths: (16 | 24 | 32)[];
  sampleRate: Range;
  channels: Range;
  /** Bits per second, or null when it cannot be chosen. */
  bitrate: Range | null;
  /** Names of tags that are sure to work. */
  tags: string[];
}
/** What is known of a sound before its samples. */
export interface SoundInfo {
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
  bitDepth: 16 | 24 | 32;
  /** The exact length. */
  frames: number;
  /** Bits per second. The codec decides without it. */
  bitrate?: number;
  /** Texts by their names, such as `TITLE` and `ARTIST`. Empty ones are left out. */
  tags?: Record<string, string>;
}
/** Takes bytes of the file that belong at `at`. FLAC writes its head again at the end; everything else comes in order. */
export type Put = (bytes: Uint8Array<ArrayBuffer>, at: number) => void;
/** Interleaved: integers of `bitDepth` bits, or floats when it is 32. */
export type Samples = Int32Array<ArrayBuffer> | Float32Array<ArrayBuffer>;

/** Every module has these. `codec.h` describes them. */
interface Exports {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  release(at: number): void;
  encoder_new(file: number, rate: number, channels: number, bits: number, frames: number, bitrate: number, tags: number, count: number): number;
  encoder_write(encoder: number, samples: number, frames: number): number;
  encoder_end(encoder: number): number;
  encoder_delete(encoder: number): void;
  decoder_new(file: number): number;
  decoder_about(decoder: number): number;
  decoder_read(decoder: number): number;
  decoder_samples(decoder: number): number;
  decoder_delete(decoder: number): void;
  /** Only Opus has these. */
  packets_new?(channels: number): number;
  packets_read?(packets: number, bytes: number, n: number): number;
  packets_samples?(packets: number): number;
  packets_delete?(packets: number): void;
}
interface Page { put(at: number, n: number, place: number): void; get(at: number, n: number): number; place(): number; size(): number; go(at: number): void }

const INTERFACE = 2, PART = 4096;
/** What the module of a codec says of itself, without running it. */
export function infoOf(module: WebAssembly.Module): CodecInfo {
  const [text] = WebAssembly.Module.customSections(module, "codec");
  if (!text) throw new TypeError("this module is not a codec");
  return JSON.parse(new TextDecoder().decode(text)) as CodecInfo;
}

/** One format. It holds any number of encoders and decoders, which share its memory. */
export class Codec {
  readonly info: CodecInfo; readonly #x: Exports; readonly #files = new Map<number, Page>(); #last = 0; #failure: { error: unknown } | undefined; #dead = false;
  constructor(module: WebAssembly.Module) {
    this.info = infoOf(module);
    if (this.info.interface !== INTERFACE) throw new TypeError(`this module has version ${this.info.interface} of the interface, not ${INTERFACE}`);
    // An exception must not pass through the module, so it waits until the module has returned.
    const page = (name: keyof Page) => (file: number, ...rest: number[]) => {
      if (this.#failure) return 0;
      try { return (this.#files.get(file)![name] as (...rest: number[]) => number | void)(...rest) ?? 0; } catch (error) { this.#failure = { error }; return 0; }
    };
    this.#x = new WebAssembly.Instance(module, { math: Math as unknown as WebAssembly.ModuleImports, page: { put: page("put"), get: page("get"), place: page("place"), size: page("size"), go: page("go") } }).exports as unknown as Exports;
  }
  /** @internal */
  open(page: Page) { this.#files.set(++this.#last, page); return this.#last; }
  /** @internal */
  forget(file: number) { this.#files.delete(file); }
  /** Runs a part of the module. After a trap nothing of it can be trusted. @internal */
  run<T>(f: (x: Exports) => T): T {
    if (this.#dead) throw new Error("the codec has crashed before");
    let out: T;
    try { out = f(this.#x); } catch (e) { if (e instanceof WebAssembly.RuntimeError) this.#dead = true; throw e; }
    const failure = this.#failure as { error: unknown } | undefined;
    this.#failure = undefined;
    if (failure) throw failure.error;
    return out;
  }
  /** Memory for `size` bytes. @internal */
  room(size: number) { const at = this.run((x) => x.alloc(size)); if (!at) throw new RangeError("the codec has no memory left"); return at; }
  /** The memory moves when it grows, so nobody may keep this. @internal */
  get memory() { return this.#x.memory.buffer as ArrayBuffer; }
  /** @internal */
  get crashed() { return this.#dead; }
}

/** Writes one file. `close` it at the end, or at any time to give up. */
export class Encoder {
  readonly #codec: Codec; readonly #file: number; readonly #channels: number; readonly #float: boolean; #left: number; #encoder = 0; #at = 0; #over = false;
  constructor(codec: Codec, { sampleRate, channels, bitDepth, frames, bitrate = 0, tags = {} }: EncoderOptions, put: Put) {
    this.#codec = codec; this.#channels = channels; this.#left = frames; this.#float = bitDepth === 32;
    const utf8 = new TextEncoder(), texts = Object.entries(tags).filter(([, value]) => value).flat().map((t) => utf8.encode(t)), list = 8 * texts.length;
    this.#file = codec.open({ put: (at, n, place) => put(new Uint8Array(codec.memory, at, n).slice(), place), get: () => 0, place: () => 0, size: () => 0, go() {} });
    let at = 0;
    try {
      at = codec.room(list + texts.reduce((n, t) => n + t.length, 0) || 1);
      let to = at + list;
      const words = new Uint32Array(codec.memory, at, texts.length * 2);
      texts.forEach((t, i) => { words.set([to, t.length], 2 * i); new Uint8Array(codec.memory, to, t.length).set(t); to += t.length; });
      this.#at = codec.room(4 * PART * Math.max(1, channels));
      this.#encoder = codec.run((x) => x.encoder_new(this.#file, sampleRate, channels, bitDepth, frames, bitrate, at, texts.length / 2));
      if (!this.#encoder) throw new RangeError(`${codec.info.name} cannot write ${channels} channels, ${sampleRate} Hz, ${bitDepth} bits and ${frames} frames with these tags`);
    } catch (e) { this.close(); throw e; } finally { if (at && !codec.crashed) codec.run((x) => x.release(at)); }
  }
  #use<T>(f: (x: Exports) => T) { if (this.#over) throw new Error("this file is over"); try { return this.#codec.run(f); } catch (e) { this.#over = true; throw e; } }
  encode(samples: Samples) {
    const frames = samples.length / this.#channels, step = PART * this.#channels;
    if (samples instanceof Float32Array !== this.#float) throw new TypeError(`the samples must be a ${this.#float ? "Float32Array" : "Int32Array"}`);
    if (!Number.isInteger(frames) || frames > this.#left) throw new RangeError("the length differs from what was promised");
    this.#left -= frames;
    for (let i = 0; i < samples.length; i += step) {
      const part = samples.subarray(i, i + step);
      new (this.#float ? Float32Array : Int32Array)(this.#codec.memory, this.#at, part.length).set(part);
      if (!this.#use((x) => x.encoder_write(this.#encoder, this.#at, part.length / this.#channels))) { this.#over = true; throw new Error("the codec failed to encode"); }
    }
  }
  end() {
    if (this.#left) throw new RangeError("the length differs from what was promised");
    const ok = this.#use((x) => x.encoder_end(this.#encoder));
    this.#over = true;
    if (!ok) throw new Error("the codec failed to end the file");
  }
  close() {
    this.#over = true;
    const encoder = this.#encoder, at = this.#at;
    this.#encoder = this.#at = 0;
    if (!this.#codec.crashed) this.#codec.run((x) => { x.encoder_delete(encoder); x.release(at); });
    this.#codec.forget(this.#file);
  }
}

/** Reads one file. Throws when it has another format. `close` it at the end. */
export class Decoder {
  readonly info: SoundInfo; readonly #codec: Codec; readonly #file: number; #decoder = 0; #over = false;
  constructor(codec: Codec, file: Uint8Array) {
    let place = 0;
    this.#codec = codec;
    this.#file = codec.open({
      get(at, n) { const part = file.subarray(place, place + n); new Uint8Array(codec.memory, at, part.length).set(part); place += part.length; return part.length; },
      place: () => place, size: () => file.length, go(at) { place = Math.max(0, Math.min(file.length, at)); }, put() {},
    });
    try {
      this.#decoder = codec.run((x) => x.decoder_new(this.#file));
      if (!this.#decoder) throw new Error("the codec cannot read this file");
      const [sampleRate, channels, bitDepth, float, frames] = new Float64Array(codec.memory, codec.run((x) => x.decoder_about(this.#decoder)), 5);
      this.info = { sampleRate, channels, bitDepth, float: !!float, frames };
    } catch (e) { this.close(); throw e; }
  }
  /** The next samples, or null at the end. Throws when the file is broken. */
  read(): Samples | null {
    if (!this.#decoder) throw new Error("this file is closed");
    if (this.#over) return null;
    const n = this.#codec.run((x) => x.decoder_read(this.#decoder));
    if (n < 1) this.#over = true;
    if (n < 0) throw new Error("the file is broken");
    if (!n) return null;
    return new (this.info.float ? Float32Array : Int32Array)(this.#codec.memory, this.#codec.run((x) => x.decoder_samples(this.#decoder)), n * this.info.channels).slice();
  }
  close() {
    const decoder = this.#decoder;
    this.#over = true; this.#decoder = 0;
    if (!this.#codec.crashed) this.#codec.run((x) => x.decoder_delete(decoder));
    this.#codec.forget(this.#file);
  }
}

/** Reads Opus packets that come one by one, without a file around them. The first ones have the delay of their encoder. `close` it at the end. */
export class PacketDecoder {
  readonly #codec: Codec; readonly #channels: number; #packets = 0;
  constructor(codec: Codec, channels: number) {
    this.#codec = codec; this.#channels = channels;
    this.#packets = codec.run((x) => { if (!x.packets_new) throw new TypeError(`${codec.info.name} has no packets`); return x.packets_new(channels); });
    if (!this.#packets) throw new RangeError(`${codec.info.name} cannot read packets of ${channels} channels`);
  }
  /** The interleaved samples of the next packet, at 48 kHz. Throws when it is broken. */
  decode(packet: Uint8Array): Float32Array<ArrayBuffer> {
    if (!this.#packets) throw new Error("this decoder is closed");
    const codec = this.#codec, at = codec.room(packet.length || 1);
    new Uint8Array(codec.memory, at, packet.length).set(packet);
    const n = codec.run((x) => { const n = x.packets_read!(this.#packets, at, packet.length); x.release(at); return n; });
    if (n < 0) throw new Error("the packet is broken");
    return new Float32Array(codec.memory, codec.run((x) => x.packets_samples!(this.#packets)), n * this.#channels).slice();
  }
  close() {
    const packets = this.#packets;
    this.#packets = 0;
    if (packets && !this.#codec.crashed) this.#codec.run((x) => x.packets_delete!(packets));
  }
}
