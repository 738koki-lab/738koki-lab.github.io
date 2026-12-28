import { deflateRawSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import vectors from "../../docs/test-vectors.json";
import { advise, suggestFund } from "../../src/core/advise";
import { balance, readBook, todosOf, type Book } from "../../src/core/book";
import { templateTables, toXlsx } from "../../src/core/export";
import { IMPORT_KINDS, IMPORT_SHEETS, IMPORT_TITLES, importParts, readImport, type ImportColumn } from "../../src/core/import";
import { assetAsk, assetClass, assetNumber, autoRequest, finishReagent, moveStock, orderMail, mailto, noticesOf, onHand, ordersOf, placeOf, readStock, setLeft, stockLeft, receive, requestReason, seenAfter, splitAmount, stockTodos, unitPrice, type Context } from "../../src/core/stock";
import { overlay, type Cells, type Copy, type Part, type Row } from "../../src/core/sync/model";
import { readXlsx } from "../../src/core/xlsx-read";

const today = vectors.今日;
let n = 0;
const row = (cells: Cells): Row => ({ id: String(cells["ID"] ?? `r${String(++n).padStart(4, "0")}`), version: 1, cells });
const sheet = (rows: Row[]) => ({ rows, problems: [] });
const fund = (name: string, cells: Cells) => row({ ID: name, 名前: name, 種類: "科研費（基金）", 立場: "代表", 開始日: "2025-04-01", 終了日: "2029-03-31", 年度末の残り: "続けて使える", 流用の決まり: "科研費の決まり", 色: 1, 並び順: ++n, 状態: "使用中", ...cells });
const alloc = (研究費ID: string, 年度: number, 費目: string, 計画額: number, more: Cells = {}) => row({ 研究費ID, 年度, 費目, 計画額, ...more });
const spend = (研究費ID: string, 費目: string, 金額: number, more: Cells = {}) => row({ 研究費ID, 費目, 金額, 日付: "2026-12-01", 年度: 2026, 品名: "品", 数: 1, 支払い方法: "公費払い", 品物: "いいえ", ...more });

function world(): Book {
  const [funds, allocs, spends]: [Row[], Row[], Row[]] = [[], [], []];
  const terms = vectors.研究費の提案.研究費の条件;
  for (const f of vectors.使える額.研究費) {
    const own = terms[f.研究費 as keyof typeof terms] as { 流用の決まり?: string };
    funds.push(fund(f.研究費, { 種類: f.種類, 立場: f.立場, 開始日: f.開始日, 終了日: f.終了日, 年度末の残り: f.年度末の残り, 流用の決まり: own.流用の決まり ?? "科研費の決まり", 直接経費の総額: f.研究費 === "基盤B" ? 14_000_000 : null }));
    const items = Object.entries(f.費目) as [string, { 配分: number; 使用済み: number; 発注中: number }][];
    if (f.研究費 !== "基盤B") for (const [i, v] of items) allocs.push(alloc(f.研究費, 2026, i, v.配分));
    for (const [i, v] of items) spends.push(spend(f.研究費, i, v.使用済み), ...(v.発注中 ? [spend(f.研究費, i, v.発注中, { 品物: "はい" })] : []));
  }
  const B = terms.基盤B;
  const used = vectors.使える額.研究費[0]!.費目 as Record<string, { 配分: number; 使用済み: number; 発注中: number }>;
  for (const [y, items] of Object.entries(B.年度ごとの計画額)) for (const [i, plan] of Object.entries(items)) allocs.push(alloc("基盤B", Number(y), i, plan, y === "2026" ? { 繰越額: used[i]!.配分 - plan } : {}));
  for (const [i, all] of Object.entries(B.全期間の使用済みと発注中)) spends.push(spend("基盤B", i, all - used[i]!.使用済み - used[i]!.発注中, { 年度: 2025, 日付: "2025-06-01" }));
  return readBook({ 研究費: sheet(funds), 配分: sheet(allocs), "購入・支出": sheet(spends) });
}
test.each(vectors.研究費の提案.例)("研究費の提案：$候補", (v) => {
  const r = advise(world(), { amount: v.額, item: v.費目, funds: v.合う研究費, month: v.時期, fixed: v.時期の決まり === "その月" }, today);
  expect(r.ok.map((x) => ({ 研究費: x.fund.name, 使える額: x.left, 買った後: x.after, 期限: x.deadline, 計画を超える額: x.over, 理由: x.reason }))).toEqual(v.買える);
  expect(r.short.map((x) => ({ 研究費: x.fund.name, 不足: x.lack }))).toEqual(v.足りない);
  expect(r.out.map((x) => ({ 研究費: x.fund.name, 理由: x.reason }))).toEqual(v.外した);
});
test.each(vectors.時期が来年度に入る提案)("来年度の提案：$例", (v) => {
  const carries = v.年度末の残り === "続けて使える";
  const plan = Object.entries(v.計画額) as [string, number][];
  const book = readBook({
    研究費: sheet([fund("A", { 種類: carries ? "科研費（基金）" : "科研費（補助金）", 終了日: v.終了日, 年度末の残り: v.年度末の残り })]),
    配分: sheet([alloc("A", 2026, "旅費", v.今年度の使える額), ...plan.map(([y, p]) => alloc("A", Number(y), "旅費", p))]),
  });
  const r = advise(book, { amount: v.額, item: "旅費", funds: ["A"], month: v.時期, fixed: true }, today);
  if (v.結果 === "外す") expect(r).toMatchObject({ ok: [], short: [], out: [{ reason: v.理由 }] });
  else expect(r.ok).toMatchObject([{ left: v.使える額, after: v.買った後, deadline: v.期限 }]);
});
test("提案：流用の上限を超える、費目を変えられない、選ばれていない研究費", () => {
  const make = (cells: Cells) => readBook({ 研究費: sheet([fund("A", cells), fund("B", {})]), 配分: sheet([alloc("A", 2026, "物品費", 1_000_000), alloc("A", 2026, "旅費", 4_000_000)]) });
  const ask = (b: Book, amount: number) => advise(b, { amount, item: "物品費", funds: ["A"], month: null, fixed: false }, today);
  expect(ask(make({}), 4_500_000).out.map((x) => x.reason)).toEqual(["流用の上限を超える"]);
  expect(ask(make({ 種類: "科研費以外", 立場: null, 流用の決まり: "できない" }), 1_000_001).out.map((x) => x.reason)).toEqual(["費目の残りが足りない"]);
  expect(ask(make({ 立場: "分担" }), 1_500_000).ok[0]!.reason).toBe("今年度の物品費の計画を 500,000円 超えます。費目の変更は、代表者に確かめてください。");
  expect(ask(make({ 直接経費の総額: 9_000_000 }), 1_500_000).ok[0]!.reason).toContain("全期間の計画額を入れると分かります");
  expect([suggestFund(world(), "基盤B", 1000, today)?.name, suggestFund(world(), "校費", 200_000, today)?.name]).toEqual(["基盤B", "学変A公募"]);
});
test("やること：使い切る、報告、流用、資産番号、KUCRS", () => {
  const book = readBook({
    研究費: sheet([fund("補助", { 種類: "科研費（補助金）", 年度末の残り: "使えなくなる", 学内の締切: "2027-01-29", 次の報告: "実績報告書", 次の報告の期限: "2027-01-10" })]),
    配分: sheet([alloc("補助", 2026, "物品費", 1_000_000), alloc("補助", 2026, "旅費", 5_000_000)]),
    "購入・支出": sheet([spend("補助", "物品費", 3_600_000)]),
    備品: sheet([row({ "名称／規格": "微量分光光度計", 取得日: "2026-11-28", 状態: "使用中" }), row({ "名称／規格": "捨てた", 状態: "廃棄済み" })]),
  });
  const stock = readStock({ 品目: sheet([row({ ID: "i", 種類: "試薬", 品名: "x", 単位: "本", KUCRS: "要る" })]), 試薬: sheet([row({ 品目ID: "i", 管理番号: "R26-0001" }), row({ 品目ID: "i", 管理番号: "R26-0002", "KUCRS 入庫の登録日": today, 使い切り日: today })]) });
  expect(todosOf(book, today, [], stockTodos(stock)).map((t) => [t.name, t.detail, t.due, t.count])).toEqual([
    ["報告書を出す", "実績報告書　補助", "2027-01-10", 1],
    ["研究費を使い切る", "補助　2,400,000円", "2027-01-29", 1],
    ["KUCRS に登録する", "入庫 1件・使い切り 1件", null, 2],
    ["費目の流用を確かめる", "補助の物品費", null, 1],
    ["資産番号を入れる", "微量分光光度計（11/28 納品）", null, 1],
  ]);
});

test.each(vectors.下限からの依頼)("下限からの依頼 $取り出したあとの在庫/$下限", (v) =>
  expect(autoRequest({ left: v.取り出したあとの在庫, low: v.下限, requested: v.依頼中, ordered: v.発注中, usual: v.いつもの数, last: v.前回の注文の数 })).toBe(v.依頼する数),
);
test.each(vectors.備品の区分)("備品の区分 $単価", (v) => expect(assetClass(v.単価, v["1年以上使う"], v.換金性の高い品)).toBe(v.区分));
test.each(vectors.単価が空のときの単価)("単価 $金額/$数", (v) => expect(unitPrice({ price: null, amount: v.金額, count: v.数 })).toBe(v.使う単価));
test.each(vectors.資産番号の形)("資産番号 $入力", (v) => expect(assetNumber(v.入力)).toEqual({ value: v.直した値, ok: v.合う }));
test("備品にするかを尋ねる条件", () => {
  expect([assetAsk(100_000, "手袋", "物品費"), assetAsk(99_999, "27型モニター", "物品費"), assetAsk(99_999, "ｉＰａｄ ケース", "物品費"), assetAsk(99_999, "手袋", "物品費"), assetAsk(5000, "PC", "その他")]).toEqual(["keeps", "liquid", "liquid", "mark", "mark"]);
});

const tip = { ID: "tip", 種類: "消耗品", 品名: "チップ", 単位: "箱", KUCRS: "要らない", 棚番号: "C-0001", 下限: 3, いつもの数: 5 };
const context = (stock: Copy, funds: Copy = {}): Context => ({ stock: readStock(stock), book: readBook(funds), today, at: `${today}T18:42:00+09:00`, now: Date.parse(`${today}T18:42:00+09:00`), who: "me@example.com" });
const apply = (copy: Copy, parts: Part[], ledger: "stock" | "funds") => overlay(copy, ledger, [{ id: `o${++n}`, createdAt: 0, label: "", parts }]);

test("取り出すと在庫が減り、下限を下回ったときに1件だけ依頼が出る", () => {
  let stock: Copy = { 品目: sheet([row(tip)]), "消耗品の出入り": sheet([row({ 品目ID: "tip", 増減: 4, 日時: "2026-12-01T00:00:00+09:00", 理由: "届いた" })]), 再発注の依頼: sheet([]) };
  const take = (funds: Copy = {}) => {
    const c = context(stock, funds);
    stock = apply(stock, [{ ledger: "stock", changes: moveStock(c, c.stock.items.get("tip")!, -1, "取り出した") }], "stock");
    const s = readStock(stock);
    return [onHand(s, "tip"), s.requests.length];
  };
  expect([take(), take(), take()]).toEqual([[3, 0], [2, 1], [1, 1]]);
  const s = readStock(stock);
  expect(s.requests[0]).toMatchObject({ count: 5, cause: "下限", state: "依頼中" });
  expect(requestReason(s.requests[0]!, s.items.get("tip")!, { stock: s, today })).toBe("残り1箱で、下限の3箱を下回りました。");
  // 発注中なら出さない
  stock["再発注の依頼"] = sheet([]);
  expect(take({ "購入・支出": sheet([spend("A", "物品費", 1, { 品目ID: "tip", 品物: "はい" })]) })).toEqual([0, 0]);
});

test("届いた品：番号の要る行を作り、足りない分を分け、金額の端数は届いた分に入れる", () => {
  expect([splitAmount(10_000, 3, 1), splitAmount(10_000, 3, 2)]).toEqual([3334, 6667]);
  const funds: Copy = { "購入・支出": sheet([spend("A", "物品費", 10_000, { ID: "s1", 数: 3, 品物: "はい", 品名: "試薬X", 型番: "X-1", 業者: "代理店A" }), spend("A", "物品費", 462_000, { ID: "s2", 品物: "はい", 品名: "分光計" }), spend("A", "物品費", 24_750, { ID: "s3", 数: 5, 単価: 4950, 品物: "はい", 品目ID: "tip" })]) };
  const stock: Copy = { 品目: sheet([row(tip)]) };
  const c = context(stock, funds);
  const get = (id: string) => c.book.spends.find((s) => s.id === id)!;
  const base = { rest: null, inspected: false, label: true, kucrs: true, asset: null };
  const r = receive(
    c,
    [
      { ...base, spend: get("s1"), got: 2, amount: 6667, rest: "later", manage: { to: "new", kind: "試薬", kucrs: true, unit: "本", inner: null, innerUnit: "", place: "" } },
      { ...base, spend: get("s2"), got: 1, amount: 462_000, inspected: true, manage: { to: "none" }, asset: "少額資産" },
      { ...base, spend: get("s3"), got: 5, amount: 24_750, manage: { to: "item", id: "tip" } },
    ],
    today,
    null,
  );
  expect(r.reagents.length).toBe(2);
  const after = readStock(apply(stock, r.parts, "stock"));
  expect([after.reagents.length, onHand(after, "tip"), after.items.get("tip")!.price]).toEqual([2, 5, 4950]);
  expect(after.reagents[0]).toMatchObject({ delivered: today, ordered: "2026-12-01", vendor: "代理店A", kucrsIn: today, spend: "s1" });
  expect(r.parts[0]!.changes.filter((x) => x.type === "add" && x.number).map((x) => x.type === "add" && x.number)).toEqual([{ kind: "reagent", year: 2026 }, { kind: "reagent", year: 2026 }]);
  const book = readBook(apply(funds, r.parts, "funds"));
  expect(book.spends.filter((s) => s.name === "試薬X").map((s) => [s.count, s.amount, s.delivered]).sort()).toEqual([[1, 3333, null], [2, 6667, today]]);
  expect(book.assets.map((a) => [a.cells["区分"], a.cells["取得価額"], a.cells["支出ID"]])).toEqual([["少額資産", 462_000, "s2"]]);
  const linked = readStock(apply(stock, r.parts, "stock"));
  expect(ordersOf(book, linked.items.get("tip")!).length).toBe(1);
});

test("注文のメール", () => {
  const m = orderMail({ vendor: "代理店A", contact: "", intro: "〇〇大学の〇〇です。", sign: "〇〇大学 〇〇研究室\n〇〇", place: "〇〇研究室の実験室", method: "公費払い", lines: [{ name: "KOD One PCR Master Mix", model: "KMM-101", count: 2, unit: "箱" }, { name: "EcoRI-HF", model: "", count: 1, unit: "本" }] });
  expect(m.subject).toBe("注文のお願い（KOD One PCR Master Mix ほか1点）");
  expect(m.body).toBe("代理店A　ご担当者様\n\nいつもお世話になっております。\n〇〇大学の〇〇です。\n\n次の品を注文いたします。\n納期をお知らせいただけますでしょうか。\n\n1. KOD One PCR Master Mix（KMM-101）　2箱\n2. EcoRI-HF　1本\n\nお支払いは公費払いでお願いいたします。\n納品先は、〇〇研究室の実験室です。\n\nどうぞよろしくお願いいたします。\n\n〇〇大学 〇〇研究室\n〇〇");
  expect(mailto("a@example.co.jp", "件名&x", "本文\n2")).toBe(`mailto:a@example.co.jp?subject=${encodeURIComponent("件名&x")}&body=${encodeURIComponent("本文\r\n2")}`);
  expect([mailto("a@example.co.jp?bcc=b@example.com", "", ""), mailto("", "", ""), mailto("a@example.co.jp", "", "あ".repeat(300))]).toEqual([null, null, null]);
});

test("ひな形は、書いてそのまま読み取れる", async () => {
  const tables = templateTables();
  if (process.env["TEMPLATE_OUT"]) writeFileSync(process.env["TEMPLATE_OUT"], toXlsx(tables));
  expect(tables.map((t) => t.name)).toEqual(["使い方", "1本ずつ管理", "数だけ管理", "備品"]);
  // 説明の例を、そのまま1行書いた形
  for (const t of tables.slice(1)) t.rows = [(IMPORT_SHEETS[IMPORT_KINDS.find((k) => IMPORT_TITLES[k] === t.name)!] as ImportColumn[]).map((c) => (c.type === "date" ? String(c.example).replaceAll("/", "-") : c.example))];
  const c = context({ 品目: sheet([]) }, { 研究費: sheet([fund("基盤B", {})]), 業者: sheet([row({ 名前: "代理店A", 請求書も要る: "いいえ" })]) });
  const plan = readImport(await readXlsx(toXlsx(tables)), c.stock, c.book);
  expect([plan.problems, plan.notes]).toEqual([[], ["保管場所「冷蔵庫1」「棚A」を、新しく足します。書き間違いがないか確かめてください。"]]);
  const r = importParts(plan, c);
  expect([r.reagents.length, r.supplies.length]).toEqual([3, 1]);
  const stock = readStock(apply({}, r.parts, "stock"));
  const [item] = [...stock.items.values()].filter((i) => i.kind === "試薬");
  expect(item).toMatchObject({ name: "DNA 抽出キット", kucrs: true, price: 8400, unit: "箱", inner: 96, innerUnit: "prep", low: 3 });
  expect(stock.reagents.map((x) => x.left).sort()).toEqual([40, 96, 96]);
  expect(stock.places.map((p) => p.name)).toEqual(["冷蔵庫1", "棚A"]);
  expect(placeOf(stock, stock.reagents[0]!)).toBe("冷蔵庫1");
  expect(stock.reagents.map((x) => x.opened).sort()).toEqual(["2026-11-20", null, null]);
  expect(stock.reagents.every((x) => x.kucrsIn === today && x.delivered === "2026-10-02")).toBe(true);
  const supply = [...stock.items.values()].find((i) => i.kind === "消耗品")!;
  expect([onHand(stock, supply.id), supply.low]).toEqual([6, 3]);
  expect(readBook(apply({}, r.parts, "funds")).assets[0]!.cells).toMatchObject({ 資産番号: "Z000012345", 研究費ID: "基盤B", 取得日: "2024-07-12", 状態: "使用中" });

  // もう一度取り込むと、品目は増えない
  const again = context(apply({}, r.parts, "stock"), apply({ 研究費: sheet([fund("基盤B", {})]) }, r.parts, "funds"));
  const second = readImport(await readXlsx(toXlsx(tables)), again.stock, again.book);
  expect(second.problems.map((p) => p.text)).toEqual(["資産番号 Z000012345 は、もうアプリに入っています。この行を消してください。"]);
  expect(second.notes[0]).toContain("2行は、もうアプリにある品目です");
  expect(importParts(second, again).parts[0]!.changes.some((x) => x.type === "add" && x.sheet === "品目")).toBe(false);
});
test("取り込み：読めないところを、行と列で知らせる", () => {
  const c = context({});
  const head = (k: "試薬" | "消耗品" | "備品") => IMPORT_SHEETS[k].map((x) => x.name);
  const at = (k: "試薬" | "消耗品" | "備品", v: Record<string, string | number>) => head(k).map((h) => v[h] ?? null);
  const s = (name: string, rows: (string | number | null)[][]) => ({ name, rows, dateShift: 0 });
  const plan = readImport(
    [
      s("試薬", [head("試薬"), at("試薬", { 品名: "a", 単位: "本", KUCRS: "?", 開封中の数: 1 }), [], at("試薬", { 品名: "b", KUCRS: "要る", 未開封の数: 1.5 })]),
      s("消耗品 ", [["品名"], ["x"]]),
      s("備品", [head("備品"), at("備品", { "名称／規格": "n", 資産番号: "Z1", 取得日: 45000 }), at("備品", { "名称／規格": "m", 研究費: "ない", 資産番号: "z000012345" }), at("備品", { "名称／規格": "m", 資産番号: "Z000012345" })]),
    ],
    c.stock,
    c.book,
  );
  expect(plan.problems.map((p) => `${p.sheet}${p.row}:${p.text}`)).toEqual([
    "1本ずつ管理2:「KUCRS」の「?」を読めません。要る、要らないから選んでください。",
    "1本ずつ管理2:「開封中の数」を入れた行には、「開封日」が要ります。",
    "1本ずつ管理4:「単位」が空です。",
    "1本ずつ管理4:「未開封の数」の「1.5」を読めません。整数で入れてください。",
    "1本ずつ管理4:「未開封の数」か「開封中の数」に、1以上を入れてください。",
    "数だけ管理1:見出しの「単位」「いまの在庫」がありません。1行目の見出しは変えずに使ってください。",
    "備品2:「資産番号」の「Z1」は、英字1文字と数字9桁の形ではありません。",
    "備品4:資産番号 Z000012345 が、3行目と重なっています。",
    "備品3:研究費「ない」が、アプリにありません。空にするか、名前を合わせてください。",
  ]);
  expect(readImport([s("Sheet1", [])], c.stock, c.book).problems[0]!.text).toContain("名前のシートがありません");
});

test("Excel が保存した形（圧縮、共有の文字、ふりがな）を読む", async () => {
  const xml: Record<string, string> = {
    "xl/workbook.xml": '<workbook xmlns:r="r"><workbookPr date1904="1"/><sheets><sheet name="試薬" sheetId="1" r:id="rId3"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId3" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>品名</t><rPh sb=\"0\" eb=\"2\"><t>ヒンメイ</t></rPh><phoneticPr/></si><si><r><t>A&amp;</t></r><r><t xml:space=\"preserve\"> B</t></r></si><si/></sst>",
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="B3" s="4"/><c r="C3"><f>1+1</f><v>2.5</v></c><c r="D3" t="b"><v>1</v></c></row></sheetData></worksheet>',
  };
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(xml)) {
    const [k, data] = [Buffer.from(name), deflateRawSync(text)];
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(k.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt16LE(k.length, 28);
    c.writeUInt32LE(at, 42);
    parts.push(local, k, data);
    index.push(c, k);
    at += 30 + k.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(4, 10);
  end.writeUInt32LE(at, 16);
  const [s] = await readXlsx(new Uint8Array(Buffer.concat([...parts, ...index, end])));
  expect(s).toEqual({ name: "試薬", dateShift: 1462, rows: [["品名", null, "A& B"], [], [null, null, 2.5, true]] });
  await expect(readXlsx(new Uint8Array(40))).rejects.toThrow("Excel のファイル");
  await expect(readXlsx(new Uint8Array([0xd0, 0xcf, 0x11]))).rejects.toThrow("古い形");
});
test("世界の数字が、計算例と同じ", () => expect(balance(world(), world().funds[0]!, 2026).left).toBe(1_505_820));

test("お知らせは、ほかの人の依頼とすべての発注。遅れて届いたものも、確かめるまで出す", () => {
  const request = (id: string, more: Record<string, unknown>) => ({ ID: id, 品目ID: "tip", 数: 1, 依頼日時: `${today}T09:00:00+09:00`, 依頼者: "学生A", 状態: "依頼中", ...more });
  const book = (...rows: Record<string, unknown>[]) => context({ 品目: sheet([row(tip)]), 再発注の依頼: sheet(rows.map((r) => row(r as Cells))) });
  const mine = request("a", { 依頼者: "me@example.com" });
  const c = book(mine, request("b", {}), request("old", { 依頼日時: "2026-01-01T09:00:00+09:00" }));
  const first = noticesOf(c, "");
  expect(first.map((x) => x.id)).toEqual(["依頼:b"]);
  const seen = seenAfter(c, "依頼:old", first);
  expect(seen).toBe("依頼:b"); // 古い控えは落とす
  // 確かめたあとに、それより前の日時の依頼が、オフラインだった端末から届く
  const later = book(mine, request("b", { 状態: "発注済み", 発注した人: "me@example.com", 発注日時: `${today}T10:00:00+09:00`, 発注日: today }), request("late", { 依頼日時: `${today}T08:00:00+09:00` }));
  expect(noticesOf(later, seen).map((x) => x.id)).toEqual(["発注:b", "依頼:late"]);
});

test("1本ずつの在庫と下限。中身を数える品は、残りの合計で見る", () => {
  const item = (cells: Cells) => row({ ID: "kit", 種類: "試薬", 品名: "キット", 単位: "箱", KUCRS: "要らない", ...cells });
  const piece = (ID: string, cells: Cells = {}) => row({ ID, 品目ID: "kit", ...cells });
  const start = (own: Cells, ...pieces: Row[]) => context({ 品目: sheet([item(own)]), 試薬: sheet(pieces) });
  const asked = (c: Context, changes: Part["changes"]) => readStock(overlay({ 品目: c.stock.items.get("kit") && sheet([c.stock.items.get("kit")!.row]), 試薬: sheet(c.stock.reagents.map((r) => r.row)), 消耗品の出入り: sheet(c.stock.moves.map((m) => m.row)) } as Copy, "stock", [{ id: "x", createdAt: 0, label: "", parts: [{ ledger: "stock", changes }] }]));
  // 本数で見る。2本を下回ると依頼
  const plain = start({ 下限: 2 }, piece("a", { 開封日: "2026-12-01" }), piece("b"));
  expect(stockLeft(plain.stock, plain.stock.items.get("kit")!)).toBe(2);
  const after = asked(plain, finishReagent(plain, plain.stock.reagents.find((r) => r.id === "a")!));
  expect(after.requests).toMatchObject([{ cause: "下限", count: 2 }]);
  // 中身で見る。あとから中身の数を決めた品は、その数が入っていたとみなす
  const kit = start({ 下限: 24, 中身の数: 96, 中身の単位: "prep" }, piece("a"), piece("b", { 中身の数: 50 }));
  const a = kit.stock.reagents.find((r) => r.id === "a")!;
  expect(stockLeft(kit.stock, kit.stock.items.get("kit")!)).toBe(146);
  const used = asked(kit, setLeft(kit, a, 88, "使った"));
  expect(used.reagents.find((r) => r.id === "a")).toMatchObject({ left: 88, opened: today, finished: null });
  expect(used.requests).toEqual([]);
  expect(asked(kit, setLeft(kit, a, 0, "数え直した")).reagents.find((r) => r.id === "a")).toMatchObject({ left: 0, finished: today });
  expect(setLeft(kit, a, 96, "数え直した")).toEqual([]);
  // 箱の数（1）は、下限の 24 prep を使わない
  const low = start({ 下限: 200, 中身の数: 96, 中身の単位: "prep" }, piece("a"), piece("b"));
  expect(asked(low, setLeft(low, low.stock.reagents[0]!, 90, "使った")).requests).toMatchObject([{ count: 1 }]);
  // 2台が同時に使って負になっても、残りは 0 と数え、数え直すと合う
  const over = context({ 品目: sheet([item({ 中身の数: 5, 中身の単位: "本" })]), 試薬: sheet([piece("a", { 開封日: today })]), 消耗品の出入り: sheet([row({ 品目ID: "kit", 試薬ID: "a", 増減: -4 }), row({ 品目ID: "kit", 試薬ID: "a", 増減: -3 })]) });
  expect(over.stock.reagents[0]!.left).toBe(0);
  expect(asked(over, setLeft(over, over.stock.reagents[0]!, 2, "数え直した")).reagents[0]!.left).toBe(2);
});
