// What is taken from others has the licenses that `LICENSE` gives.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)), CODECS = ["flac", "wavpack", "opus"], read = (file: string) => readFileSync(path.join(root, file), "latin1");
/** The releases of the libraries also hold programs with licenses that ask for more, such as those of `flac`. */
const COPYLEFT = /\b[AL]?GPL|\bMPL\b|GNU\s+(Affero|Lesser|Library|General)|Free Software Foundation|Mozilla Public/;

test("no file has a copyleft license", () => {
  const files = [...CODECS, "libc"].flatMap((folder) => readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(root, path.join(f.parentPath, f.name))));
  assert(files.length > 100);
  assert.deepEqual(files.filter((f) => COPYLEFT.test(read(f))), []);
});

test("every module carries its licenses", () => {
  const plain = (s: string) => s.replace(/\s+/g, " ").trim(), { license } = JSON.parse(read("package.json")) as { license: string };
  for (const codec of CODECS) {
    const module = new WebAssembly.Module(readFileSync(path.join(root, `dist/${codec}.wasm`))), of = (name: string) => WebAssembly.Module.customSections(module, name).map((b) => new TextDecoder().decode(b));
    assert.deepEqual(of("licenses"), [license]);
    const [text, ...more] = of("license-text"); assert.equal(more.length, 0);
    for (const part of [read("LICENSE").split(/^-{20,}$/m)[0], ...CODECS.filter((c) => c === codec).map((c) => read(`${c}/COPYING`))]) assert(plain(text).includes(plain(part)), codec);
    for (const other of CODECS) assert.equal(text.includes(`(${other}.wasm)`), other === codec);
  }
});

test("LICENSE has the text of every library", () => {
  const plain = (s: string) => s.replace(/\s+/g, " ").trim(), all = plain(read("LICENSE"));
  for (const codec of CODECS) assert(all.includes(plain(read(`${codec}/COPYING`))), codec);
});
