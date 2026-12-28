// Builds dist/<name>.wasm. The C libraries of their authors stay as they are, with a small part of a C library below them.
import { execFile } from "node:child_process";
import { appendFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { INFO } from "./codec.ts";

const here = import.meta.dirname, run = promisify(execFile);
const CODECS: Record<string, { sources: string[]; flags: string[] }> = {
  flac: { sources: ["src"], flags: ["-Iinclude", "-DFLAC__NO_DLL", "-DFLAC__NO_ASM", "-DFLAC__HAS_OGG=0", "-DHAVE_LROUND=0", '-DPACKAGE_VERSION="1.5.0"', "-DHAVE_FSEEKO", "-DHAVE_STDINT_H", "-DHAVE_BSWAP32", "-DHAVE_BSWAP16", "-DCPU_IS_LITTLE_ENDIAN=1", "-DCPU_IS_BIG_ENDIAN=0", "-DWORDS_BIGENDIAN=0", "-DENABLE_64_BIT_WORDS=1", "-DNDEBUG"] },
  wavpack: { sources: ["src"], flags: ["-Iinclude", "-Isrc"] },
  opus: { sources: ["src", "celt", "silk", "silk/float"], flags: ["-Iinclude", "-Icelt", "-Isilk", "-Isilk/float", "-Isrc", "-DOPUS_BUILD", "-DUSE_ALLOCA=0", "-DVAR_ARRAYS", "-DHAVE_LRINT", "-DHAVE_LRINTF", "-DNDEBUG"] },
};

/** Clang of the PATH, or the first named one that knows WebAssembly. Apple's does not. */
async function clang() {
  for (const c of [process.env.WASM_CLANG, "clang", "/opt/homebrew/opt/llvm/bin/clang", "/usr/local/opt/llvm/bin/clang"]) if (c && await run(c, ["--print-targets"]).then(({ stdout }) => /\bwasm32\b/.test(stdout), () => false)) return c;
  throw new Error("The codecs need a clang that knows wasm32. Install LLVM, or name its clang in WASM_CLANG.");
}
async function linker() {
  for (const l of [process.env.WASM_LD, "wasm-ld", "/opt/homebrew/opt/lld/bin/wasm-ld", "/usr/local/opt/lld/bin/wasm-ld"]) if (l && await run(l, ["--version"]).then(() => true, () => false)) return l;
  throw new Error("The codecs need wasm-ld. Install LLD, or name it in WASM_LD.");
}

/** A custom section, which a module carries without running it. */
function section(name: string, text: string) {
  const size = (n: number) => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return Buffer.from(out); };
  const title = Buffer.from(name), body = Buffer.concat([size(title.length), title, Buffer.from(text)]);
  return Buffer.concat([Buffer.from([0]), size(body.length), body]);
}
/** The licenses of one module: the SPDX expression, and the texts of this repository and of its library. */
async function licenses(name: string) {
  const [own, ...others] = (await readFile(path.join(here, "LICENSE"), "utf8")).split(/^-{20,}\n/m), at = others.findIndex((t) => t.includes(`(${name}.wasm)`));
  if (at < 0) throw new Error(`LICENSE has no part for ${name}.wasm`);
  const { license } = JSON.parse(await readFile(path.join(here, "package.json"), "utf8")) as { license: string };
  return Buffer.concat([section("licenses", license), section("license-text", `soraoto_wasm_codecs\n\n${own.trim()}\n\n${others[at].trim()}\n\n${others[at + 1].trim()}\n`)]);
}

const [cc, ld] = await Promise.all([clang(), linker()]), out = path.join(here, "dist");
await mkdir(out, { recursive: true });
const jobs: (() => Promise<unknown>)[] = [], links: (() => Promise<unknown>)[] = [];
for (const [name, { sources, flags }] of Object.entries(CODECS)) {
  const cwd = path.join(here, name), objects = path.join(out, `../build/${name}`);
  await mkdir(objects, { recursive: true });
  const files = ["codec.c", "../libc/libc.c", ...(await Promise.all(sources.map(async (d) => (await readdir(path.join(cwd, d))).filter((f) => f.endsWith(".c")).map((f) => `${d}/${f}`)))).flat()];
  const made = files.map((f) => path.join(objects, `${f.replace(/\W/g, "_")}.o`));
  files.forEach((f, i) => jobs.push(() => run(cc, ["--target=wasm32-unknown-unknown", "-nostdlibinc", "-I../libc", ...flags, "-O3", "-msimd128", "-mbulk-memory", "-fno-math-errno", "-ffunction-sections", "-fdata-sections", "-fvisibility=hidden", "-w", "-c", f, "-o", made[i]], { cwd })));
  links.push(async () => { await run(ld, ["--no-entry", "--gc-sections", "--error-limit=0", "--strip-all", "-z", "stack-size=1048576", ...made, "-o", path.join(out, `${name}.wasm`)]); await appendFile(path.join(out, `${name}.wasm`), Buffer.concat([section("codec", JSON.stringify(INFO[name])), await licenses(name)])); await writeFile(path.join(out, `${name}.json`), `${JSON.stringify(INFO[name], null, 2)}\n`); });
}
const next = jobs.values();
await Promise.all(Array.from({ length: availableParallelism() }, async () => { for (const job of next) await job(); }));
await Promise.all(links.map((l) => l()));
