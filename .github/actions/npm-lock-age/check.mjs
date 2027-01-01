#!/usr/bin/env node
/**
 * npm の `package-lock.json` に、npm の registry に公開されてから **72 時間に満たないバージョン**が
 * 載っていないかを見る (CAPTURE-519)。同じ folder の `action.yml` が、ほかの repo の CI から呼ぶ。
 *
 * ## なぜ要るのか
 *
 * Web Capture の依存は、公開から 72 時間を過ぎたバージョンだけを使う。npm の project には `.npmrc` の
 * `min-release-age=3` を置いたが、npm はそれを**木を組む時**(lock の無い `npm install`・
 * 新しい依存を足す `npm install`・`npm update`) にしか使わない。`npm ci` と、lock の在る
 * `npm install` は lock に載ったバージョンを照らさない (npm 11.20.0 で試した)。Dependabot は `.npmrc` の
 * 値と cooldown の長い方を守るが、security の更新では外す。手で書いた lock も照らされない。
 * lock に若いバージョンが載る道を、CI で塞ぐ。
 *
 * 考えは capture-scheduler の `check:lock-age` (CAPTURE-515。Windmill の bun.lock を見る) と同じ。
 *
 * ## 見るもの
 *
 * lock (lockfileVersion 2・3) の `packages` の、`node_modules/` の下の項のすべて (バージョンが連れてきた
 * 依存も)。名前ごとに registry に 1 度だけ聞き (`GET <registry>/<名前>` の `time`)、公開の時刻が
 * **今から 72 時間前より後**なら落とす。比べるのは「今」なので、若いバージョンを入れた PR は、
 * 72 時間が過ぎてから流し直せば通る (pnpm の minimumReleaseAge と同じ考え)。
 *
 * 見ない項: 根 (`""`)・workspace の folder (`node_modules/` の下に無い項) と、そこへの
 * symlink (`link: true`)・親の tarball に入って来る物 (`inBundle: true`。バージョンは親が決める)。
 * 聞く名前とバージョンは、npm ci が取りに行く `resolved` の tarball の path から取り、項の名前・
 * `version` と食い違えば落とす。
 *
 * ## 通さないもの (fail closed)
 *
 *   - registry に届かない・5xx か 429 が続く —— 公開の時刻が分からないバージョンは通さない
 *   - registry がそのバージョンを知らない (`time` に無い)
 *   - 読めない lock —— JSON にならない・lockfileVersion が 2・3 でない・`packages` が object
 *     でない・`version` か `resolved` が無い・`resolved` が npm の registry の tarball でない
 *     (git・file・ほかの registry)・見る項が 1 つも無い。読めない物を黙って飛ばすと、
 *     検査が在るだけになる
 *
 * ## 走らせ方
 *
 *   node check.mjs docs-site/package-lock.json [ほかの lock …]
 *
 * node の組み込みのほかを import しない (呼ぶ側の CI は依存を入れる前に走らせる)。
 * 見つかれば終了コード 1。
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** 公開から、この時間が過ぎたバージョンだけを通す。 */
export const MIN_AGE_HOURS = 72;

export const REGISTRY = "https://registry.npmjs.org";

/** registry に同時に聞く数。 */
const CONCURRENCY = 8;

const NODE_MODULES = "node_modules/";

/**
 * @typedef {{ name: string, version: string, file: string }} LockedPackage
 * @typedef {(name: string) => Promise<Record<string, string>>} FetchTimes
 */

/**
 * lock 1 本を読む。読めなければ problems に訳を入れる。
 * @param {string} file
 * @param {string} text
 * @returns {{ packages: LockedPackage[], problems: string[] }}
 */
export const parseLock = (file, text) => {
  let lock;
  try {
    lock = JSON.parse(text);
  } catch (error) {
    return { packages: [], problems: [`${file}: JSON にならない (${error.message})`] };
  }
  if (lock?.lockfileVersion !== 2 && lock?.lockfileVersion !== 3) {
    return {
      packages: [],
      problems: [
        `${file}: lockfileVersion が ${JSON.stringify(lock?.lockfileVersion)}。この検査が読めるのは 2 と 3`,
      ],
    };
  }
  const entries = lock.packages;
  if (entries === null || typeof entries !== "object" || Array.isArray(entries)) {
    return { packages: [], problems: [`${file}: packages が無い (object でない)`] };
  }
  /** @type {LockedPackage[]} */
  const packages = [];
  /** @type {string[]} */
  const problems = [];
  for (const [key, entry] of Object.entries(entries)) {
    const at = key.lastIndexOf(NODE_MODULES);
    if (at < 0) continue; // 根と workspace の folder
    if (entry?.link === true || entry?.inBundle === true) continue;
    // 別名 (`"x": "npm:y@1"`) の項は name に本当の名前を持つ。
    const name = typeof entry?.name === "string" ? entry.name : key.slice(at + NODE_MODULES.length);
    const { version, resolved } = entry ?? {};
    if (typeof version !== "string" || typeof resolved !== "string") {
      problems.push(`${file}: "${key}" に version か resolved が無い`);
      continue;
    }
    // npm ci が取りに行くのは resolved の tarball。聞くのは、そこから取った名前とバージョンにし、
    // name・version と食い違えば落とす (version だけ古く、resolved が若いバージョンを指す lock を通さない)。
    const tarball = tarballOf(resolved);
    if (tarball === undefined) {
      problems.push(`${file}: "${key}" が npm の registry の tarball を指していない: ${resolved}`);
      continue;
    }
    if (tarball.name !== name || tarball.version !== version) {
      problems.push(
        `${file}: "${key}" の ${name}@${version} と resolved の ${tarball.name}@${tarball.version} が食い違う`,
      );
      continue;
    }
    packages.push({ name: tarball.name, version: tarball.version, file });
  }
  // 見る項が 1 つも無い lock は、壊れているか、渡す path を取り違えている。
  if (packages.length === 0 && problems.length === 0) {
    problems.push(`${file}: 見る項 (node_modules/ の下の registry のバージョン) が 1 つも無い`);
  }
  return { packages, problems };
};

/**
 * `https://registry.npmjs.org/<名前>/-/<名前の最後の部分>-<バージョン>.tgz` から名前とバージョンを取る。
 * 形が違えば undefined。
 * @param {string} resolved
 * @returns {{ name: string, version: string } | undefined}
 */
export const tarballOf = (resolved) => {
  if (!resolved.startsWith(`${REGISTRY}/`)) return undefined;
  const m = /^((?:@[^/]+\/)?[^/@]+)\/-\/([^/]+)\.tgz$/.exec(resolved.slice(REGISTRY.length + 1));
  if (m === null) return undefined;
  const name = m[1];
  const base = name.slice(name.lastIndexOf("/") + 1);
  if (!m[2].startsWith(`${base}-`)) return undefined;
  return { name, version: m[2].slice(base.length + 1) };
};

/**
 * items の各々に fn を、同時に limit 個まで走らせる。答えは items の順。
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
const pool = async (items, limit, fn) => {
  /** @type {R[]} */
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
};

/**
 * 載っているバージョンを、公開の時刻で判じる。`now` と `fetchTimes` を受けるのは試験のため。
 * 名前ごとに 1 度だけ聞く。
 * @param {{ packages: readonly LockedPackage[], now: Date, fetchTimes: FetchTimes }} args
 * @returns {Promise<{ ok: string[], problems: string[] }>}
 */
export const judge = async ({ packages, now, fetchTimes }) => {
  const limit = now.getTime() - MIN_AGE_HOURS * 3_600_000;
  /** @type {Map<string, LockedPackage[]>} */
  const byName = new Map();
  for (const p of packages) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  const names = [...byName.keys()].sort((a, b) => a.localeCompare(b));

  const answers = await pool(names, CONCURRENCY, async (name) => {
    try {
      return { times: await fetchTimes(name) };
    } catch (error) {
      return { error: /** @type {Error} */ (error).message };
    }
  });

  /** @type {string[]} */
  const ok = [];
  /** @type {string[]} */
  const problems = [];
  names.forEach((name, i) => {
    const answer = answers[i];
    if (answer.times === undefined) {
      problems.push(
        `${name}: registry に公開の時刻を聞けなかった (${answer.error})。分からないバージョンは通さない`,
      );
      return;
    }
    const locked = byName.get(name) ?? [];
    const versions = [...new Set(locked.map((p) => p.version))].sort();
    for (const version of versions) {
      const files = [...new Set(locked.filter((p) => p.version === version).map((p) => p.file))];
      const where = files.join(", ");
      const published = answer.times[version];
      const at = published === undefined ? Number.NaN : Date.parse(published);
      if (Number.isNaN(at)) {
        problems.push(`${name}@${version}: registry の time にこのバージョンが無い — ${where}`);
        continue;
      }
      const hours = Math.floor((now.getTime() - at) / 3_600_000);
      if (at > limit) {
        problems.push(
          `${name}@${version}: 公開 ${published}、まだ ${hours} 時間 ` +
            `(${MIN_AGE_HOURS} 時間に満たない) — ${where}`,
        );
      } else {
        ok.push(`${name}@${version}: 公開 ${published} (${hours} 時間前)`);
      }
    }
  });
  return { ok, problems };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * registry から `time` を引く。届かない・5xx・429 は 3 度まで間を空けて聞き直す。
 * 404 などは聞き直さない (何度聞いても同じ)。
 * @param {typeof fetch} [fetchImpl]
 * @param {number} [waitMs]
 * @returns {FetchTimes}
 */
export const registryTimes =
  (fetchImpl = fetch, waitMs = 2_000) =>
  async (name) => {
    const url = `${REGISTRY}/${encodeURIComponent(name).replace(/^%40/, "@")}`;
    let last = "";
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (attempt > 1) await sleep(waitMs * (attempt - 1));
      let res;
      let body;
      try {
        res = await fetchImpl(url, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) body = await res.json(); // 大きな答えの読みが途中で切れるのも、一時の失敗として聞き直す
      } catch (error) {
        last = error.message;
        continue;
      }
      if (res.status >= 500 || res.status === 429) {
        last = `HTTP ${res.status}`;
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
      const time = body?.time;
      if (time === null || typeof time !== "object" || Array.isArray(time)) {
        throw new Error(`答えに time が無い (${url})`);
      }
      return time;
    }
    throw new Error(`3 度とも失敗: ${last} (${url})`);
  };

/**
 * @param {string[]} files
 * @returns {Promise<number>} 終了コード
 */
export const main = async (files) => {
  const github = process.env.GITHUB_ACTIONS === "true";
  /** @type {LockedPackage[]} */
  const packages = [];
  /** @type {string[]} */
  const problems = [];
  if (files.length === 0) problems.push("見る lock が 1 本も渡されていない");
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      problems.push(`${file}: 読めない (${error.message})`);
      continue;
    }
    const parsed = parseLock(file, text);
    packages.push(...parsed.packages);
    problems.push(...parsed.problems);
  }

  const judged = await judge({ packages, now: new Date(), fetchTimes: registryTimes() });
  problems.push(...judged.problems);
  if (github) console.log("::group::通したバージョン");
  for (const line of judged.ok) console.log(`  ✓ ${line}`);
  if (github) console.log("::endgroup::");

  if (problems.length > 0) {
    console.error(`\nnpm の lock に、通せないバージョンがある:\n`);
    for (const p of problems) console.error(github ? `::error::${p}` : `  ✗ ${p}`);
    console.error(
      `\n── ${problems.length} 件。若いバージョンは lock を戻すか、${MIN_AGE_HOURS} 時間が過ぎてから流し直す。` +
        `registry に聞けなかったバージョンは、registry が応えるようになってから流し直す。`,
    );
    return 1;
  }
  console.log(
    `✓ npm-lock-age: lock ${files.length} 本・バージョン ${judged.ok.length} 個、` +
      `どれも公開から ${MIN_AGE_HOURS} 時間を過ぎている`,
  );
  return 0;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
