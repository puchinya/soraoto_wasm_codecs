import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Codec, Decoder, Encoder, PacketDecoder, type EncoderOptions, type Samples, infoOf } from "../src/index.ts";

type Format = "flac" | "wavpack" | "opus";
const FORMATS: Format[] = ["flac", "wavpack", "opus"], modules = Object.fromEntries(FORMATS.map((f) => [f, new WebAssembly.Module(readFileSync(new URL(`../dist/${f}.wasm`, import.meta.url)))])) as Record<Format, WebAssembly.Module>;
const codecs = Object.fromEntries(FORMATS.map((f) => [f, new Codec(modules[f])])) as Record<Format, Codec>, CODECS = Object.fromEntries(FORMATS.map((f) => [f, codecs[f].info])) as Record<Format, Codec["info"]>;

/** Tones, noise, silence and the largest values. */
function sound({ channels, bitDepth, frames, sampleRate }: EncoderOptions): Samples {
  const float = bitDepth === 32, out = new (float ? Float32Array : Int32Array)(frames * channels), full = 2 ** (bitDepth - 1);
  let seed = 1;
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    seed = Math.imul(seed, 1103515245) + 12345 | 0;
    const x = i < frames / 8 ? 0 : i % 5000 === 0 ? 1 : i % 5000 === 1 ? -1 : 0.6 * Math.sin(2 * Math.PI * 440 * (c + 1) * i / sampleRate) + 0.05 * seed / 2 ** 31;
    out[i * channels + c] = float ? x : Math.max(-full, Math.min(full - 1, Math.round(x * full)));
  }
  return out;
}
function write(format: Format, options: EncoderOptions, samples: Samples, step = 1000) {
  const parts: [Uint8Array, number][] = [], e = new Encoder(codecs[format], options, (b, at) => parts.push([b, at]));
  for (let i = 0; i < samples.length; i += step * options.channels) e.encode(samples.subarray(i, i + step * options.channels));
  e.end(); e.close();
  const file = new Uint8Array(Math.max(...parts.map(([b, at]) => at + b.length)));
  for (const [b, at] of parts) file.set(b, at);
  return file;
}
function read(format: Format, file: Uint8Array) {
  const d = new Decoder(codecs[format], file), parts: Samples[] = [];
  try { for (let p; (p = d.read());) parts.push(p); } finally { d.close(); }
  const all = new (d.info.float ? Float32Array : Int32Array)(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  return { info: d.info, samples: all as Samples };
}
const same = (a: Samples, b: Samples) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

test("all modules have the same interface", () => {
  const names = (m: WebAssembly.Module) => WebAssembly.Module.exports(m).filter((e) => !e.name.startsWith("packets_")).map((e) => `${e.kind} ${e.name}`).sort();
  for (const f of FORMATS) { assert.deepEqual(names(modules[f]), names(modules.flac)); assert.ok(WebAssembly.Module.imports(modules[f]).every((i) => ["page", "math"].includes(i.module))); }
});

test("the modules have what the specification names", () => {
  const spec = readFileSync(new URL("../docs/specs/codec-interface.md", import.meta.url), "utf8"), named = (heading: string) => [...spec.split(`${heading}\n`)[1].split(/^#/m)[0].matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]).sort();
  const own = named("## モジュールが提供するもの"), packets = named("## パケットの読み取り(Opusだけ)"), page = named("### `page`"), math = named("### `math`");
  const used = { page: new Set<string>(), math: new Set<string>() };
  for (const f of FORMATS) {
    assert.deepEqual(WebAssembly.Module.exports(modules[f]).map((e) => e.name).sort(), f === "opus" ? [...own, ...packets].sort() : own);
    for (const i of WebAssembly.Module.imports(modules[f])) used[i.module as "page"].add(i.name);
  }
  assert.deepEqual([...used.page].sort(), page); for (const name of used.math) assert.ok(math.includes(name), name);
});

test("every module says what it can do", () => {
  const spec = readFileSync(new URL("../docs/specs/codec-interface.md", import.meta.url), "utf8");
  for (const f of FORMATS) assert.deepEqual(infoOf(modules[f]), JSON.parse(readFileSync(new URL(`../dist/${f}.json`, import.meta.url), "utf8")));
  assert.deepEqual(JSON.parse(/```json\n([^]*?)```/.exec(spec)![1]), infoOf(modules.flac));
  for (const name of infoOf(modules.flac).tags) assert.ok(spec.includes(`| \`${name}\` |`), name);
  // The ends of the ranges work, and what is not in the list of depths does not.
  for (const f of FORMATS) { const { sampleRate, channels, bitDepths } = infoOf(modules[f]); for (const r of [sampleRate.min, sampleRate.max]) for (const c of [channels.min, channels.max]) for (const bitDepth of bitDepths) { const options = { sampleRate: r, channels: c, bitDepth, frames: 3000 }; assert.equal(read(f, write(f, options, sound(options))).info.frames, 3000); } }
  const range = infoOf(modules.opus).bitrate!, options = { sampleRate: 48000, channels: 2, bitDepth: 32 as const, frames: 48000 };
  assert.ok(write("opus", { ...options, bitrate: range.max }, sound(options)).length > 5 * write("opus", { ...options, bitrate: range.min }, sound(options)).length);
  // Opus works in other ways at low rates.
  for (const bitrate of [range.min, 8000, 12000, 16000, 20000, 24000, 32000, 48000, 64000, 96000, 128000, 160000, 256000, range.max]) for (const channels of [1, 2]) { const own = { ...options, channels, bitrate }; assert.equal(read("opus", write("opus", own, sound(own))).samples.length, 48000 * channels, `${bitrate}`); }
  assert.throws(() => new Codec(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))), TypeError);
});

test("lossless files give the same samples", () => {
  for (const format of FORMATS.filter((f) => CODECS[f].lossless)) for (const bitDepth of CODECS[format].bitDepths) for (const channels of [1, 2]) for (const [sampleRate, frames] of [[44100, 30000], [192000, 70001], [48000, 1], [8000, 4096]]) {
    const options = { sampleRate, channels, bitDepth, frames, tags: { TITLE: "曲" } }, samples = sound(options), file = write(format, options, samples), back = read(format, file);
    assert.deepEqual(back.info, { sampleRate, channels, bitDepth, float: bitDepth === 32, frames }, `${format} ${bitDepth}`);
    assert.ok(same(back.samples, samples), `${format} ${JSON.stringify(options)}`);
  }
});

test("floats above full scale survive in WavPack", () => {
  const samples = new Float32Array([1.5, -3.25, 1e-30, -0, 0.1, 2 ** 20]), options = { sampleRate: 48000, channels: 2, bitDepth: 32 as const, frames: 3 };
  assert.ok(same(read("wavpack", write("wavpack", options, samples)).samples, samples));
});

test("Opus keeps the length, the place and the level", () => {
  for (const channels of [1, 2]) for (const frames of [1, 959, 960, 48000, 150001]) {
    const options = { sampleRate: 48000, channels, bitDepth: 32 as const, frames, tags: { TITLE: "t" }, bitrate: 160000 }, samples = new Float32Array(frames * channels);
    for (let i = 0; i < samples.length; i++) samples[i] = 0.5 * Math.sin(2 * Math.PI * 440 * Math.floor(i / channels) / 48000);
    const back = read("opus", write("opus", options, samples, 777));
    assert.equal(back.info.frames, frames); assert.equal(back.samples.length, samples.length);
    if (frames < 48000) continue;
    let error = 0, power = 0;
    for (let i = 0; i < samples.length; i++) { error += (samples[i] - back.samples[i]) ** 2; power += samples[i] ** 2; }
    assert.ok(error / power < 0.01, `${channels} channels, ${frames} frames: ${error / power}`);
  }
});

test("what cannot be done is an error", () => {
  const options = { sampleRate: 48000, channels: 2, bitDepth: 24 as const, frames: 10 };
  assert.throws(() => new Encoder(codecs.flac, { ...options, bitDepth: 32 }, () => {}), RangeError);
  assert.throws(() => new Encoder(codecs.opus, { ...options, bitDepth: 32, sampleRate: 44100 }, () => {}), RangeError);
  const e = new Encoder(codecs.flac, options, () => {});
  assert.throws(() => e.encode(new Float32Array(2)), TypeError); assert.throws(() => e.encode(new Int32Array(22)), RangeError); assert.throws(() => e.end(), RangeError);
  for (const f of FORMATS) {
    assert.throws(() => new Decoder(codecs[f], new Uint8Array(0)), f); assert.throws(() => new Decoder(codecs[f], new Uint8Array(5000).fill(7)), f);
    const own = { ...options, frames: 48000, bitDepth: CODECS[f].bitDepths.at(-1)! }, file = write(f, own, sound(own));
    for (const other of FORMATS) if (other !== f) assert.throws(() => new Decoder(codecs[other], file), `${other} read ${f}`);
    const broken = file.slice(); broken[file.length >> 1] ^= 255;
    assert.throws(() => read(f, broken), `broken ${f}`);
    assert.throws(() => read(f, file.slice(0, file.length * 0.7)), `${f} without its end`);
    for (const bitDepth of [8, 16, 24, 32]) if (!CODECS[f].bitDepths.includes(bitDepth as 16)) assert.throws(() => new Encoder(codecs[f], { ...own, bitDepth: bitDepth as 16 }, () => {}), RangeError, `${f} ${bitDepth}`);
  }
});

/** Every tag that the codecs promise. */
const TAGS = { TITLE: "曲", ARTIST: "作者 😀", ALBUM: "Album", COMPOSER: "作曲者", GENRE: "Jazz", DATE: "2026", TRACKNUMBER: "3", COPYRIGHT: "© 2026", COMMENT: "1行目\n2行目" };
test("tags", () => {
  const own: Record<string, string> = { TITLE: "Title", ARTIST: "Artist", ALBUM: "Album", COMPOSER: "Composer", GENRE: "Genre", DATE: "Year", TRACKNUMBER: "Track", COPYRIGHT: "Copyright", COMMENT: "Comment", MOOD: "MOOD" };
  for (const f of FORMATS) {
    const options = { sampleRate: 48000, channels: 2, bitDepth: CODECS[f].bitDepths[0], frames: 5000 }, samples = sound(options), make = (tags: Record<string, string>) => write(f, { ...options, tags }, samples);
    assert.deepEqual(CODECS[f].tags, Object.keys(TAGS));
    const file = Buffer.from(make({ ...TAGS, MOOD: "Blue", ISRC: "" }));
    for (const [name, value] of Object.entries({ ...TAGS, MOOD: "Blue" })) {
      const text = Buffer.from(f === "wavpack" ? `${own[name]}\0${value}` : `${name}=${value}`), at = file.indexOf(text), size = Buffer.alloc(4);
      size.writeUInt32LE(f === "wavpack" ? Buffer.byteLength(value) : text.length);
      assert.ok(at > 0 && file.subarray(at - (f === "wavpack" ? 8 : 4)).subarray(0, 4).equals(size), `${f} ${name}`);
    }
    assert.ok(!file.includes("ISRC")); assert.ok(same(read(f, file).samples, read(f, make({})).samples));
    for (const wrong of [{ "A=B": "x" }, { A: "x" }, { "題名": "x" }, { TITLE: "a", title: "b" }, { TAG: "x" }, { TITLE: "a\0b" }, { TITLE: "x".repeat(60000) }] as Record<string, string>[]) assert.throws(() => make(wrong), RangeError, `${f} ${JSON.stringify(wrong).slice(0, 40)}`);
    assert.ok(make({ TITLE: "題".repeat(19000) }).length > 57000);
  }
});

test("texts are UTF-8 with their size", () => {
  for (const f of FORMATS) {
    const files: number[] = [], x = new WebAssembly.Instance(modules[f], { math: Math as unknown as WebAssembly.ModuleImports, page: { put: (file: number) => files.push(file), get: () => 0, place: () => 0, size: () => 0, go() {} } }).exports as Record<string, (...n: number[]) => number> & { memory: WebAssembly.Memory };
    const can = (bytes: number[]) => {
      const at = x.alloc(100), text = Buffer.from(x.memory.buffer, at, 100);
      text.fill(255); text.write("TITLE", 16); text.set(bytes, 40); [at + 16, 5, at + 40, bytes.length].forEach((n, i) => text.writeUInt32LE(n, 4 * i));
      const e = x.encoder_new(7, 48000, 2, CODECS[f].bitDepths[0], 10, 0, at, 1);
      x.encoder_delete(e); x.release(at);
      return e !== 0;
    };
    // What follows the text is not a zero, so nothing may look for one.
    for (const good of [[0x41], [0xe6, 0x9b, 0xb2], [0xf0, 0x9f, 0x98, 0x80], [0xc2, 0xa9]]) assert.ok(can(good), `${f} ${good}`);
    for (const bad of [[0xff], [0xe6, 0x9b], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0x83, 0x65], [0x41, 0]]) assert.ok(!can(bad), `${f} ${bad}`);
    assert.ok(files.every((n) => n === 7));
  }
});

test("many files at the same time", () => {
  for (const f of FORMATS) {
    const codec = new Codec(modules[f]), all = Array.from({ length: 6 }, (_, k) => { const options = { sampleRate: CODECS[f].sampleRate.max === 48000 ? 48000 : 44100 + k, channels: 1 + k % 2, bitDepth: CODECS[f].bitDepths[k % CODECS[f].bitDepths.length], frames: 20000 + 777 * k, tags: { TITLE: `n${k}` } }; return { options, samples: sound(options).map((x) => x / (k + 1)) as Samples }; });
    const alone = all.map(({ options, samples }) => write(f, options, samples, 1000));
    const parts = all.map(() => [] as [Uint8Array, number][]), writers = all.map(({ options }, k) => new Encoder(codec, options, (b, at) => parts[k].push([b, at])));
    for (let i = 0; i < 30000; i += 1000) all.forEach(({ options: { channels, frames }, samples }, k) => { if (i < frames) writers[k].encode(samples.subarray(i * channels, (i + 1000) * channels)); });
    writers.forEach((w) => { w.end(); w.close(); });
    const files = parts.map((p) => { const file = new Uint8Array(Math.max(...p.map(([b, at]) => at + b.length))); for (const [b, at] of p) file.set(b, at); return file; });
    files.forEach((file, k) => assert.ok(Buffer.from(file).equals(Buffer.from(alone[k])), `${f} ${k}`));
    const readers = files.map((file) => new Decoder(codec, file)), heard = files.map(() => [] as Samples[]);
    for (let going = true; going;) { going = false; readers.forEach((d, k) => { const p = d.read(); if (p) { heard[k].push(p); going = true; } }); }
    readers.forEach((d) => d.close());
    heard.forEach((parts, k) => { const own = read(f, files[k]).samples; let at = 0; for (const p of parts) { assert.ok(same(p, own.slice(at, at + p.length) as Samples), `${f} ${k}`); at += p.length; } assert.equal(at, own.length); });
  }
});

/** The packets of an Ogg file, without its two heads, and the delay of the encoder. */
function packetsOf(file: Uint8Array) {
  const list: number[][] = [[]];
  for (let p = 0; p < file.length;) { const laces = file[p + 26]; let at = p + 27 + laces; for (let i = 0; i < laces; i++) { const n = file[p + 27 + i]; list.at(-1)!.push(...file.subarray(at, at + n)); at += n; if (n < 255) list.push([]); } p = at; }
  const [head, , ...packets] = list.slice(0, -1).map((b) => Uint8Array.from(b));
  return { packets, skip: head[10] | head[11] << 8 };
}
test("Opus packets without a file give the sound of the file", () => {
  for (const channels of [1, 2]) {
    const options = { sampleRate: 48000, channels, bitDepth: 32 as const, frames: 30000, bitrate: 96000 }, file = write("opus", options, sound(options)), { packets, skip } = packetsOf(file), whole = read("opus", file).samples, codec = new Codec(modules.opus);
    // Two at the same time do not disturb each other.
    const a = new PacketDecoder(codec, channels), b = new PacketDecoder(codec, channels), parts = packets.map((p, i) => { if (i % 3 === 0) b.decode(p); return a.decode(p); }), all = Float32Array.from(parts.flatMap((p) => [...p]));
    assert.ok(parts.every((p) => p.length === 960 * channels));
    assert.ok(same(all.slice(skip * channels, skip * channels + whole.length), whole));
    assert.throws(() => a.decode(new Uint8Array(0)), /broken/); assert.throws(() => a.decode(Uint8Array.of(255, 255)), /broken/);
    a.close(); a.close(); b.close(); assert.throws(() => a.decode(packets[0]), /closed/);
    const size = () => codec.memory.byteLength, before = size(); for (let i = 0; i < 40; i++) { const p = new PacketDecoder(codec, channels); p.decode(packets[0]); p.close(); } assert.equal(size(), before);
  }
  assert.throws(() => new PacketDecoder(codecs.opus, 3), RangeError); assert.throws(() => new PacketDecoder(codecs.flac, 1), TypeError);
});

test("closed files give their memory back", () => {
  for (const f of FORMATS) {
    let sizes: number[] = [];
    const codec = new Codec(modules[f]), options = { sampleRate: 48000, channels: 2, bitDepth: CODECS[f].bitDepths[0], frames: 20000, tags: TAGS }, samples = sound(options), file = write(f, options, samples);
    for (let i = 0; i < 40; i++) {
      const calls: number[] = [], e = new Encoder(codec, options, () => calls.push(1));
      e.encode(samples.subarray(0, 20000)); const before = calls.length;
      if (i % 2) { e.encode(samples.subarray(20000)); e.end(); e.close(); } else { e.close(); assert.equal(calls.length, before, "giving up writes nothing"); assert.throws(() => e.encode(samples)); }
      e.close();
      const d = new Decoder(codec, file); if (i % 3) d.read(); if (i % 3 > 1) while (d.read()); d.close(); d.close(); assert.throws(() => d.read());
      assert.throws(() => new Decoder(codec, file.slice(0, 30))); assert.throws(() => new Encoder(codec, { ...options, channels: 0 }, () => {}));
      sizes.push(codec.memory.byteLength);
    }
    assert.equal(sizes[39], sizes[5], `${f} ${sizes}`);
  }
});

test("an error of the caller comes out, and the others go on", () => {
  for (const f of FORMATS) {
    const codec = codecs[f], options = { sampleRate: 48000, channels: 2, bitDepth: CODECS[f].bitDepths[0], frames: 48000 }, samples = sound(options), full = new Error("the disk is full"); let n = 0;
    assert.throws(() => { const e = new Encoder(codec, options, () => { if (++n === 4) throw full; }); try { e.encode(samples); e.end(); } finally { e.close(); } }, full);
    assert.equal(read(f, write(f, options, samples)).samples.length, samples.length);
  }
});

/** The programs of the authors, where they are installed. CI has them. */
const has = (name: string) => { try { execFileSync("which", [name]); return true; } catch { return false; } };
for (const [format, program, check] of [["flac", "flac", ["-t", "-s", "-w"]], ["wavpack", "wvunpack", ["-v", "-q"]], ["opus", "opusinfo", []]] as const) test(`${program} accepts the files`, { skip: !process.env.CI && !has(program) }, () => {
  const folder = mkdtempSync(path.join(tmpdir(), "codecs-"));
  for (const bitDepth of CODECS[format].bitDepths) {
    const options = { sampleRate: 48000, channels: 2, bitDepth, frames: 100000, tags: TAGS }, file = path.join(folder, `${bitDepth}.${CODECS[format].extension}`);
    writeFileSync(file, write(format, options, sound(options)));
    const said = execFileSync(program, [...check, file], { encoding: "utf8" });
    if (format === "opus") { for (const [name, value] of Object.entries(TAGS)) assert.ok(said.includes(`${name}=${value}`), name); assert.doesNotMatch(said, /WARNING/); }
  }
});
