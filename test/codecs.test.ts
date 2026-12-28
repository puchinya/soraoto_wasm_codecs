import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CODECS, Decoder, Encoder, type EncoderOptions, type Format, type Samples } from "../src/index.ts";

const FORMATS = Object.keys(CODECS) as Format[], modules = Object.fromEntries(FORMATS.map((f) => [f, new WebAssembly.Module(readFileSync(new URL(`../dist/${f}.wasm`, import.meta.url)))])) as Record<Format, WebAssembly.Module>;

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
  const parts: [Uint8Array, number][] = [], e = new Encoder(modules[format], options, (b, at) => parts.push([b, at]));
  for (let i = 0; i < samples.length; i += step * options.channels) e.encode(samples.subarray(i, i + step * options.channels));
  e.end();
  const file = new Uint8Array(Math.max(...parts.map(([b, at]) => at + b.length)));
  for (const [b, at] of parts) file.set(b, at);
  return file;
}
function read(format: Format, file: Uint8Array) {
  const d = new Decoder(modules[format], file), parts: Samples[] = [];
  for (let p; (p = d.read());) parts.push(p);
  const all = new (d.info.float ? Float32Array : Int32Array)(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  return { info: d.info, samples: all as Samples };
}
const same = (a: Samples, b: Samples) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

test("all modules have the same interface", () => {
  const names = (m: WebAssembly.Module) => WebAssembly.Module.exports(m).map((e) => `${e.kind} ${e.name}`).sort();
  for (const f of FORMATS) { assert.deepEqual(names(modules[f]), names(modules.flac)); assert.ok(WebAssembly.Module.imports(modules[f]).every((i) => ["page", "math"].includes(i.module))); }
});

test("the modules have what the specification names", () => {
  const spec = readFileSync(new URL("../docs/specs/codec-interface.md", import.meta.url), "utf8"), named = (heading: string) => [...spec.split(`${heading}\n`)[1].split(/^#/m)[0].matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]).sort();
  const own = named("## モジュールが提供するもの"), page = named("### `page`"), math = named("### `math`");
  const used = { page: new Set<string>(), math: new Set<string>() };
  for (const f of FORMATS) {
    assert.deepEqual(WebAssembly.Module.exports(modules[f]).map((e) => e.name).sort(), own);
    for (const i of WebAssembly.Module.imports(modules[f])) used[i.module as "page"].add(i.name);
  }
  assert.deepEqual([...used.page].sort(), page); for (const name of used.math) assert.ok(math.includes(name), name);
});

test("lossless files give the same samples", () => {
  for (const format of FORMATS.filter((f) => CODECS[f].lossless)) for (const bitDepth of CODECS[format].bitDepths) for (const channels of [1, 2]) for (const [sampleRate, frames] of [[44100, 30000], [192000, 70001], [48000, 1], [8000, 4096]]) {
    const options = { sampleRate, channels, bitDepth, frames, title: "曲" }, samples = sound(options), file = write(format, options, samples), back = read(format, file);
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
    const options = { sampleRate: 48000, channels, bitDepth: 32 as const, frames, title: "t", bitrate: 160000 }, samples = new Float32Array(frames * channels);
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
  assert.throws(() => new Encoder(modules.flac, { ...options, bitDepth: 32 }, () => {}), RangeError);
  assert.throws(() => new Encoder(modules.opus, { ...options, bitDepth: 32, sampleRate: 44100 }, () => {}), RangeError);
  const e = new Encoder(modules.flac, options, () => {});
  assert.throws(() => e.encode(new Float32Array(2)), TypeError); assert.throws(() => e.encode(new Int32Array(22)), RangeError); assert.throws(() => e.end(), RangeError);
  for (const f of FORMATS) {
    assert.throws(() => new Decoder(modules[f], new Uint8Array(0)), f); assert.throws(() => new Decoder(modules[f], new Uint8Array(5000).fill(7)), f);
    const own = { ...options, frames: 48000, bitDepth: CODECS[f].bitDepths.at(-1)! }, file = write(f, own, sound(own));
    for (const other of FORMATS) if (other !== f) assert.throws(() => new Decoder(modules[other], file), `${other} read ${f}`);
    const broken = file.slice(); broken[file.length >> 1] ^= 255;
    assert.throws(() => read(f, broken), `broken ${f}`);
    assert.throws(() => read(f, file.slice(0, file.length * 0.7)), `${f} without its end`);
    for (const bitDepth of [8, 16, 24, 32]) if (!CODECS[f].bitDepths.includes(bitDepth as 16)) assert.throws(() => new Encoder(modules[f], { ...own, bitDepth: bitDepth as 16 }, () => {}), RangeError, `${f} ${bitDepth}`);
  }
});

/** The programs of the authors, where they are installed. CI has them. */
const has = (name: string) => { try { execFileSync("which", [name]); return true; } catch { return false; } };
for (const [format, program, check] of [["flac", "flac", ["-t", "-s", "-w"]], ["wavpack", "wvunpack", ["-v", "-q"]], ["opus", "opusinfo", []]] as const) test(`${program} accepts the files`, { skip: !process.env.CI && !has(program) }, () => {
  const folder = mkdtempSync(path.join(tmpdir(), "codecs-"));
  for (const bitDepth of CODECS[format].bitDepths) {
    const options = { sampleRate: 48000, channels: 2, bitDepth, frames: 100000, title: "曲" }, file = path.join(folder, `${bitDepth}.${CODECS[format].extension}`);
    writeFileSync(file, write(format, options, sound(options)));
    const said = execFileSync(program, [...check, file], { encoding: "utf8" });
    if (format === "opus") { assert.match(said, /TITLE=曲/); assert.doesNotMatch(said, /WARNING/); }
  }
});
