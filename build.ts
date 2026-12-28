// Builds dist/<name>.wasm. The C libraries of their authors stay as they are, with a small part of a C library below them.
import { execFile } from "node:child_process";
import { mkdir, readdir } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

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

const [cc, ld] = await Promise.all([clang(), linker()]), out = path.join(here, "dist");
await mkdir(out, { recursive: true });
const jobs: (() => Promise<unknown>)[] = [], links: (() => Promise<unknown>)[] = [];
for (const [name, { sources, flags }] of Object.entries(CODECS)) {
  const cwd = path.join(here, name), objects = path.join(out, `../build/${name}`);
  await mkdir(objects, { recursive: true });
  const files = ["codec.c", "../libc/libc.c", ...(await Promise.all(sources.map(async (d) => (await readdir(path.join(cwd, d))).filter((f) => f.endsWith(".c")).map((f) => `${d}/${f}`)))).flat()];
  const made = files.map((f) => path.join(objects, `${f.replace(/\W/g, "_")}.o`));
  files.forEach((f, i) => jobs.push(() => run(cc, ["--target=wasm32-unknown-unknown", "-nostdlibinc", "-I../libc", ...flags, "-O3", "-msimd128", "-mbulk-memory", "-fno-math-errno", "-ffunction-sections", "-fdata-sections", "-fvisibility=hidden", "-w", "-c", f, "-o", made[i]], { cwd })));
  links.push(() => run(ld, ["--no-entry", "--gc-sections", "--error-limit=0", "--strip-all", "-z", "stack-size=1048576", ...made, "-o", path.join(out, `${name}.wasm`)]));
}
const next = jobs.values();
await Promise.all(Array.from({ length: availableParallelism() }, async () => { for (const job of next) await job(); }));
await Promise.all(links.map((l) => l()));
