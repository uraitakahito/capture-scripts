# capture-scripts

BrowserHive が取り込むページの中で走らせる capture scripts。TypeScript で書く。

**サーバは顔ぶれを持たない。** [BrowserHive](https://github.com/uraitakahito/browserhive) v11.0.0 から、
組み込みの behavior もサイト別の behavior も無くなった。送らなければ capture scripts は 1 本も走らず、
受け皿すら注入されない —— **それでも取り込みは成功し、アーカイブも出る**。BrowserHive 自身の計測や
成果物のための読み取りは、capture scripts を送らない取り込みでもページに入る
（BrowserHive の `docs-site/src/content/docs/behaviors.md`）。

走らせるものを決めるのは頼む側で、その「走らせてよいものの一覧」がここに在る。
配るのは [capture-ledger](https://github.com/uraitakahito/capture-ledger)
（`scripts` 表）で、この repo はその**出どころ**。

```
capture-scripts  ──→  capture-ledger  ──→  Windmill の flow  ──→  ts-compile-service  ──→  BrowserHive  ──→  ページ
 (TS と phase)        (TS のバージョンを固定)  (運ぶだけ)      (型検査して JS に)      (JS を評価する)
```

## 中身

| | |
|---|---|
| `scripts/*.ts` | ページの中で走らせる capture scripts を書く所。サイト用でも束ねる物でもなければ、書いたままのバイト列が登録される |
| `generated/*.ts` | サイト用の capture scripts に `sites` を書き込んだ TS と、束ねる capture scripts を import する package ごと 1 本にした JS（先頭に `// @ts-nocheck`）。`pnpm run build` が作り、commit する。登録されるのはこちら |
| `types/host.d.ts` | 受け皿 `__bh` の型。[ts-compile-service](https://github.com/uraitakahito/ts-compile-service) にも写される（下の「2 つの門番」） |
| `types/authoring.d.ts` | `onSite()` と `catalogSites()` の宣言。書く所（`scripts/`）でだけ見える。ts-compile-service へは写さない |
| `catalog.json` | ソースが自分では言えないこと —— `id` と `phase`、capture-ledger が読む `file`、一言の `summary`、画面で畳む組の `category`、サイト用なら `sites`、既定に入れないなら `default`、シークレットを読むなら `params`（変数の `params` はソースの宣言の写し） |
| `tsconfig.json` | strict と `erasableSyntaxOnly`。enum のような「剥がして消えない構文」を書かせない。束ねる package の型は `moduleResolution: "bundler"` で引く |
| `tsconfig.generated.json` | `generated/` を `types/authoring.d.ts` なしで見る。書き込み損ねた `onSite()` はここで `TS2304` になる。束ねた JS は `// @ts-nocheck` なので構文だけを見る |
| `tools/check.mjs` | `pnpm run check` の最後。`catalog.json` と一致するか・分類（`category`）と対象サイト（`sites`）と `default` の形・見分けの形と `generated/` の古さ・束ねる capture scripts の import と束の古さ・`params` の形と source との一致・`import` の形・sha256 はいくつか（前は tsc と試験） |
| `tools/read-params.ts` | `defineParams` の宣言を走らせずに読む係。[ts-compile-service](https://github.com/uraitakahito/ts-compile-service) にも 1 バイトも変えずに写される |
| `tools/build.mjs`・`tools/write-sites.ts` | `pnpm run build`。`sites` を TS に書き込み、束ねる capture scripts を束ねて、`generated/` を作る |
| `tools/bundle.mjs` | 束ねる capture scripts の目印（`BUNDLES`）と束ね方（esbuild）。`tools/build.mjs`・`tools/check.mjs`・試験が同じ物を読む（下の「外のライブラリを束ねる」） |
| `test/*.test.mjs` | 書き込みと見分けの判定の試験と、束ねた JS の形の試験 |
| `examples/*.ts` | 書き方の見本。配らないので `catalog.json` には載せず、tsc だけが読む |
| `.github/actions/npm-lock-age/` | capture scripts とは別の、ほかの repo の CI が引く action。npm の `package-lock.json` に公開から 72 時間に満たないバージョンが無いかを見る（下の「npm の lock の 72 時間の検査」） |

capture-ledger が読むのは `catalog.json` の `file` が指す TS のバイト列そのもので、それに `sha256` を打つ。
JS への変換は Windmill の flow の中で ts-compile-service がクロールの段ごとに行い、BrowserHive は
その JS を `sha256` で照合する —— 2 つの hash が、変換した場所で継がれる。依存はどれも dev の物で、
typescript と zod（zod は型のため。ページの JS に入れるのは ts-compile-service。下の「Zod」）と、
esbuild と `@mediapipe/tasks-vision`（`face-mustache` を束ねるため。束ねた JS は `generated/` に commit するので、
登録されるバイト列にライブラリが入る。下の「外のライブラリを束ねる」）。

## 2 つの門番 —— 型が通らない TS は走らない

1. **この repo の CI** (`tsc --noEmit`)。型が通らなければ tag にならず、登録もされない。`scripts/` と `generated/` は
   別の program で見る。`generated/` の program には `onSite()` の宣言を見せないので、書き込み損ねた行もここで止まる。
   束ねた JS は `// @ts-nocheck` で、型は束ねる前の `scripts/` で見る
2. **ts-compile-service**。クロールの段ごとに同じ tsconfig で型検査し、通らなければ 422 を返して段ごと落とす
   （capture-ledger には CLI でも足せるので、tag を経ない道にも門番が要る）

受け皿の型 `types/host.d.ts` は 2 か所に在る（ここと ts-compile-service）。**直すならここが正**で、
あちらの CI が tag の raw と 1 バイトも違わないことを見る。

## 受け皿 —— ページの中で使えるもの

BrowserHive は capture scripts を走らせる前に、**受け皿 `__bh`** を 1 つだけ注入する。
Capture scripts のために入れるコードはこれだけで、アーカイブの `behaviors/runtime.js` に
そのまま残る（BrowserHive が自分の計測のために入れるコードは別。要求が `recordRandom: true` を頼んだ取り込みには、
ページの JS が受け取る乱数を記録するスクリプトも入り、`random/recorder.js` に残る。この repo の capture scripts からは使えない）。
受け皿のコードは値を含まない定数で（BrowserHive のバージョンが同じなら同じバイト列）、
予算・バージョンの設定・クロールごとの値は、注入の直後に引数で渡される。

```js
globalThis.__bh = {
  // バージョンの設定（登録するときの --options）を id で引く。中身は検査されていない
  opts: { autoscroll: { maxSteps: 80 } },

  // クロールごとの変数。Capture scripts は直に読まず、defineParams で読む（下の「クロールごとの値」）
  vars: { query: "個人情報" },

  // クロールごとのシークレット。params（kind: secret）で宣言した名前。値は文字列で、WARC からは既定で隠す
  // （下の「クロールごとの値」）
  secrets: { api_token: "…" },

  // 残り時間 (ms)。**協調的** —— 見なければ止まらないし、止めてもくれない
  get remainingMs() { /* … */ },

  // 1 行を書く。書いたその場で BrowserHive に届き、取り込みの記録に残る
  // （どこに残るかは BrowserHive の docs「ログを読む」）。誰の行か（id）と経過 ms は BrowserHive が付け、
  // シークレットの値は長さに依らず伏せる
  log: {
    debug(message, data) { /* … */ },
    info(message, data) { /* … */ },
    warn(message, data) { /* … */ },
    error(message, data) { /* … */ },
  },

  // Capture script の結果を 1 回述べる。id は書かない（付けるのは log と同じく BrowserHive）。
  // 引数が 2 つ（古い report(id, data)）か、data が object でなければ投げる
  report(data) { /* … */ },
};
```

書くときの作法は 3 つだけ。`globalThis.__bh` は `types/host.d.ts` で型が付いていて、
綴りを間違えると tsc が止める（`remaining` → "Did you mean 'remainingMs'?"）。id を渡す古い
`report("あなたの id", { … })` も止める（引数が 1 つ多い。TS2554）。

```ts
import { z } from "zod";

(async () => {
  const { query } = defineParams(z.object({ query: z.string().min(1).describe("検索語") }));   // ① 必須の値は宣言する（下の節）
  const opts = globalThis.__bh.opts["あなたの id"] ?? {};   // バージョンの設定の既定はソースの中に
  const maxSteps = Number(opts.maxSteps ?? 40);

  while (/* … */) {
    if (globalThis.__bh.remainingMs < 500) break;            // ② 予算を見る。見ないと巻き込まれる
    // …
  }

  globalThis.__bh.log.warn("…が見つからない", { maxSteps });  // ③ 途中の様子は log に書き、
  globalThis.__bh.report({ /* 何を判断したか */ });           //    結果は report で 1 回述べる（id は書かない）
})();
```

誰の行かは、capture script の関数が積んだ stack から BrowserHive が決める。`setTimeout` の中のように
待たない続きで書いた行も、書いた capture script に付く。見本は `egov-law-search` の、検索窓が無いときの `log.warn`。

**既定値はソースの中にしか置かない。** `catalog.json` に写すと 2 か所になり、必ず片方が腐る。
配備ごとに変えたい値は、登録するときに渡すもの（`--options`）で、capture scripts の性質ではない。
クロールごとに変えたい値は、`defineParams` で宣言して頼みで渡すもの（下の「クロールごとの値」）。
任意の値の既定は `.optional()` と `??` で書く。`.default` は読めない（`pnpm run check` が止める）。

## 2 つの phase —— `phase`

`catalog.json` の `phase` が、BrowserHive がどちらの時（phase）に capture scripts を差し込むかを決める。
**約束が違うので、混ぜられない。**

| | `behavior` | `preload` |
|---|---|---|
| いつ | 読み込みの**後** | 遷移の**前** |
| どこで | 主フレームだけ | **iframe を含む全フレーム** |
| 何回 | 1 回 | **遷移のたび** |
| 受け皿 | 在る（log と report が使える） | **無い（log も report も使えない）** |

`phase` がここに在ることが、`catalog.json` の存在理由。ソースからは読めないので、
無ければ運用する人が `--phase` で手打ちすることになり、打ち間違えると
「遷移の前に入れるはずのコードが、読み込みの後に 1 回だけ走って、しかも成功する」。

## サイト用の capture scripts —— `sites`

決まったサイトのページでだけ意味のある capture scripts には、`catalog.json` に対象サイト `sites`（ホスト名の列）を書く。
対象サイトを省いた capture scripts は、今までどおりどこでも走る。この repo の見本は `egov-law-search` で、
[e-Gov 法令検索](https://laws.e-gov.go.jp/)のページの中で法令名を引き（語は必須の変数 `query`）、件数と法令名を報告する。

```json
{
  "id": "egov-law-search",
  "phase": "behavior",
  "file": "generated/egov-law-search.ts",
  "sites": ["laws.e-gov.go.jp"],
  "params": [
    {
      "name": "query",
      "kind": "variable",
      "required": true,
      "summary": "法令名の検索語",
      "schema": { "type": "string", "minLength": 1 }
    }
  ],
  "summary": "e-Gov 法令検索で法令名を引き（語は変数 query）、件数と法令名を報告する"
}
```

（`params` は後の「クロールごとの値」の節。）

いまの `catalog.json` の形は `profile` が `capture-scripts/7` で、`/6` までしか読めない capture-ledger は断る
（分類や対象サイトや `default` や `params` や `archive` を黙って捨てることはない）。

**対象サイトを使うのは capture-ledger。** 対象サイトのある capture scripts を、クロールの起点のどれかがそのサイトに
あるときだけ入れる —— `scripts` を省いたクロールでは起点に合う物を自分で選び、起点に合わない
物を名指せば 400 で断る。[capture-workbench](https://github.com/uraitakahito/capture-workbench) は対象サイトを見せ、新しいクロールの画面で同じ決まりのとおりに選ぶ。

- **書けるのは小文字のホスト名だけ。** IDN は punycode で書く。ポート・scheme・`*` は書けない。
  照らすのは起点の `new URL(…).hostname` との完全一致で、`example.com` と `www.example.com` は別
  （両方要るなら両方書く）
- **見分けの行も書く。** 決まりはクロールの単位で、リンクを辿って別のホストへ出たページでも、capture scripts は走る。
  IIFE の最初の文に `if (!onSite()) return;` と書く。ホスト名は書かない
- **`pnpm run build` を流す。** `sites` を比較の式にして TS に書き込み、`generated/<id>.ts` を作る。`catalog.json` の
  `file` はこちらを指す。`pnpm run check` は作り直して比べるので、流し忘れも見分けの形の違いも止まる

```ts
// scripts/<id>.ts（書く所）
(async () => {
  if (!onSite()) return;
  // …
})();

// generated/<id>.ts（pnpm run build が作る）
(async () => {
  if (!(location.hostname === "laws.e-gov.go.jp")) return;
  // …
})();
```

`onSite()` と `catalogSites()`（`sites` の値の配列）は書き込まれて消えるので、ページの中にも ts-compile-service にも無い。
クロールの頼みに書く「このクロール専用の script」や、`capture-scripts add` で入れる capture scripts は、`location.hostname` を自分で比べる。比較は `===` を `||` で繋ぐ。
`Array.prototype.includes` は相手のサイトの JS が差し替えられる。

**撮れないサイトの capture scripts は足さない。** capture-ledger のクロールは robots.txt を守るので、robots が断るページ
（たとえば Google の `/search`）では、capture scripts は 1 度も走らない。

首相官邸（`www.kantei.go.jp`）も入れていない（2026-10-29 に確かめた）。`HeadlessChrome` と名乗る取得には、
トップも検索のページも CSS も 404 を返す（BrowserHive は headless の Chrome で、名乗りを替えない）。
サイト内検索の答えは Google のプログラム可能検索エンジン（`cse.google.com`）が返し、その robots.txt は
全部を断り、利用規約の 1.4 は自動の手段で検索を作ることと、答えを残すことを禁じている。

## 実行の順 —— `catalog.json` の並び

`catalog.json` の `scripts` の並びが、既定の実行順になる。capture-ledger は取り込みのときにこの並びを写し、`scripts` を
省いたクロールと、新しいクロールの画面の初めの順に使う。人はその画面の ↑↓ で、そのクロールの順を変えられる。

`autofetch` を最後に置くのは、読んだ時点でページに書かれている候補しか取りに行かないから。`autoscroll` の
遅延読み込みとサイト用の capture scripts の操作で候補が増えた後に走らせる。

## 分類 —— `category`

`catalog.json` の項目に `"category"` を書くと、[capture-workbench](https://github.com/uraitakahito/capture-workbench) の
新しいクロールの画面が「ほかから選ぶ」の「どこでも走る」物（対象サイトの無い物）を、分類ごとに畳んで出す。1 本に 1 つで、
省けば「分類なし」に出る。書けるのは次の id だけ（`tools/check.mjs` の `CATEGORIES`。違えば `pnpm run check` が止める）。

| id | 画面の名 | 入れる物 | いまの物 |
|---|---|---|---|
| `load` | 読み込ませる | 遅延読み込みを起こす・走る時点の URL を取りに行く | `autoscroll`・`autofetch` |
| `interact` | 操作する | 押す・開く・閉じる・検索する | `egov-law-search` |
| `example` | 見本 | 書き方の見本 | `face-mustache` |

対象サイトのある物（`egov-law-search` など）の分類は、今は画面の組に出ない。サイト用の物は、分類に依らず「この起点に勧める」か
「ほかのサイト用」に出る。分類を書いておくのは構わない（後でサイト用の組にも使える）。

分類を足すときは、`tools/check.mjs` の `CATEGORIES` とこの表に 1 行足す。画面の名は capture-workbench の辞書
（`public/i18n/ja.json`・`en.json` の `start.category.<id>`）に足す（足すまでは id のまま出る）。capture-ledger は
id の形だけを見るので、変えなくてよい。`/7` を読む capture-ledger は取り込みのたびに、id の全てのバージョンへ分類を書く
（書いていない項目は分類なしに戻る）。

## 既定に入らない capture scripts —— `default`

`catalog.json` の項目に `"default": false` を書くと、その capture script は capture-ledger の既定に入らない。
capture-ledger は取り込みのときにこれを `enabled` に写し、`scripts` を省いたクロール（新しいクロールの画面の
初めのチェックと、`scripts` を省いて作った予定の回）では走らせない。名指しすれば走る。省けば既定に入る。

```json
{
  "id": "autofetch",
  "phase": "behavior",
  "file": "scripts/autofetch.ts",
  "default": false,
  "summary": "走る時点の srcset の候補・data-* を fetch() で取りに行く（CSP が拒む URL は取れない。既定では走らない）"
}
```

`autofetch` を既定から外したのは、2026-10-29 の e-Gov 法令検索の取り込みで、`autofetch` が取りに行った
6 本はどれもブラウザが読み済みで、新しく取れた物は 0 本だったから。そのうち `@import` で読まれていた CSS 2 本は、
`fetch()` で取り直した本文が化けて記録された（BrowserHive の本文の取り方の不具合）。`autofetch` を直すかは、
BrowserHive の本文の取り方を直した後で考え直す。

`fetch()` はページの CSP（Content Security Policy の connect-src、無ければ default-src）に従うので、拒まれる URL は
取れない。apple.com/jp の mzstatic の絵がそれで、Retina の replay で欠ける（CAPTURE-52）。

## クロールごとの値 —— 変数とシークレット

バージョンの設定（`--options`）は登録するときに決まり、同じバージョンのクロールは全部同じ値を読む。
**クロールごとに変えたい値**（検索語、サイトの鍵）は、変数かシークレットで読む。名前は英小文字で始め、
英小文字・数字・`_` で 64 字まで（`^[a-z][a-z0-9_]*$`）。名前の空間は capture-ledger の中で 1 つ —— 2 本の capture script が同じ名前を
宣言すれば、同じ値を読む（形が違う宣言を並べれば capture-ledger が 400 で断る）。

### 変数 —— `defineParams`

変数は値が記録に残る（WACZ の `settings.variables`・capture-ledger の行・workbench）。Capture scripts の中で宣言して読む。

```ts
import { z } from "zod";

(async () => {
  const { query, limit } = defineParams(
    z.object({
      query: z.string().min(1).describe("検索語"),                  // 必須
      limit: z.string().optional().describe("件数の上限。省けば 10"), // 任意
    }),
  );
  const max = Number(limit ?? "10");   // 任意の値の既定は ?? で
})();
```

- **`.optional()` を付けなければ必須。** 渡さないクロールは ts-compile-service が `BH0001` で止める
  （`egov-law-search.ts:20:7 BH0001 必須の変数 query が渡されていない`）。capture-ledger は始める前に訊くので、クロールの行は立たない
- **宣言は走らせずに読む**（`tools/read-params.ts`）。書けるのは `z.object({ 名前: 値 })` で、値は `z.string()` か `z.enum([…])`、
  続けられるのは `.min`・`.max`・`.length`・`.optional`・`.describe` だけ。引数はリテラルだけ。ほかは `BH0002`。
  `.default` は既定をソースの外から読めなくし、`.regex` は利用者の正規表現を capture-ledger で走らせることになるので読まない
- **値は文字列だけ。** 数や JSON は capture scripts が読み替える
- **1 本に 1 回。** `__bh.vars` は直に読めない（型に無く、`@ts-nocheck` でも `BH0005` で止まる）。`preload` では使えない（`BH0004`）
- **`zod/mini` では宣言できない。** `defineParams` は `zod` の型を受ける
- **`z` を宣言の中でしか読まなければ、Zod は JS に入らない。** `defineParams(…)` は JS で `globalThis.__bh.vars` に置き換わる

**頼みで渡す**（capture-ledger の `POST /api/crawls` の `variables`。workbench の新しいクロールの画面は、選んだ capture scripts の宣言から
欄を作る）。宣言に無い名前を渡せば、`.min` などに合わない値を渡せば、capture-ledger が 400 で断る。

capture-ledger は `catalog.json` しか読まないので、**この repo の capture scripts の変数は `catalog.json` の `params` に写す**
（`summary` は `.describe` の字で、この repo では必須）。`pnpm run check` が 1 つでも違えば止め、正しい形を出す。

```json
{ "name": "query", "kind": "variable", "required": true, "summary": "検索語", "schema": { "type": "string", "minLength": 1 } }
```

### シークレット —— `params`

シークレットは既定で値を記録から隠す。`catalog.json` の `params`（kind が `secret`）で宣言し、受け皿の `__bh.secrets.<名前>` で読む。

```json
{ "name": "api_token", "kind": "secret", "required": true, "summary": "サイトの API の鍵" }
```

- `required` は省けば false。渡されなければ capture scripts は undefined を読む。true の物が無いクロールは capture-ledger が 400 で断る
- `summary` は説明。空は書けない。**既定値は書けない**（既定はソースの中に。知らない鍵は `check` が止める）
- `archive` は省けば WARC から隠す。値を WARC に残すなら `"keep"` と書く（下の「WARC に残すか」）。書けるのは
  kind が `secret` の宣言だけで、値は `"keep"` だけ

**人が前もって Windmill の secret 変数 `f/waggle_secrets/<名前>` に置く**
（置き方は [capture-scheduler](https://github.com/uraitakahito/capture-scheduler) の docs「クロール」）。頼みには書かない。
capture-ledger は在るかだけを確かめ（無ければ 400 で名前と path を言う）、Windmill の flow が走らせる直前に解いて BrowserHive に渡す。
値を持つのは Windmill と、走っているページだけ。

ページの中では隠せない —— 受け皿はページの JS から読める主ワールドに在る。隠すのは記録からだけで、値は capture-ledger にも取り込みのログにも残らない。

`pnpm run check` は、宣言した名前がソースに `__bh.secrets.<名前>` の形で出ること、逆にソースが
読む名前が宣言に在ることを見る（コメントは除く。`["名前"]` の形は見ない）。書き忘れと綴り違いを、登録する前に止める。

#### WARC に残すか —— `archive`

**WARC からは既定で隠す**（BrowserHive v29.0.0 から）。Capture scripts が値を通信に載せても（URL・見出し・本文）、サイトが
値を返しても、BrowserHive は WARC の中でそれを `***` に置き換える。WARC の外（文書の URL・ページの文字と題・写し・
ツリー・ログ・`.links.json`）でも置き換える。

置き換えるのは値と、その符号化した形だけ（% の符号化・form・JSON・HTML・base64・Basic 認証）。**値から作った物
（ハッシュや暗号文）と、サイトが新しく返した token は追わない** —— capture scripts が値をハッシュにして送れば、そのハッシュは
WARC に残る。置き換えない所（capture scripts のコード・変数など）に同じ字が在れば、取り込みは失敗し、WACZ は置かれない。

隠すシークレットのある取り込みには決まりがあり、外れれば BrowserHive が撮る前に 400 で断る（文には名前だけが出る）。

- **隠す値は 8 字以上**（UTF-16 の code unit で数える）。短い値は無関係の字に当たる（`pro` なら `probe` が `***be` になる）。
  短い値は長くするか、`keep` にする
- **取り込む URL（起点など）に隠す値を書かない**
- WebP・HTML・MHTML と web storage の値は一緒に頼めない（どれも値を置き換えられない）

値を WARC に残すなら、宣言に `"archive": "keep"` と書く。何が送られ何が返ったかを、読み手が WARC で見られる。値は通信の
記録（WARC の request・response・metadata のレコードと、その URL）に値のまま残り、ページの文字と題・写し・ツリー・ログからは
消える。短くてよい。

```json
{ "name": "api_token", "kind": "secret", "required": true, "summary": "サイトの API の鍵", "archive": "keep" }
```

`/6` を読む capture-ledger は、この宣言から BrowserHive の `secretArchive`（`{ "api_token": "keep" }`）を組み、Windmill の flow が
渡す。どのシークレットを残したかは、WACZ の `settings.secretArchive` に残る。

この repo にシークレットを読む見本は無い（秘密を要するサイトの capture scripts が無い）。

## Zod —— 読んだ値の形を確かめる

`behavior` の capture scripts は [Zod](https://zod.dev/) を読める。先頭の文に、次のどちらかを書く。

```ts
import { z } from "zod";        // 使う名前（z.object など）だけが JS に入る。目安 85 KB
import * as z from "zod/mini";  // 関数で組む小さい版。目安 15 KB
```

JS に束ねるのは ts-compile-service で、型は dev の依存の `zod` から付く。`import` の無い capture scripts の JS は変わらない。
見本は `examples/zod-in-page.ts`。

- **受けるのはこの 2 形だけ。** 別名（`import { z as zod }`）・既定の import・`import type` は ts-compile-service が
  `BH0003` で断り、ほかの package は `TS2307` になる。`pnpm run check` も同じ形を見る。ほかのライブラリは、この repo で
  束ねる（下の「外のライブラリを束ねる」）
- **説明のコメントは `import` の後に書く。** `import` の前のコメントは JS に残らない（`// @ts-nocheck` は前に在ってよい）
- **`parse` より `safeParse`。** `parse` の例外は「1 本の書き損じで他を落とさない」決まりで行 1 つになり、minify された束では
  `l: ZodError` としか残らない。`safeParse` と `__bh.log.error` なら、どの項目が違ったかが残る。形が合わなくてもクロールは成功のまま
- **`preload` では使えない。** 全部のフレームで遷移のたびに走り、受け皿が無いので失敗を書く先が無い。`pnpm run check` と
  ts-compile-service（`BH0004`）が断る
- **クロールごとの値を読むのも同じ `z`。** 宣言の中でしか `z` を読まなければ、Zod は JS に入らない（「クロールごとの値」）
- **厳しい CSP のページでも動く。** Zod は速い検査を `new Function` で作ろうとし、`script-src` が eval を禁じるページでは
  投げるうえ、相手のサイトへ違反の報告が飛ぶ。ts-compile-service は `jitless` で束ねるので、どちらも起きない

## 外のライブラリを束ねる —— `face-mustache`

ts-compile-service が束ねるのは Zod だけ。ほかのライブラリを使う capture scripts は、この repo の `pnpm run build` が
esbuild で package ごと 1 本の JS（IIFE・minify）に束ね、`generated/<id>.ts` に書く。登録されるのはこの束で、
capture-ledger の `sha256` も、WACZ の `behaviors/custom.jsonl` に残る JS も、ライブラリのコードを含む。

見本は `face-mustache`。取り込みのページの写真（主フレームと同じ origin の子フレームの `<img>`）から顔を見つけ、
鼻と口の間にヒゲの絵を `<svg>` で重ねる（`data-capture-script="face-mustache"` を付ける）。置き方は
[ICS MEDIA の記事](https://ics.media/entry/240709/)と同じ 6 点（両目・鼻先・口の中心・両耳）から決め、検出は
`@mediapipe/tasks-vision`（Apache-2.0）の `FaceDetector`。report には絵と顔の数・描いた数・準備と全体の ms・
顔ごとの位置・大きさ・傾き・確からしさを書く。

- **`default: false`。** 顔を検出する絵が在るページでは、走るたびに WASM（約 11 MB）と読み込み役の JS とモデルを外
  （jsDelivr・storage.googleapis.com）から読む。名指したクロールでだけ走る。読んだ物は通信の記録として WARC に残る
- **バージョンは束ねた JS と WASM の URL で揃える。** WASM は JS と同じバージョンでなければ動かない。ソースは `declare const` の
  識別子で URL を書き、build が esbuild の `define` で入っている package のバージョンに置き換える。package.json のバージョン
  （範囲でなく 1 つのバージョン）と `node_modules` のバージョンが違えば、build と check が止まる
- **1.x の `@mediapipe/tasks-vision` は使わない。** 使い方の統計を外（`odml.pa.googleapis.com`）へ送る
- **読み込み元を替える設定は持たない。** バージョンの設定（`--options`）は WACZ に残らないので、替えると何を読んだかが記録から言えなくなる

束ねる capture scripts を足すには、`tools/bundle.mjs` の `BUNDLES` に `scripts/` の中の名前と、import してよい package
（`packages`）と、バージョンを入れる識別子（`versions`）を書き、package を devDependencies に、範囲でなく 1 つのバージョンで足す。
`catalog.json` の `file` は `generated/<id>.ts`。`pnpm run check` と試験が見ること:

- `generated/<id>.ts` が作り直した物とバイト列まで同じ（流し忘れを止める）
- 束ねるソースの import は `packages` に名指した package からだけ（`import()` と相対の path も止める）。束に `import`・`export` が無い
- 束の先頭が `// @ts-nocheck`、`vm.Script` で classic script として読める（ts-compile-service の `BH0006` と同じ見方）
- 束を TS として読んで、型引数・`as`・非 null の表明のような TS だけの節が 0（tsc が minify した `a<b>(c)` を型引数つきの
  呼び出しと読むと、意味が変わる）
- 束の中の外の部品の URL のバージョンが、入っている package のバージョンと同じ

束ねる JS には `// @ts-nocheck` を付ける。ライブラリの JS は型の注記を持たないので、tsc に意味を検査させると通らない。
型は束ねる前の `scripts/` を tsc が見る。説明のコメントも束には残らない（license の注記は残す）ので、`scripts/` で読む。
対象サイト（`sites`）と束ねるのは、まだ組み合わせられない（`pnpm run check` が止める）。

## 使う

まとめて登録する（capture-ledger 側）:

```sh
pnpm run capture-scripts import .upstream/capture-scripts
pnpm run capture-scripts list
```

同じバイト列を入れ直しても**バージョンは増えない**。capture-ledger が持つのはソースのバイト列で、
どのファイルから読んだかではないため。

## 足す

1. `scripts/<id>.ts` を書く（上の作法 3 つ）
2. `catalog.json` に `id` / `phase` / `file` / `summary` を足す（`id` は英小文字で始まる英小文字・数字・`-` の 64 字まで。ts-compile-service の `ScriptId` と同じで、`inline-`・`hidden-` で始まる id は capture-ledger が取ってある。サイト用なら `sites` も足し、`file` は `generated/<id>.ts`。既定に入れないなら `"default": false`、クロールごとの値を読むなら `params` も。変数はソースの宣言の写し）。
   外のライブラリを使うなら `tools/bundle.mjs` の `BUNDLES` にも足し、`file` は `generated/<id>.ts`（上の「外のライブラリを束ねる」）
3. サイト用か束ねる物なら `pnpm run build`
4. `pnpm run check`（tsc → 試験 → `catalog.json` との一致と id・対象サイト・`params` の形 → sha256 の印字）
5. 登録し直す

## この検査が言えないこと

**「本当にスクロールするか」はここでは言えない。** jsdom はレイアウトを持たないので、
`autoscroll` は 1 段も進まない。振る舞いの証拠には本物の
ブラウザが要るので、capture-scheduler の e2e に置いてある
（capture-fixtures の `/responsive-images` に対して、ブラウザが自分では要求しない
画像の変種が届いたかを数える）。

`face-mustache` が顔を見つけてヒゲを重ねるかも、ここでは言えない（本物のブラウザと外の部品が要る）。

ここの検査は「型が通らない TS」と「`catalog.json` との食い違い」と「見分けの形の違い」と「束の古さと形」を止めるためのもの。

## npm の lock の 72 時間の検査 —— `.github/actions/npm-lock-age`

Web Capture の npm の project（docs-site など）を持つ repo の CI が引く composite action（CAPTURE-519）。
capture scripts とは関わらず、置き場を 1 か所にするためにここに置いた。
`package-lock.json` に載るバージョンを npm の registry の公開の時刻で判じ、今から 72 時間前より後に公開されたバージョンがあれば落ちる。
`.npmrc` の `min-release-age` は木を組む時にしか効かず、`npm ci` は lock のバージョンを照らさないため（訳は `check.mjs` の頭）。

```yaml
- uses: uraitakahito/capture-scripts/.github/actions/npm-lock-age@<commit の SHA>
  with:
    lockfiles: docs-site/package-lock.json
```

- **呼ぶ側は commit の SHA で引く。** 下の「リリース」のタグの決まりは submodule で capture scripts を指す消費者の物で、この action は main の commit を指してよい。
- 依存を入れずに走る（node の組み込みだけ）。node は用意しないので、runner の node（18 以上）で走る。registry に届かない時は落ちる（fail closed）。
- 引く側の Dependabot（github-actions）が、この SHA を上げようとするかは、引く側の PR を出した後の最初の回で見る（CAPTURE-519 の結果）。
- 試験は `test/npm-lock-age.test.mjs`（`pnpm run test` に入る。registry には聞かない）。

## リリース

`main` に PR をマージし（squash でも merge commit でもよい。repo はどちらも許し、どちらも使っている）、
出す commit（squash ならその commit、merge commit ならその merge commit）に注釈タグを打つ。消費者は**タグの付いたコミットしか指せない**（submodule の規約）。
