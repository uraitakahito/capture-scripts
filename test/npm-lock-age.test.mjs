/** npm の lock の 72 時間の検査（.github/actions/npm-lock-age）。registry には聞かない（fetch を差し替える）。 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MIN_AGE_HOURS,
  judge,
  main,
  parseLock,
  registryTimes,
  tarballOf,
} from "../.github/actions/npm-lock-age/check.mjs";

const R = "https://registry.npmjs.org";
const lock = (packages, lockfileVersion = 3) => JSON.stringify({ lockfileVersion, packages });

test("node_modules の下の項を、名前とバージョンで読む（入れ子・scope 付きも）", () => {
  const { packages, problems } = parseLock(
    "a/package-lock.json",
    lock({
      "": { name: "root" },
      "node_modules/left-pad": { version: "1.3.0", resolved: `${R}/left-pad/-/left-pad-1.3.0.tgz` },
      "node_modules/@scope/x": { version: "2.0.0", resolved: `${R}/@scope/x/-/x-2.0.0.tgz` },
      "node_modules/a/node_modules/left-pad": {
        version: "1.2.0",
        resolved: `${R}/left-pad/-/left-pad-1.2.0.tgz`,
      },
    }),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(
    packages.map((p) => `${p.name}@${p.version}`),
    ["left-pad@1.3.0", "@scope/x@2.0.0", "left-pad@1.2.0"],
  );
  assert.equal(packages[0]?.file, "a/package-lock.json");
});

test("別名の項は name の本当の名前で読む", () => {
  const { packages } = parseLock(
    "l",
    lock({
      "node_modules/alias": { name: "real", version: "1.0.0", resolved: `${R}/real/-/real-1.0.0.tgz` },
      "node_modules/@s/alias": { name: "@t/real", version: "2.0.0-rc.1", resolved: `${R}/@t/real/-/real-2.0.0-rc.1.tgz` },
    }),
  );
  assert.deepEqual(packages.map((p) => `${p.name}@${p.version}`), ["real@1.0.0", "@t/real@2.0.0-rc.1"]);
});

test("workspace の folder・symlink・束ねて来る物は見ない", () => {
  const { packages, problems } = parseLock(
    "l",
    lock({
      "node_modules/x": { version: "1.0.0", resolved: `${R}/x/-/x-1.0.0.tgz` },
      "packages/w": { version: "0.0.0" },
      "node_modules/w": { resolved: "packages/w", link: true },
      "node_modules/p/node_modules/b": { version: "1.0.0", inBundle: true },
    }),
  );
  assert.deepEqual(packages.map((p) => p.name), ["x"]);
  assert.deepEqual(problems, []);
});

test("npm の registry から来ていない項・resolved の無い項は落とす", () => {
  const { packages, problems } = parseLock(
    "l",
    lock({
      "node_modules/g": { version: "1.0.0", resolved: "git+ssh://git@github.com/a/g.git#abc" },
      "node_modules/o": { version: "1.0.0", resolved: "https://registry.example.com/o/-/o-1.0.0.tgz" },
      "node_modules/n": { version: "1.0.0" },
    }),
  );
  assert.deepEqual(packages, []);
  assert.equal(problems.length, 3);
  assert.match(problems[0] ?? "", /registry の tarball を指していない/);
  assert.match(problems[2] ?? "", /version か resolved が無い/);
});

test("読めない lock は落とす（JSON でない・lockfileVersion 1・packages が配列・見る項が 0）", () => {
  assert.match(parseLock("l", "{").problems[0] ?? "", /JSON にならない/);
  assert.match(parseLock("l", lock({}, 1)).problems[0] ?? "", /lockfileVersion が 1/);
  assert.match(parseLock("l", lock([])).problems[0] ?? "", /packages が無い/);
  assert.match(parseLock("l", lock({ "": { name: "root" } })).problems[0] ?? "", /見る項 .* が 1 つも無い/);
});

test("version が古いまま resolved が別のバージョン・別の名前を指す項は落とす", () => {
  const { packages, problems } = parseLock(
    "l",
    lock({
      "node_modules/good": { version: "1.0.0", resolved: `${R}/evil/-/evil-9.9.9.tgz` },
      "node_modules/x": { version: "1.0.0", resolved: `${R}/x/-/x-1.2.0.tgz` },
    }),
  );
  assert.deepEqual(packages, []);
  assert.match(problems[0] ?? "", /good@1\.0\.0 と resolved の evil@9\.9\.9 が食い違う/);
  assert.match(problems[1] ?? "", /x@1\.0\.0 と resolved の x@1\.2\.0 が食い違う/);
});

test("tarball の path から名前とバージョンを取る。形が違えば取らない", () => {
  assert.deepEqual(tarballOf(`${R}/left-pad/-/left-pad-1.3.0.tgz`), { name: "left-pad", version: "1.3.0" });
  assert.deepEqual(tarballOf(`${R}/@s/x/-/x-2.0.0-beta.1.tgz`), { name: "@s/x", version: "2.0.0-beta.1" });
  assert.equal(tarballOf(`${R}/x/-/y-1.0.0.tgz`), undefined);
  assert.equal(tarballOf(`${R}/x/1.0.0`), undefined);
  assert.equal(tarballOf("https://registry.example.com/x/-/x-1.0.0.tgz"), undefined);
});

const now = new Date("2026-12-02T12:00:00.000Z");
const hoursAgo = (h) => new Date(now.getTime() - h * 3_600_000).toISOString();

test("72 時間を過ぎたバージョンは通し、満たないバージョンは落とす。ちょうど 72 時間は通す", async () => {
  const times = { "1.0.0": hoursAgo(200), "1.1.0": hoursAgo(MIN_AGE_HOURS), "1.2.0": hoursAgo(5) };
  const { ok, problems } = await judge({
    packages: ["1.0.0", "1.1.0", "1.2.0"].map((version) => ({ name: "x", version, file: "l" })),
    now,
    fetchTimes: async () => times,
  });
  assert.equal(ok.length, 2);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^x@1\.2\.0: .*まだ 5 時間/);
});

test("registry の知らないバージョンと、聞けなかった名前は落とす", async () => {
  const { problems } = await judge({
    packages: [
      { name: "x", version: "9.9.9", file: "l" },
      { name: "y", version: "1.0.0", file: "l" },
    ],
    now,
    fetchTimes: async (name) => {
      if (name === "y") throw new Error("boom");
      return {};
    },
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0] ?? "", /time にこのバージョンが無い/);
  assert.match(problems[1] ?? "", /聞けなかった \(boom\)/);
});

test("名前ごとに 1 度だけ聞く（lock 2 本・バージョン 2 つでも）", async () => {
  const asked = [];
  const { ok } = await judge({
    packages: [
      { name: "x", version: "1.0.0", file: "a" },
      { name: "x", version: "1.0.0", file: "b" },
      { name: "x", version: "1.1.0", file: "a" },
    ],
    now,
    fetchTimes: async (name) => {
      asked.push(name);
      return { "1.0.0": hoursAgo(100), "1.1.0": hoursAgo(100) };
    },
  });
  assert.deepEqual(asked, ["x"]);
  assert.equal(ok.length, 2);
});

const response = (status, body = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("registry の 5xx・429・届かないは聞き直し、3 度とも駄目なら投げる", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) throw new Error("ECONNRESET");
    if (calls === 2) return response(429);
    return response(503);
  };
  await assert.rejects(registryTimes(fetchImpl, 0)("x"), /3 度とも失敗: HTTP 503/);
  assert.equal(calls, 3);
});

test("聞き直して答えが来れば time を返す。scope 付きの名前は / を符号にする", async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return urls.length === 1 ? response(502) : response(200, { time: { "1.0.0": "t" } });
  };
  assert.deepEqual(await registryTimes(fetchImpl, 0)("@s/x"), { "1.0.0": "t" });
  assert.deepEqual(urls, [`${R}/@s%2Fx`, `${R}/@s%2Fx`]);
});

test("答えの読みが途中で切れたら聞き直す。time が null なら投げる", async () => {
  let calls = 0;
  const cut = async () => {
    calls += 1;
    return calls === 1 ? new Response("{\"time\":", { status: 200 }) : response(200, { time: { "1.0.0": "t" } });
  };
  assert.deepEqual(await registryTimes(cut, 0)("x"), { "1.0.0": "t" });
  assert.equal(calls, 2);
  await assert.rejects(registryTimes(async () => response(200, { time: null }), 0)("x"), /time が無い/);
});

test("404 は聞き直さずに投げる", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return response(404);
  };
  await assert.rejects(registryTimes(fetchImpl, 0)("x"), /HTTP 404/);
  assert.equal(calls, 1);
});

test("lock を 1 本も渡さない・読めない path は落とす", async () => {
  const quiet = { error: console.error, log: console.log };
  console.error = () => {};
  console.log = () => {};
  try {
    assert.equal(await main([]), 1);
    assert.equal(await main(["/no/such/package-lock.json"]), 1);
  } finally {
    Object.assign(console, quiet);
  }
});
