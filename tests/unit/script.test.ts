import { beforeEach, expect, test } from "vitest";
import { ulid } from "../../src/core/ulid";
import { FakeGoogle } from "../fake-google";
import { fakeScript, type FakeScript } from "../fake-script";
import { setupRequests } from "../../src/core/google/sheets";
import { deployId } from "../../src/script/talk";

const NOW = Date.parse("2026-12-24T18:42:00+09:00");
const KEY = "k".repeat(24);
let google: FakeGoogle;
let script: FakeScript;
const [reagentItem, supplyItem] = [ulid(1), ulid(2)];
const rows = (title: string) => google.records("stock", title);
const add = (title: string, id: string, cells: Record<string, string | number>) => google.push("stock", title, { ID: id, 版: 1, 更新日時: "2026-12-01T00:00:00+09:00", 更新者: "me@example.com", 操作: ulid(), ...cells });
const ask = (what: string, number: string, more: object = {}) => script.post({ do: what, key: KEY, number, name: "学生A", op: ulid(), ...more });

beforeEach(async () => {
  google = new FakeGoogle();
  const id = google.addFile("stock");
  google.handle("POST", `https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, "Bearer token-1", JSON.stringify({ requests: setupRequests("stock", [{ title: "シート1", sheetId: 0, columnCount: 26 }], NOW, "me@example.com") }));
  google.push("stock", "設定", { キー: "学生用の鍵", 値: KEY });
  google.push("stock", "設定", { キー: "知らせるメール", 値: "me@example.com\npartner@example.com" });
  add("品目", reagentItem, { 種類: "試薬", 品名: "KOD", 型番: "KMM-101", 単位: "箱", 単価: 21800, 業者: "代理店A", KUCRS: "要らない", いつもの数: 2, 有害性: "引火性" });
  add("品目", supplyItem, { 種類: "消耗品", 品名: "チップ", 単位: "箱", KUCRS: "要らない", 棚番号: "C-0001", 下限: 3, いつもの数: 5 });
  add("試薬", ulid(3), { 管理番号: "R26-0001", 品目ID: reagentItem, 納品日: "2026-12-01" });
  add("消耗品の出入り", ulid(4), { 品目ID: supplyItem, 増減: 3, 日時: "2026-12-01T09:00:00+09:00", 理由: "数え直した" });
  script = await fakeScript(google, id, NOW);
});

test("鍵が違えば何も見せず、合えば、単価と業者を除いて見せる", () => {
  expect(script.post({ do: "look", key: "ちがう", number: "R26-0001" })).toMatchObject({ ok: false, stale: true });
  google.edit("stock", "設定", 2, { 値: null });
  expect(script.post({ do: "look", key: "", number: "R26-0001" })).toMatchObject({ ok: false, stale: true }); // 鍵を決めていなければ、空の鍵でも通さない
  google.edit("stock", "設定", 2, { 値: KEY });
  const got = script.post({ do: "look", key: KEY, number: "R26-0001" });
  expect(got.card).toMatchObject({ name: "KOD", state: "未開封", left: 1, count: 2, hazards: ["引火性"], requested: null });
  expect(JSON.stringify(got)).not.toMatch(/21800|代理店A|me@example/);
  expect(ask("look", "R26-9999").error).toContain("見つかりません");
  for (const bad of ["", "{", "[]", "null", JSON.stringify({ do: "toString", key: KEY })]) expect(script.post(bad).ok).toBe(false);
});

test("開封と使い切りを記録し、送り直しても二重にならず、取り消せる", () => {
  const op = ulid();
  expect(ask("open", "R26-0001", { op }).card.state).toBe("開封中");
  expect(ask("open", "R26-0001", { op }).card.state).toBe("開封中"); // 返事が届かず、もう一度送った
  expect(rows("試薬")[0]).toMatchObject({ 開封日: "2026-12-24", 開封した人: "学生A", 版: 2, 更新者: "学生用の画面", 操作: op });
  expect(ask("open", "R26-0001").error).toContain("もう開封");
  expect(ask("undo", "R26-0001", { target: op, was: "未開封" }).card.state).toBe("未開封");
  expect(rows("試薬")[0]).toMatchObject({ 開封日: null, 開封した人: null, 版: 3 });
  expect(ask("finish", "R26-0001").ok).toBe(false);
  ask("open", "R26-0001");
  const end = ulid();
  expect(ask("finish", "R26-0001", { op: end }).card.state).toBe("使い切り");
  expect(ask("undo", "R26-0001", { target: end, was: "開封中" }).card.state).toBe("開封中");
  // そのあとでほかの人が直したら、取り消さない
  const last = ulid();
  ask("finish", "R26-0001", { op: last });
  google.edit("stock", "試薬", 1, { 操作: ulid(), 版: 9 });
  expect(ask("undo", "R26-0001", { target: last }).ok).toBe(false);
  expect(ask("open", "R26-0001", { name: " " }).ok).toBe(false);
});

test("キットは、使った数で減り、下限を prep で見て依頼し、使い切りまで記録する。取り消せる", () => {
  const kit = ulid(9);
  const [a, b] = [ulid(10), ulid(11)];
  add("保管場所", "P1", { 名前: "冷蔵庫1", 並び順: 1 });
  add("保管場所", "P2", { 名前: "冷凍庫A", 並び順: 2 });
  add("品目", kit, { 種類: "試薬", 品名: "抽出キット", 単位: "箱", KUCRS: "要らない", 中身の数: 96, 中身の単位: "prep", 下限: 24, 場所ID: "P1" });
  add("試薬", a, { 管理番号: "R26-0007", 品目ID: kit, 中身の数: 96 });
  add("試薬", b, { 管理番号: "R26-0008", 品目ID: kit, 中身の数: 20, 場所ID: "P2" });
  const look = (n: string) => script.post({ do: "look", key: KEY, number: n }).card;
  expect(look("R26-0007")).toMatchObject({ inner: { left: 96, full: 96, unit: "prep" }, place: "冷蔵庫1", left: 2, count: 1 });
  expect(look("R26-0008").place).toBe("冷凍庫A");
  for (const count of [0, 97, 1.5, "3"]) expect(ask("use", "R26-0007", { count }).ok).toBe(false);
  const first = ulid();
  expect(ask("use", "R26-0007", { count: 90, op: first }).card).toMatchObject({ state: "開封中", inner: { left: 6 }, requested: null }); // 6 + 20 = 26
  expect(ask("use", "R26-0007", { count: 90, op: first }).card.inner.left).toBe(6); // 送り直し
  const last = ulid();
  expect(ask("use", "R26-0007", { count: 6, op: last }).card).toMatchObject({ state: "使い切り", inner: { left: 0 }, requested: { count: 1 } }); // 残りは 20
  expect(rows("試薬").find((r) => r["ID"] === a)).toMatchObject({ 使い切った人: "学生A", 終わり方: "使い切り" });
  expect(rows("消耗品の出入り").at(-1)).toMatchObject({ 試薬ID: a, 増減: -6, 理由: "使った" });
  expect(ask("undo", "R26-0007", { target: last, was: "開封中" }).card).toMatchObject({ state: "開封中", inner: { left: 6 }, requested: null });
  expect(ask("undo", "R26-0007", { target: first, was: "未開封" }).card).toMatchObject({ state: "開封中", inner: { left: 96 } }); // そのあとに直された行には触れない
  const other = ulid();
  expect(ask("use", "R26-0008", { count: 5, op: other }).card).toMatchObject({ state: "開封中", inner: { left: 15 } });
  expect(ask("undo", "R26-0008", { target: other, was: "未開封" }).card).toMatchObject({ state: "未開封", inner: { left: 20 } });
  expect(ask("use", "R26-0001", { count: 1 }).ok).toBe(false); // 中身を数えない品
});

test("取り出すと下限で依頼が1件だけでき、取り消すと依頼も消える", () => {
  const op = ulid();
  expect(ask("take", "C-0001", { op }).card).toMatchObject({ left: 2, requested: { by: "学生A", count: 5 } });
  ask("take", "C-0001");
  expect(rows("再発注の依頼").filter((r) => !r["削除日時"])).toHaveLength(1);
  expect(ask("undo", "C-0001", { target: op }).card).toMatchObject({ left: 2, requested: null });
  ask("take", "C-0001");
  ask("take", "C-0001");
  expect(ask("take", "C-0001").error).toContain("在庫");
});

test("依頼の文字は、そのままの文字として入る。数の範囲を確かめる", () => {
  expect(ask("request", "R26-0001", { count: 0, note: "" }).ok).toBe(false);
  expect(ask("request", "R26-0001", { count: 1e9, note: "" }).ok).toBe(false);
  expect(ask("request", "R26-0001", { count: 3, note: '=HYPERLINK("https://example.com")\n急ぎ', name: "=1+1" }).card.requested).toEqual({ by: "=1+1", count: 3, day: "2026-12-24" });
  expect(rows("再発注の依頼")[0]).toMatchObject({ 数: 3, 依頼者: "=1+1", メモ: '=HYPERLINK("https://example.com") 急ぎ', 状態: "依頼中", 管理番号: "R26-0001" });
  expect(ask("request", "R26-0001", { count: 3, note: "" }).error).toContain("もう再発注");
});

test("依頼と発注をまとめて1通で知らせる。前からあるものと、知らせ終えたものは送らない", () => {
  ask("request", "R26-0001", { count: 2, note: "" });
  expect(script.post({ do: "ping", key: KEY, number: "" })).toMatchObject({ ok: true, notifying: false });
  script.start();
  script.start();
  expect(script.triggers).toEqual(["notifyByMail"]);
  expect(script.mails).toEqual([]);
  expect(script.post({ do: "ping", key: KEY, number: "" })).toMatchObject({ notifying: true });
  ask("take", "C-0001");
  // 送れなければ、次の回にもう一度送る
  script.mailFails = true;
  expect(() => script.tick()).toThrow();
  script.mailFails = false;
  google.edit("stock", "再発注の依頼", 1, { 状態: "発注済み", 発注日: "2026-12-24", 発注日時: "2026-12-24T18:45:00+09:00", 発注した人: "partner@example.com", 支出ID: ulid() });
  google.push("stock", "設定", { キー: "名前:partner@example.com", 値: "相手" });
  script.tick();
  script.tick();
  expect(script.mails).toHaveLength(1);
  expect(script.mails[0]).toMatchObject({ to: "me@example.com,partner@example.com", subject: "【ラボ台帳】再発注の依頼 1件、発注 1件" });
  expect(script.mails[0]!.body).toContain("・チップ　5箱\n　学生A、12/24 18:42");
  expect(script.mails[0]!.body).toContain("・KOD（KMM-101）　2箱\n　相手、12/24 18:45");
  expect(script.mails[0]!.body).not.toContain("21800");
});

test("知らせた控えが多くても、値の大きさの上限に収まる", () => {
  script.start();
  for (let i = 0; i < 450; i++) add("再発注の依頼", ulid(), { 品目ID: supplyItem, 数: 1, 依頼日時: "2026-12-24T09:00:00+09:00", 依頼者: "学生A", きっかけ: "手で", 状態: "依頼中" });
  script.tick();
  script.tick();
  expect(script.mails).toHaveLength(1);
});

test("アドレスから ID を取り出す", () => {
  const id = "AKfycb" + "x".repeat(60);
  expect(deployId(` https://script.google.com/macros/s/${id}/exec `)).toBe(id);
  expect(deployId(`https://script.google.com/a/macros/example.ac.jp/s/${id}/exec`)).toBe(id);
  for (const bad of [`https://script.google.com/macros/s/${id}/dev`, `https://example.com/macros/s/${id}/exec`, "https://script.google.com/home"]) expect(deployId(bad)).toBeNull();
});
