import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import vectors from "../../docs/test-vectors.json";
import { addRow, balance, BASIC_ITEMS, cardBlocked, cardDue, cardPapers, claimDue, deadlineOf, deadlineText, editRow, inState, judgeShift, parseMonths, payNotes, PRIOR, readBook, remainText, restoreFund, shiftLimitOf, shiftOf, shiftText, statusOf, todosOf, toSpend, trashFund, trashList, type Book, type Spend } from "../../src/core/book";
import { allTables, detailTable, summaryTable, toCsv, toXlsx } from "../../src/core/export";
import { overlay, type Cells, type Change, type Copy, type Row } from "../../src/core/sync/model";
import { addDays } from "../../src/core/time";

const today = vectors.今日;
let n = 0;
const row = (cells: Cells): Row => ({ id: String(cells["ID"] ?? `r${String(++n).padStart(4, "0")}`), version: 1, cells });
const sheet = (rows: Row[]) => ({ rows, problems: [] });
const fund = (name: string, cells: Cells = {}) =>
  row({ ID: name, 名前: name, 種類: "科研費（基金）", 立場: "代表", 開始日: "2025-04-01", 終了日: "2029-03-31", 年度末の残り: "続けて使える", 流用の決まり: "科研費の決まり", 色: 1, 並び順: 1, 状態: "使用中", ...cells });
const alloc = (研究費ID: string, 年度: number, 費目: string, 計画額: number, more: Cells = {}) => row({ 研究費ID, 年度, 費目, 計画額, ...more });
const spend = (研究費ID: string, 費目: string, 金額: number, more: Cells = {}) =>
  row({ 研究費ID, 費目, 金額, 日付: "2026-12-01", 年度: 2026, 品名: "品", 数: 1, 支払い方法: "公費払い", 品物: "いいえ", ...more });
const ORDERED = { 品物: "はい" };
const copyOf = (研究費: Row[], 配分: Row[], 支出: Row[], more: Copy = {}): Copy => ({ 研究費: sheet(研究費), 配分: sheet(配分), "購入・支出": sheet(支出), ...more });

test("使える額：5つの研究費", () => {
  const list = vectors.使える額.研究費;
  const [funds, allocs, spends]: [Row[], Row[], Row[]] = [[], [], []];
  for (const f of list) {
    funds.push(fund(f.研究費, { 種類: f.種類, 立場: f.立場, 開始日: f.開始日, 終了日: f.終了日, 年度末の残り: f.年度末の残り, 流用の決まり: f.立場 ? "科研費の決まり" : "制限なし" }));
    for (const [item, v] of Object.entries(f.費目) as [string, { 配分: number; 使用済み: number; 発注中: number }][]) {
      allocs.push(alloc(f.研究費, 2026, item, v.配分, { 繰越額: 0 }));
      spends.push(spend(f.研究費, item, v.使用済み), ...(v.発注中 ? [spend(f.研究費, item, v.発注中, ORDERED)] : []));
    }
  }
  // 数えないもの：ごみ箱、読めない行、ほかの年度
  spends.push(spend("校費", "物品費", 999, { 削除日時: "2026-12-01T00:00:00+09:00" }), { ...spend("校費", "物品費", 999), bad: true }, spend("校費", "物品費", 999, { 年度: 2025 }));
  const book = readBook(copyOf(funds, allocs, spends));
  for (const f of list) {
    const own = book.funds.find((x) => x.name === f.研究費)!;
    const b = balance(book, own, 2026);
    expect(Object.fromEntries(b.items.map((i) => [i.item, { 配分: i.alloc, 使用済み: i.used, 発注中: i.ordered, 残り: i.left }]))).toEqual(f.費目);
    expect([b.alloc, b.used, b.ordered, b.left]).toEqual([f.配分, f.使用済み, f.発注中, f.使える額]);
    expect(deadlineOf(own, today)).toBe(f.期限);
    expect(deadlineText(f.期限, today)).toEqual({ text: f.期限の表示, warn: f.期限を警告色にする });
  }
  expect(book.funds.reduce((a, f) => a + balance(book, f, 2026).left, 0)).toBe(vectors.使える額.合計);
  expect(toSpend(book, today).amount).toBe(vectors.使える額["3月31日までに使う額"]);
});
test.each(vectors.期限の表示)("期限の表示 $期限", (v) => expect(deadlineText(v.期限, today)).toEqual({ text: v.表示, warn: v.警告色 }));
test.each(vectors.残りの表示)("残りの表示 $残り", (v) => expect(remainText(v.残り)).toEqual({ text: v.表示, warn: v.警告色 }));

test("学内の締切は、使えなくなる研究費か、今年度で終わる研究費でだけ、今年度の日付を比べる", () => {
  const f = { carries: false, end: "2029-03-31", closing: "2027-02-26" };
  expect(deadlineOf(f, today)).toBe("2027-02-26");
  expect(deadlineOf({ ...f, closing: "2026-02-26" }, today)).toBe("2027-03-31");
  expect(deadlineOf({ ...f, carries: true }, today)).toBe("2029-03-31");
  expect(deadlineOf({ carries: true, end: "2027-03-31", closing: "2027-02-26" }, today)).toBe("2027-02-26");
  expect(deadlineOf({ carries: false, end: "2026-09-30", closing: null }, today)).toBe("2026-09-30");
});

test("繰越：自動の額、手で入れた額、年度をまたいだ発注", () => {
  const v = vectors.繰越;
  const before = Object.entries(v.前の年度) as [string, { 配分: number; 使用済み: number }][];
  const spends = before.map(([item, x]) => spend("A", item, x.使用済み, { 年度: 2025 }));
  const allocs = before.map(([item, x]) => alloc("A", 2025, item, x.配分));
  const next = (manual?: Record<string, number>) => readBook(copyOf([fund("A")], [...allocs, ...BASIC_ITEMS.map((i) => alloc("A", 2026, i, 0, manual ? { 繰越額: manual[i]! } : {}))], spends));
  const auto = next();
  const b = balance(auto, auto.funds[0]!, 2026);
  expect(Object.fromEntries(b.items.map((i) => [i.item, i.carry]))).toEqual(v.自動の繰越額);
  expect([b.carry, b.carryGap]).toEqual([v.合計, null]);
  const manual = next(v.手で入れた例);
  expect(balance(manual, manual.funds[0]!, 2026).carryGap).toBe(v.手で入れた合計との差);
  const off = next({ ...v.手で入れた例, 物品費: 200000 });
  expect(todosOf(off, today, [])).toMatchObject([{ name: "繰越の額を確かめる", detail: "A　自動の額より 47,600円 少ない" }]);
  // 使えなくなる研究費は、自動では繰り越さない
  const gone = readBook(copyOf([fund("A", { 種類: "科研費（補助金）", 年度末の残り: "使えなくなる" })], allocs, spends));
  expect(balance(gone, gone.funds[0]!, 2026).left).toBe(0);

  for (const c of v.年度をまたいだ発注) {
    const { 前の年度: p, 新しい年度: q } = c;
    const list = [spend("A", "物品費", p.使用済み, { 年度: 2025 }), spend("A", "物品費", p.発注中, { 年度: 2025, ...ORDERED }), spend("A", "物品費", q.使用済み), spend("A", "物品費", q.発注中, ORDERED)];
    const book = readBook(copyOf([fund("A")], [alloc("A", 2025, "物品費", p.配分), alloc("A", 2026, "物品費", q.計画額)], list));
    const r = balance(book, book.funds[0]!, 2026);
    expect([r.carry, r.left], c.例).toEqual([c.自動の繰越額, c.新しい年度の使える額]);
  }
});

test.each(vectors.流用の上限)("流用の上限 $直接経費の総額", (v) => expect(shiftLimitOf(v.直接経費の総額)).toBe(v.上限));
test.each(vectors.流用)("流用：$例", (v) => {
  const plan = v.計画 as Record<string, number>;
  const use = v.使用済みと発注中 as Record<string, number>;
  const book = readBook(copyOf([fund("A", { 直接経費の総額: v.直接経費の総額 })], BASIC_ITEMS.map((i) => alloc("A", 2025, i, plan[i]!)), BASIC_ITEMS.map((i) => spend("A", i, use[i]!))));
  const r = shiftOf(book, book.funds[0]!, 2026);
  if (v.判定 === "計算しない") {
    expect(r.kind).toBe("incomplete");
    expect(shiftText(book, book.funds[0]!, 2026)!.text).toBe(`${v.表示}。`);
    return;
  }
  const want = { judge: v.判定, change: v.いちばん大きい変化, item: v.費目, way: v.向き, limit: v.上限 };
  expect(judgeShift(plan, use, v.上限!)).toEqual(want);
  expect(r).toEqual({ kind: "ok", shift: want });
});
test("流用：分担者の分を数え、分担金と制限のない研究費では計算しない", () => {
  const v = vectors.分担者がいるとき;
  const items = Object.entries(v.費目);
  const allocs = items.map(([i, x]) => alloc("A", 2026, i, x.計画額, { 繰越額: x.繰越額, 分担者へ渡す額: x.渡す額, 分担者が使った額: x.分担者が使った額 }));
  const spends = items.flatMap(([i, x]) => [spend("A", i, x.使用済み), spend("A", i, x.発注中, ORDERED)]);
  const book = readBook(copyOf([fund("A", { 研究分担者: "はい", 種類: "科研費（補助金）" })], allocs, spends));
  expect(balance(book, book.funds[0]!, 2026).left).toBe(v.使える額);
  const x = v.流用で数える額;
  expect(judgeShift({ 物品費: 0, 旅費: 0 }, x, 1)).toMatchObject({ change: x.物品費 });
  // 計画 200万・100万 に対し、実績 100万・38万 なので、計画の中
  expect(shiftOf(book, book.funds[0]!, 2026)).toMatchObject({ kind: "ok", shift: { judge: "なし" } });
  const kind = (cells: Cells) => {
    const b = readBook(copyOf([fund("A", cells)], allocs, spends));
    return [shiftOf(b, b.funds[0]!, 2026).kind, shiftText(b, b.funds[0]!, 2026)?.text];
  };
  expect(kind({ 立場: "分担" })[0]).toBe("off");
  expect(kind({ 種類: "科研費以外", 立場: null, 流用の決まり: "制限なし" })).toEqual(["off", undefined]);
  expect(kind({ 種類: "科研費以外", 立場: null, 流用の決まり: "上限額", 流用の上限額: 100 })[0]).toBe("ok");
});

const plainRules = readBook({}).rules;
test.each(vectors.立替払いの期限)("立替の期限 $支払った日 $費目", (v) => expect(claimDue({ date: v.支払った日, item: v.費目 }, plainRules)).toBe(v.期限));
test.each(vectors.法人カード)("法人カード $使った日 $業者", (v) => {
  expect(cardDue({ date: v.使った日, goods: v.品物, delivered: v.納品日 }, plainRules)).toBe(v.期限);
  expect(cardBlocked(v.使った日, plainRules)).toBe(v.使えない月);
  expect(cardPapers(v.業者, { invoiceVendors: new Set(v.請求書も要る ? [v.業者] : []) })).toEqual(v.書類);
});
test("状態の表示", () => {
  for (const v of vectors.状態の表示 as Record<string, any>[]) {
    const r = spend("A", v["費目"], 1000, { ID: "s", 日付: v["日付"], 品物: v["品物"] ? "はい" : "いいえ", 支払い方法: v["支払い方法"], 業者: "店", 納品日: v["納品日"] ?? null, 検収日: v["検収日"] ?? null, 立替の申請日: v["申請日"] ?? null, 立替の入金日: v["入金日"] ?? null, 領収書の提出日: v["領収書"] ?? null });
    const book = readBook(copyOf([fund("A")], [], [r], { 業者: sheet([row({ 名前: "店", 請求書も要る: v["請求書も要る"] ? "はい" : "いいえ" })]), 備品: sheet(v["番号待ち"] ? [row({ 支出ID: "s" })] : []) }));
    expect(statusOf(book.spends[0]!, book).map((x) => x.text), JSON.stringify(v)).toEqual(v["表示"]);
  }
});
const only = (cells: Cells): [Spend, Book] => {
  const b = readBook(copyOf([fund("A")], [], [spend("A", "物品費", 1000, cells)]));
  return [b.spends[0]!, b];
};
test("状態での絞り込み", () => {
  const states = (cells: Cells) => (["やることあり", "発注中", "完了"] as const).filter((x) => inState(...([only(cells)[0], x, only(cells)[1]] as const)));
  expect(states({})).toEqual(["完了"]);
  expect(states(ORDERED)).toEqual(["発注中"]);
  expect(states({ 支払い方法: "立替払い" })).toEqual(["やることあり"]);
  expect(states({ 支払い方法: "立替払い", 立替の申請日: today })).toEqual([]);
  expect(states({ 支払い方法: "立替払い", 立替の入金日: today })).toEqual(["完了"]);
  expect(states({ 支払い方法: "法人カード", ...ORDERED })).toEqual(["発注中"]);
});

test("やること：段階2の分を、期限の近い順に並べる", () => {
  const v = vectors.ホームのやること.filter((x) => x.名前 === "立替払いを申請する");
  const spends = [
    spend("A", "その他", 14000, { 品名: "学会参加費（3月の大会）", 日付: "2026-12-18", 支払い方法: "立替払い" }),
    spend("A", "物品費", 6820, { 品名: "USB ハブ・ケーブル類", 日付: "2026-12-12", 支払い方法: "立替払い" }),
    spend("A", "旅費", 1, { 支払い方法: "立替払い" }),
    spend("A", "物品費", 1, { 品名: "届いた品", 品物: "はい", 納品日: today }),
    spend("A", "物品費", 1, { 品名: "去年の発注", 年度: 2025, ...ORDERED }),
    spend("A", "物品費", 1, { 品名: "トナー", 支払い方法: "法人カード", 日付: "2026-12-10" }),
    spend("A", "物品費", 1, { 支払い方法: "法人カード", ...ORDERED }),
  ];
  const book = readBook(copyOf([fund("A")], [alloc("A", 2025, "物品費", 1)], spends));
  const list = todosOf(book, today, ["「配分」の3行目"]);
  expect(list.filter((t) => t.name === "立替払いを申請する").map((t) => ({ 名前: t.name, 補足: t.detail, 期限: t.due }))).toEqual(v.map(({ 名前, 補足, 期限 }) => ({ 名前, 補足, 期限 })));
  expect(list.map((t) => [t.name, t.due])).toEqual([
    ["法人カードの書類を出す", "2026-12-24"],
    ["立替払いを申請する", "2026-12-26"],
    ["立替払いを申請する", "2027-01-01"],
    ["台帳の読めない値を直す", null],
    ["検収を受ける", null],
    ["前の年度の発注を確かめる", null],
  ]);
});

test("支払い方法ごとの注意", () => {
  const book = readBook({ 業者: sheet([row({ 名前: "Amazon", 請求書も要る: "はい" })]) });
  const titles = (o: Partial<Parameters<typeof payNotes>[0]>) => payNotes({ method: "法人カード", date: "2026-12-22", item: "物品費", goods: true, delivered: null, vendor: "Amazon", amount: 1000, ...o }, book).map((x) => x.title);
  expect(titles({})).toEqual(["領収書と請求書は 届いてから14日以内に"]);
  expect(titles({ delivered: "2026-12-26", vendor: "店" })).toEqual(["領収書は 1月9日までに"]);
  expect(titles({ date: "2027-02-10" })[0]).toBe("2月と3月は、法人カードを使えません");
  expect(titles({ item: "旅費", goods: false })[0]).toBe("旅費には使えません");
  expect(titles({ method: "立替払い", date: "2026-12-24", amount: 500000 })).toEqual(["立替払請求書は 1月7日までに", "事前の承認が要ります"]);
  expect(titles({ method: "立替払い", item: "旅費" })).toEqual(["旅費システムで精算します"]);
  expect(titles({ method: "公費払い" })).toEqual([]);
  expect([parseMonths("2,3"), parseMonths("２月、３月"), parseMonths(""), parseMonths("13")]).toEqual([[2, 3], [2, 3], [], null]);
  const set = (キー: string, 値: string | null) => ({ 設定: sheet([{ id: キー, version: 0, cells: { キー, 値 } }]) });
  expect([readBook(set("カード_使えない月", null)).rules.cardMonths, readBook(set("立替_期限日数", "30")).rules.claimDays]).toEqual([[], 30]);
});

test("研究費をごみ箱に入れると支出も一緒に入り、まとめて戻る。先に入れてあった支出は戻らない", () => {
  const early = spend("A", "物品費", 1, { 削除日時: "2026-01-01T00:00:00+09:00", 品名: "先に消した" });
  let copy = copyOf([fund("A"), fund("B")], [alloc("A", 2026, "物品費", 1)], [spend("A", "物品費", 1), spend("B", "物品費", 1), early]);
  const run = (changes: Change[]) => (copy = overlay(copy, "funds", [{ id: "o", createdAt: 0, label: "", parts: [{ ledger: "funds", changes }] }]));
  const a = () => copy["研究費"]!.rows.find((r) => r.id === "A")!;
  run(trashFund(copy, a(), "2026-12-24T10:00:00+09:00"));
  expect([readBook(copy).funds.length, readBook(copy).spends.length, readBook(copy).allocs.length]).toEqual([1, 1, 0]);
  expect(trashList({ funds: copy, stock: {} }).map((t) => [t.name, t.with, t.blocked])).toEqual([["A", 1, false], ["先に消した", 0, true]]);
  run(restoreFund(copy, a()));
  expect([readBook(copy).funds.length, readBook(copy).spends.length, readBook(copy).allocs.length]).toEqual([2, 2, 1]);
  expect(trashList({ funds: copy, stock: {} }).map((t) => t.blocked)).toEqual([false]);
});
test("変更は、変わった列だけを送る", () => {
  const r = spend("A", "物品費", 100, { メモ: null });
  expect(editRow("購入・支出", r, { 金額: 100, メモ: "" })).toBeNull();
  expect(editRow("購入・支出", r, { 金額: 200, メモ: "" })).toEqual({ type: "edit", sheet: "購入・支出", id: r.id, version: 1, before: { 金額: 100, 削除日時: null }, set: { 金額: 200 } });
  expect(addRow("業者", "x", { 名前: "店", メモ: "", 電話: null })).toMatchObject({ cells: { 名前: "店" } });
});

test("書き出し", () => {
  const copy = copyOf([fund("A")], [alloc("A", 2026, "物品費", 5000)], [spend("A", "物品費", -1200, { 品名: '=SUM("a",1)', 日付: "2026-12-24", メモ: "1行目\n<2行目> & \u0001", 単価: 1100 }), spend("A", "その他", 300, { 品名: PRIOR, 日付: addDays(today, -300) })]);
  const book = readBook(copy);
  const csv = toCsv(detailTable(book, book.spends));
  expect(csv.startsWith("\ufeff日付,品名,")).toBe(true);
  expect(csv).toContain(`2026-12-24,"'=SUM(""a"",1)",`);
  expect(csv).toContain(",-1200,公費払い,完了,");
  expect(csv.split("\r\n").length).toBe(4);
  expect(summaryTable(book, book.spends).rows).toEqual([
    ["A", 2026, "物品費", 5000, -1200, 0, 6200],
    ["A", 2026, "その他", 0, 300, 0, -300],
  ]);
  const xlsx = toXlsx([detailTable(book, book.spends), summaryTable(book, book.spends), ...allTables({ funds: { ...copy, 設定: sheet([]) }, stock: { 設定: sheet([]) } })]);
  expect(String.fromCharCode(...xlsx.slice(0, 2))).toBe("PK");
  if (process.env["XLSX_OUT"]) writeFileSync(process.env["XLSX_OUT"], xlsx);
});
