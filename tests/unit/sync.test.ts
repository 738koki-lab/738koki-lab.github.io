/** 仕様6章と13章の場面を、模擬の Google に対して確かめる。 */
import { beforeEach, expect, test } from "vitest";
import { ApiError, createRequest } from "../../src/core/google/http";
import { ADDED, type LedgerKind } from "../../src/core/schema";
import type { store as Store, StoredCopy, Link } from "../../src/core/store";
import { Engine, type EngineEnv } from "../../src/core/sync/engine";
import type { Cells, Operation, Part } from "../../src/core/sync/model";
import { ulid } from "../../src/core/ulid";
import { FakeGoogle } from "../fake-google";

let google: FakeGoogle;
let clock: number;
beforeEach(() => {
  google = new FakeGoogle();
  clock = Date.parse("2026-12-24T09:42:05Z");
  globalThis.fetch = google.fetch as typeof fetch;
});

/** 端末ごとの保存先 */
function memoryStore(): typeof Store {
  const kv = new Map<string, unknown>();
  const ops = new Map<string, Operation>();
  const c = <T>(v: T): T => structuredClone(v);
  const all = () => [...ops.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map(c);
  return {
    get: async (key: string) => c(kv.get(key)) as never,
    put: async (key: string, v: unknown) => void kv.set(key, c(v)),
    ops: async () => all(),
    putOps: async (...list: Operation[]) => list.forEach((o) => ops.set(o.id, c(o))),
    deleteOp: async (id: string) => void ops.delete(id),
    settle: async (kind: LedgerKind, copy: StoredCopy, finished: string | null, changed: Operation[]) => {
      kv.set(`copy/${kind}`, c(copy));
      changed.forEach((o) => ops.set(o.id, c(o)));
      if (finished) ops.delete(finished);
    },
    clear: async () => (kv.clear(), ops.clear()),
  } as typeof Store;
}

interface Device {
  engine: Engine;
  store: typeof Store;
  online: boolean;
  token: string | null;
  slept: number[];
}
async function device(store = memoryStore(), more: Partial<EngineEnv> = {}): Promise<Device> {
  let tail: Promise<unknown> = Promise.resolve();
  const d: Device = { store, online: true, token: "token-1", slept: [], engine: null! };
  d.engine = new Engine({
    request: createRequest(
      () => (d.token ? { value: d.token, expiresAt: Infinity } : null),
      () => (d.token = null),
    ),
    store,
    hasToken: () => !!d.token,
    online: () => d.online,
    now: () => clock++,
    sleep: async (ms) => void d.slept.push(ms),
    exclusive: <T,>(work: () => Promise<T>) => {
      const run = tail.then(work, work);
      tail = run.catch(() => {});
      return run;
    },
    announce: () => {},
    ...more,
  });
  await d.engine.load();
  return d;
}
const connected = async () => {
  const d = await device();
  await d.engine.connect();
  return d;
};
const offline = async (d: Device, work: () => Promise<unknown>) => {
  d.online = false;
  await work();
  d.online = true;
};
/** つながっていない間に記録し、まとめて送る。途中の送信と混ざらないようにする */
const item = (品名: string): Cells => ({ 種類: "試薬", 品名, 単位: "箱", KUCRS: "要らない" });
const add = (sheet: string, id: string, cells: Cells, more = {}): Part => ({ ledger: "stock", changes: [{ type: "add", sheet, id, cells, ...more }] });
const edit = (d: Device, id: string, set: Cells): Part => {
  const row = d.engine.getSnapshot().copies.stock["品目"]!.rows.find((r) => r.id === id)!;
  return { ledger: "stock", changes: [{ type: "edit", sheet: "品目", id, version: row.version, before: Object.fromEntries(Object.keys(set).map((k) => [k, row.cells[k] ?? null])), set }] };
};
const put = async (d: Device, label: string, ...parts: Part[]) => {
  await offline(d, () => d.engine.enqueue(label, parts));
  await d.engine.sync();
};
const names = () => google.records("stock", "品目").map((r) => r["品名"]);

test("最初につなぐと、フォルダと2つの台帳を作る", async () => {
  const d = await connected();
  const s = d.engine.getSnapshot();
  expect([s.phase, s.error, s.problems, s.ops]).toEqual(["ready", null, [], []]);
  expect([...google.files.values()].map((f) => [f.name, f.parents])).toEqual([
    ["ラボ台帳", []],
    ["ラボ台帳 試薬と消耗品", ["file-1"]],
    ["ラボ台帳 研究費と備品", ["file-1"]],
  ]);
  expect(google.records("funds", "業者").map((r) => [r["名前"], r["請求書も要る"], r["版"]])).toEqual([
    ["和研薬", "いいえ", 1],
    ["Amazon", "はい", 1],
  ]);
  expect(d.engine.setting("funds", "カード_書類の期限日数")).toBe("14");
  expect(d.engine.setting("funds", "メール_名乗り")).toBe("");
});

test("2台目は、同じ台帳につながり、変えた設定が届く", async () => {
  const a = await connected();
  const b = await connected();
  expect(google.files.size).toBe(3);
  await offline(a, () => a.engine.saveSetting("funds", "メール_名乗り", "〇〇大学の〇〇です。", "名乗りを変える"));
  expect(a.engine.setting("funds", "メール_名乗り")).toBe("〇〇大学の〇〇です。"); // 通信を待たずに出る
  expect(b.engine.setting("funds", "メール_名乗り")).toBe("");
  await a.engine.sync();
  await b.engine.sync();
  expect(b.engine.setting("funds", "メール_名乗り")).toBe("〇〇大学の〇〇です。");
  expect(a.engine.getSnapshot().ops).toEqual([]);
});

test("書いたのに応答が届かなくても、二重にならない", async () => {
  const d = await connected();
  google.failures.push({ match: /batchUpdate/, status: 0, afterWrite: true });
  await put(d, "足す", add("品目", ulid(), item("A")));
  expect(names()).toEqual(["A"]);
  const id = d.engine.getSnapshot().copies.stock["品目"]!.rows[0]!.id;
  google.failures.push({ match: /batchUpdate/, status: 503, afterWrite: true });
  await put(d, "直す", edit(d, id, { 品名: "B" }));
  expect(google.records("stock", "品目")).toMatchObject([{ 品名: "B", 版: 2, 更新者: "me@example.com" }]);
  expect(d.engine.getSnapshot().ops).toEqual([]);
  expect(d.slept.length).toBe(2);
});

test("別々の列の変更は合わせ、同じ列なら尋ねる", async () => {
  const a = await connected();
  const id = ulid();
  await put(a, "足す", add("品目", id, item("元の名前")));
  const b = await connected();
  await offline(b, () => b.engine.enqueue("メモを書く", [edit(b, id, { メモ: "冷凍" })]));
  await put(a, "名前を直す", edit(a, id, { 品名: "Aの名前" }));
  await b.engine.sync();
  expect(google.records("stock", "品目")).toMatchObject([{ 品名: "Aの名前", メモ: "冷凍", 版: 3 }]);

  await a.engine.sync();
  await offline(b, () => b.engine.enqueue("名前を直す", [edit(b, id, { 品名: "Bの名前", 単位: "本" })]));
  await offline(b, () => b.engine.enqueue("ほかの品", [add("品目", ulid(), item("別の品"))]));
  await put(a, "名前を直す", edit(a, id, { 品名: "Aの次の名前" }));
  await b.engine.sync();
  const [op] = b.engine.getSnapshot().ops;
  expect(op!.conflict).toMatchObject({ trashed: false, by: "me@example.com", columns: [{ name: "品名", mine: "Bの名前", theirs: "Aの次の名前" }] });
  expect(names()).toEqual(["Aの次の名前", "別の品"]); // ほかの送信待ちは先に送る

  await b.engine.resolve(op!.id, { 品名: "theirs" }, false);
  await b.engine.sync();
  expect(google.records("stock", "品目")[0]).toMatchObject({ 品名: "Aの次の名前", 単位: "本" });
  expect(b.engine.getSnapshot().ops).toEqual([]);
});

test("相手がごみ箱に入れた行は、戻すかやめるかを選ぶ", async () => {
  for (const revive of [true, false]) {
    google.files.clear();
    const a = await connected();
    const id = ulid();
    await put(a, "足す", add("品目", id, item("X")));
    const b = await connected();
    await offline(b, () => b.engine.enqueue("直す", [edit(b, id, { メモ: "m" })]));
    await put(a, "ごみ箱", edit(a, id, { 削除日時: "2026-12-24T18:00:00+09:00" }));
    await b.engine.sync();
    const [op] = b.engine.getSnapshot().ops;
    expect(op!.conflict!.trashed).toBe(true);
    await b.engine.resolve(op!.id, {}, revive);
    await b.engine.sync();
    expect(google.records("stock", "品目")[0]).toMatchObject(revive ? { メモ: "m", 削除日時: null } : { メモ: null, 削除日時: "2026-12-24T18:00:00+09:00" });
    expect(b.engine.getSnapshot().ops).toEqual([]);
  }
});

test("つながらない間の記録を、順に送る。同じ行への操作が続いてもよい", async () => {
  const d = await connected();
  const id = ulid();
  d.online = false;
  await d.engine.enqueue("足す", [add("品目", id, item("1"))]);
  await d.engine.enqueue("直す", [edit(d, id, { 品名: "2" })]);
  await d.engine.enqueue("直す", [edit(d, id, { 品名: "3", メモ: "x" })]);
  expect(d.engine.getSnapshot().copies.stock["品目"]!.rows[0]!.cells).toMatchObject({ 品名: "3", メモ: "x" });
  expect(d.engine.getSnapshot().ops.length).toBe(3);
  // 画面を閉じて開き直しても残る
  const again = await device(d.store);
  expect(again.engine.getSnapshot().ops.length).toBe(3);
  await again.engine.sync();
  expect(google.records("stock", "品目")).toMatchObject([{ 品名: "3", メモ: "x", 版: 3 }]);
  expect(again.engine.getSnapshot().ops).toEqual([]);
});

test("2台が同時に登録しても、管理番号は重ならない", async () => {
  const a = await connected();
  const b = await connected();
  const number = { number: { kind: "reagent" as const, year: 2026 } };
  const [first, second] = [ulid(), ulid()];
  // a が書く直前に、b の行が入る（b の ID のほうが先）
  await offline(a, () => a.engine.enqueue("登録", [add("試薬", second, { 品目ID: "i" }, number)]));
  google.before = (line) => {
    if (!/batchUpdate/.test(line)) return;
    google.before = null;
    google.push("stock", "試薬", { ID: first, 版: 1, 管理番号: "R26-0001", 品目ID: "i" });
  };
  await a.engine.sync();
  expect(google.records("stock", "試薬").map((r) => r["管理番号"])).toEqual(["R26-0001", "R26-0002"]);
  await put(b, "登録", { ledger: "stock", changes: [ulid(), ulid()].map((id) => ({ type: "add" as const, sheet: "試薬", id, cells: { 品目ID: "i" }, ...number })) });
  expect(google.records("stock", "試薬").map((r) => r["管理番号"])).toEqual(["R26-0001", "R26-0002", "R26-0003", "R26-0004"]);
});

test("片方の台帳だけ書けたら、残りだけをやり直す", async () => {
  const d = await connected();
  const fund: Part = { ledger: "funds", changes: [{ type: "add", sheet: "業者", id: ulid(), cells: { 名前: "代理店A", 注文のしかた: "メール", 請求書も要る: "いいえ" } }] };
  const funds = d.engine.getSnapshot().link!.files.funds;
  for (let i = 0; i < 6; i++) google.failures.push({ match: new RegExp(`${funds}:batchUpdate`), status: 500 });
  await put(d, "両方", fund, add("品目", ulid(), item("A")));
  expect(names()).toEqual(["A"]);
  expect(d.engine.getSnapshot()).toMatchObject({ error: "retry", ops: [{ parts: [{ ledger: "stock", done: true }, { ledger: "funds" }] }] });
  expect(d.slept.length).toBe(5);
  [1, 2, 4, 8, 16].forEach((s, i) => expect(d.slept[i]! / (s * 1000)).toBeCloseTo(1.1, 0));
  await d.engine.sync();
  expect(names()).toEqual(["A"]);
  expect(google.records("funds", "業者").length).toBe(3);
  expect(d.engine.getSnapshot()).toMatchObject({ error: null, ops: [] });
});

test("トークンが切れたまま入力し、つなぎ直して送る", async () => {
  const d = await connected();
  google.tokens = new Set(["token-2"]);
  await d.engine.enqueue("足す", [add("品目", ulid(), item("A"))]);
  await d.engine.sync();
  expect(d.token).toBeNull();
  expect(d.engine.getSnapshot().ops.length).toBe(1);
  d.token = "token-2";
  await d.engine.connect();
  expect([names(), d.engine.getSnapshot().ops, d.engine.getSnapshot().error]).toEqual([["A"], [], null]);
});

test("エラーごとの扱い", async () => {
  const d = await connected();
  google.failures.push({ match: /batchGet/, status: 403, body: '{"error":{"details":[{"reason":"SERVICE_DISABLED"}]}}' });
  await d.engine.sync();
  expect(d.engine.getSnapshot().error).toBe("api-off");
  google.failures.push({ match: /batchGet/, status: 429 }, { match: /batchGet/, status: 0 });
  await d.engine.sync();
  expect(d.engine.getSnapshot().error).toBeNull();

  google.failures.push({ match: /batchUpdate/, status: 400, body: '{"error":{"message":"だめ"}}' });
  await put(d, "足す", add("品目", ulid(), item("A")));
  const [op] = d.engine.getSnapshot().ops;
  expect(op!.refused).toBe("400 だめ");
  await d.engine.sync();
  expect(names()).toEqual([]); // 自動では繰り返さない
  await d.engine.retry(op!.id);
  await d.engine.sync();
  expect(names()).toEqual(["A"]);
});

test("台帳がごみ箱にあれば知らせ、もとに戻せばそのまま続ける", async () => {
  const d = await connected();
  const id = d.engine.getSnapshot().link!.files.stock;
  google.files.get(id)!.trashed = true;
  await d.engine.connect();
  expect(d.engine.getSnapshot().phase).toBe("missing");
  google.files.get(id)!.trashed = false;
  await d.engine.searchAgain();
  expect(d.engine.getSnapshot().phase).toBe("ready");
  google.files.delete(id);
  await d.engine.connect();
  expect(d.engine.getSnapshot().phase).toBe("missing");
  const funds = d.engine.getSnapshot().link!.files.funds;
  await d.engine.recreate();
  const s = d.engine.getSnapshot();
  expect([s.phase, s.link!.files.funds]).toEqual(["ready", funds]);
  expect(s.link!.files.stock).not.toBe(id);
});

test("同じ目印の台帳が2つあれば、選んでもらう", async () => {
  await connected();
  const extra = google.addFile("stock", "もう1つ");
  const d = await connected();
  expect(d.engine.getSnapshot()).toMatchObject({ phase: "choose", link: null, candidates: { stock: [{ id: extra }, {}] } });
  const { candidates } = d.engine.getSnapshot();
  await d.engine.choose({ stock: candidates.stock![1]!.id, funds: candidates.funds![0]!.id });
  expect(d.engine.getSnapshot()).toMatchObject({ phase: "ready", link: { files: { stock: candidates.stock![1]!.id } } });
});

test("違うアカウントでつないだら、台帳に触れずに知らせる", async () => {
  const d = await connected();
  google.account = "other@example.com";
  await d.engine.connect();
  expect(d.engine.getSnapshot()).toMatchObject({ phase: "account", account: "other@example.com" });
  await d.engine.forget();
  expect(d.engine.getSnapshot()).toMatchObject({ phase: "unlinked", link: null as Link | null });
});

test("本人がシートを直しても動く", async () => {
  const d = await connected();
  await put(d, "足す", add("品目", ulid(), item("A")), add("品目", ulid(), item("B")));
  // 左に列を足し、値を書き換える
  const sheet = google.sheet("stock", "品目");
  sheet.columnCount++;
  sheet.rows.forEach((r, i) => r.unshift(i ? "自分用" : "自分の列"));
  google.edit("stock", "品目", 1, { 単価: "12,400円" });
  google.edit("stock", "品目", 2, { 単価: "未定" });
  await d.engine.sync();
  const s = d.engine.getSnapshot();
  expect(s.copies.stock["品目"]!.rows.map((r) => [r.cells["単価"], !!r.bad])).toEqual([[12400, false], [null, true]]);
  expect(s.problems).toEqual([{ sheet: "品目", row: 3, column: "単価", kind: "value" }]);
  await put(d, "直す", edit(d, s.copies.stock["品目"]!.rows[0]!.id, { 品名: "A2", メモ: "m" }));
  expect(google.records("stock", "品目")[0]).toMatchObject({ 自分の列: "自分用", 品名: "A2", メモ: "m", 単価: "12,400円" });

  // 見出しを消すと、そのシートへの書き込みを止める
  sheet.rows = google.sheet("stock", "品目").rows;
  google.sheet("stock", "品目").rows[0]![2] = "なまえ";
  await put(d, "足す", add("品目", ulid(), item("C")));
  expect(d.engine.getSnapshot().problems).toContainEqual({ sheet: "品目", row: null, column: "品名", kind: "header-missing" });
  expect(d.engine.getSnapshot().ops[0]!.refused).toMatch(/見出し/);
  expect(google.sheet("stock", "品目").rows.length).toBe(3);
});

test("シートが消されたら、次の読み込みで作り直す", async () => {
  const d = await connected();
  const file = google.files.get(d.engine.getSnapshot().link!.files.stock)!;
  file.sheets = file.sheets.filter((s) => s.title !== "試薬");
  await d.engine.sync();
  expect(d.engine.getSnapshot().error).toBeNull();
  expect(google.sheet("stock", "試薬").rows.length).toBe(1);
});

test("台帳のほうが新しければ、読むだけにする", async () => {
  const d = await connected();
  google.edit("stock", "設定", 1, { 値: "4" });
  await d.engine.sync();
  expect(d.engine.getSnapshot().readOnly).toBe(true);
  await put(d, "足す", add("品目", ulid(), item("A")));
  expect(names()).toEqual([]);
  expect(d.engine.getSnapshot().ops.length).toBe(1);
});

test("トークンがなければ通信しない", async () => {
  const d = await connected();
  d.token = null;
  const before = google.log.length;
  await d.engine.sync();
  expect(google.log.length).toBe(before);
  const request = createRequest(() => null, () => {});
  await expect(request("https://sheets.googleapis.com/")).rejects.toBeInstanceOf(ApiError);
});

test("つながらない2台で下限を下回っても、依頼は1件だけ。在庫が足りていれば出さない", async () => {
  const id = ulid();
  const move = (n: number) => ({ type: "add" as const, sheet: "消耗品の出入り", id: ulid(), cells: { 品目ID: id, 増減: n, 日時: "2026-12-24T09:40:00+09:00", 理由: n > 0 ? "届いた" : "取り出した" } });
  const ask = () => ({ type: "add" as const, sheet: "再発注の依頼", id: ulid(), cells: { 品目ID: id, 数: 5, 依頼日時: "2026-12-24T09:40:00+09:00", 依頼者: "me@example.com", きっかけ: "下限", 状態: "依頼中" }, unlessStocked: id });
  const a = await connected();
  await put(a, "追加", { ledger: "stock", changes: [{ type: "add", sheet: "品目", id, cells: { ...item("チップ"), 種類: "消耗品", 棚番号: "C-0001", 下限: 3 } }, move(3)] });
  const b = await connected();
  a.online = b.online = false;
  for (const d of [a, b]) await d.engine.enqueue("取り出した", [{ ledger: "stock", changes: [move(-1), ask()] }]);
  expect(b.engine.getSnapshot().copies.stock["再発注の依頼"]!.rows).toHaveLength(1); // 送る前から画面に出る
  a.online = b.online = true;
  await a.engine.sync();
  await b.engine.sync();
  expect(google.records("stock", "消耗品の出入り").map((r) => r["増減"])).toEqual([3, -1, -1]);
  expect(google.records("stock", "再発注の依頼")).toHaveLength(1);
  await a.engine.sync();
  expect([a, b].map((d) => d.engine.getSnapshot().copies.stock["再発注の依頼"]!.rows.length)).toEqual([1, 1]);

  // 送る前に、ほかの端末が在庫を足していた
  google.edit("stock", "再発注の依頼", 1, { 状態: "発注済み" });
  await offline(a, () => a.engine.enqueue("取り出した", [{ ledger: "stock", changes: [move(-1), ask()] }]));
  google.push("stock", "消耗品の出入り", { ID: ulid(), 版: 1, 品目ID: id, 増減: 5, 日時: "2026-12-24T09:50:00+09:00", 理由: "届いた" });
  await a.engine.sync();
  expect(google.records("stock", "再発注の依頼")).toHaveLength(1);
  expect(a.engine.getSnapshot().ops).toEqual([]);
});

/** 版1の台帳に戻す。右端の列を外し、本人が足した列を1つ置く */
function downgrade(): void {
  for (const [title, names] of Object.entries(ADDED.stock)) {
    const sheet = google.sheet("stock", title);
    const keep = sheet.rows[0]!.map((h, i) => (names.some((c) => c.name === h) ? -1 : i)).filter((i) => i >= 0);
    sheet.rows = sheet.rows.map((r, n) => [...keep.map((i) => r[i] ?? null), n ? "自分のメモ" : "本人の列"]);
    sheet.columnCount = keep.length + 1;
  }
  const file = [...google.files.values()].find((f) => f.appProperties["labLedger"] === "stock")!;
  file.sheets = file.sheets.filter((s) => s.title !== "保管場所");
  const settings = google.sheet("stock", "設定").rows;
  settings.find((r) => r[0] === "台帳の版")![1] = "1";
}

test("版1の台帳には、右端に列を足す。本人の列と記録は変えず、2回目は何もしない", async () => {
  const a = await connected();
  const id = ulid();
  await put(a, "追加", { ledger: "stock", changes: [{ type: "add", sheet: "品目", id, cells: item("試薬A") }, { type: "add", sheet: "試薬", id: ulid(), cells: { 管理番号: "R26-0001", 品目ID: id } }] });
  downgrade();
  const old = structuredClone(google.records("stock", "試薬"));
  const [b, c] = [await device(), await device()];
  await b.engine.connect();
  await c.engine.connect();
  const now = google.records("stock", "試薬");
  expect(now).toHaveLength(1);
  expect(now[0]).toMatchObject({ ...old[0], 本人の列: "自分のメモ", 買った人: null });
  expect(google.sheet("stock", "試薬").rows[0]!.filter((h) => h === "買った人")).toHaveLength(1);
  expect(google.records("stock", "設定").find((r) => r["キー"] === "台帳の版")!["値"]).toBe("3");
  expect(google.records("stock", "保管場所")).toEqual([]); // 版3で足したシート
  expect(b.engine.getSnapshot().problems).toEqual([]);
  google.log = [];
  await b.engine.sync();
  expect(google.log.filter((l) => l.startsWith("POST"))).toEqual([]);
  await put(b, "直す", { ledger: "stock", changes: [{ type: "edit", sheet: "試薬", id: String(now[0]!["ID"]), version: 1, before: {}, set: { 開封した人: "佐藤" } }] });
  expect(google.records("stock", "試薬")[0]).toMatchObject({ 開封した人: "佐藤", 本人の列: "自分のメモ" });
});

test("共有された台帳は、本人が選ぶまで開けず、選ぶと自分の研究費の台帳と一緒に使える", async () => {
  await connected();
  const stock = [...google.files.values()].find((f) => f.appProperties["labLedger"] === "stock")!;
  const theirs = google.guest("partner@example.com");
  globalThis.fetch = theirs.fetch as typeof fetch;
  let invited: string | null = stock.id;
  const make = () => device(memoryStore(), { joining: () => invited, joined: () => (invited = null) });
  const b = await make();
  await b.engine.connect();
  expect(b.engine.getSnapshot()).toMatchObject({ phase: "join", invite: { file: stock.id, open: false } });
  expect(theirs.files.size).toBe(0); // 自分の台帳を、まだ作らない
  stock.people!.push({ id: "p1", type: "user", role: "writer", emailAddress: "partner@example.com" });
  theirs.pick(stock.id);
  await b.engine.connect();
  expect(b.engine.getSnapshot().invite!.open).toBe(true);
  await b.engine.join();
  expect(b.engine.getSnapshot()).toMatchObject({ phase: "ready", link: { files: { stock: stock.id } }, invite: null });
  expect(invited).toBeNull();
  expect([...theirs.files.values()].filter((f) => f.appProperties["labLedger"] === "stock")).toHaveLength(1);
  // もう1台では、リンクなしで同じ台帳になる
  const c = await make();
  await c.engine.connect();
  expect(c.engine.getSnapshot().link).toEqual(b.engine.getSnapshot().link);
  // 共有をやめられたら、作り直さずに知らせる
  stock.people = [];
  await b.engine.sync();
  expect(b.engine.getSnapshot().phase).toBe("missing");
});
