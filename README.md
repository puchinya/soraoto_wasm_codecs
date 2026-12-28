# soraoto_wasm_codecs

FLAC、WavPack、Opusのエンコーダーとデコーダーを、形式ごとの小さなWebAssemblyにしたもの。ブラウザとNode.jsで動く。[soraoto](https://github.com/puchinya/soraoto_dsl)の書き出しと読み込みのために作った。

どの形式も同じインターフェースで使う。替えるのは、読み込むWASMだけである。

| モジュール | 書き込み | 読み込み | 元のライブラリ |
|---|---|---|---|
| `flac.wasm` | 16、24ビット | 〃 | libFLAC 1.5.0 |
| `wavpack.wasm` | 16、24ビット、32ビット浮動小数点(可逆) | 〃 | WavPack 5.9.0 |
| `opus.wasm` | 48 kHz、浮動小数点。Oggに入れる | 〃 | libopus 1.5.2 |

## 使い方

リリースにあるパッケージを入れる。

```sh
npm install https://github.com/puchinya/soraoto_wasm_codecs/releases/download/v0.1.1/soraoto-wasm-codecs-0.1.1.tgz
```

```ts
import { Decoder, Encoder } from "soraoto-wasm-codecs";

const module = await WebAssembly.compileStreaming(fetch("flac.wasm"));

const encoder = new Encoder(module, { sampleRate: 48000, channels: 2, bitDepth: 24, frames }, (bytes, at) => { /* ファイルのatの位置へ書く */ });
encoder.encode(samples); // 何回に分けてもよい。合計がframesになること
encoder.end();

const decoder = new Decoder(module, file);
decoder.info; // { sampleRate, channels, bitDepth, float, frames }
for (let part; (part = decoder.read()); ) { /* … */ }
```

- サンプルは、チャンネルを交互に並べる。16、24ビットは`Int32Array`、32ビットは`Float32Array`とする。
- `frames`は正確な長さで、エンコードの前に要る。
- FLACは、最後にファイルの先頭をもう一度書く。ほかは順に書く。
- `Encoder`と`Decoder`は、1つで1ファイルを扱う。処理は呼び出したスレッドで行うので、画面のあるページではWorkerで使う。
- できないことと、壊れたファイルは例外になる。
- `CODECS`に、形式ごとの拡張子、メディアタイプ、使えるビット深度がある。

共通のインターフェースの仕様は[`docs/specs/codec-interface.md`](docs/specs/codec-interface.md)にある。Cの宣言は[`codec.h`](codec.h)である。JavaScriptを使わずに、ほかの言語から直接呼んでもよい。

## 作り方

LLVMのclang(`wasm32`に対応したもの)と`wasm-ld`、Node.js 24以上が要る。Xcodeのclangは対応していない。

```sh
npm ci
npm run build
npm test
```

`flac`、`wvunpack`、`opusinfo`があれば、試験はそれぞれの公式のプログラムでもファイルを確かめる。

元のライブラリのファイルを足したり更新したりするときは、`build.ts`で使うものだけを写す。公式のソースには、GPLやLGPLのプログラムも入っているためである。混ざると試験が失敗する。

## 構成

- `docs/specs/codec-interface.md`: 共通のインターフェースの仕様
- `codec.h`: 共通のインターフェースのCの宣言
- `flac/`、`wavpack/`、`opus/`: 元のライブラリのうち使うファイル(変更なし)と、共通のインターフェースにする`codec.c`
- `libc/`: ライブラリが使う、Cの標準ライブラリの一部
- `src/`: JavaScriptのインターフェース

元のソースは、公式のリリースから取った。

| ファイル | SHA-256 |
|---|---|
| `flac-1.5.0.tar.xz` | `f2c1c76592a82ffff8413ba3c4a1299b6c7ab06c734dee03fd88630485c2b920` |
| `wavpack-5.9.0.tar.xz` | `b5291bc4e6d69ebbd3da3800c5bf4a70f19bb92679b23e09b3b612c1e648d1ff` |
| `opus-1.5.2.tar.gz` | `65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1` |

## リリース

`package.json`の`version`を上げ、同じ番号のタグ(`v0.1.0`など)を付けると、GitHub Actionsが試験し、パッケージをリリースに添付する。

## ライセンス

このリポジトリのコードはMIT、元のライブラリは3条項BSDである。[`LICENSE`](LICENSE)にすべてを載せる。配布するときは、これを添える。

どのWASMにも、カスタムセクションとしてライセンスが入っている。WASMだけを取り出しても、何の条件で使えるかが分かる。

| セクション | 中身 |
|---|---|
| `licenses` | SPDXの式(`MIT AND BSD-3-Clause`) |
| `license-text` | このリポジトリと、そのWASMに入っているライブラリの、ライセンスの全文 |

```ts
const [text] = WebAssembly.Module.customSections(module, "license-text");
console.log(new TextDecoder().decode(text));
```
