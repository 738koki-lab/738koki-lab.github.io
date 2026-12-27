/** 手元の一覧の取り込みと、そのひな形（Excel）。列の決まりを1か所に置き、ひな形と読み取りの両方で使う。 */
import { addRow, type Book } from "./book";
import { BAD, readCell, type Value } from "./cells";
import type { Column, ColumnType } from "./schema";
import { ASSET_KINDS, ASSET_STATES, assetNumber, HAZARDS, INNER_UNITS, moveStock, onHand, UNITS, type Context, type Stock } from "./stock";
import type { Cells, Change, Part } from "./sync/model";
import { dateFromSerial, fiscalYear } from "./time";
import { ulid } from "./ulid";
import type { Raw, SheetData } from "./xlsx-read";

export interface ImportColumn extends Column {
  example: string | number;
  help: string;
  /** 選べる候補。ほかの文字も入れられる */
  suggest?: string[];
}
const col = (name: string, type: ColumnType, example: string | number, help: string): ImportColumn => ({ name: name.replace(/!$/, ""), type, required: name.endsWith("!"), example, help });
const ITEM = [
  col("品名!", "text", "", ""),
  col("メーカー", "text", "メーカーA", ""),
  col("型番", "text", "", "メーカーのカタログ番号。同じ型番の品目がアプリにあれば、そちらに足します"),
  col("内容量", "text", "", "「500 mL」「96本 × 10ラック」など。説明のための文字です"),
  { ...col("単位!", "text", "", "数えるときの単位。一覧から選ぶか、そのまま入れます"), suggest: UNITS },
  col("中身の数", "int", "", "1箱や1袋に入っている数。96 prep なら 96。数えなくてよければ空"),
  { ...col("中身の単位", "text", "", "中身の数の単位。一覧から選ぶか、そのまま入れます"), suggest: INNER_UNITS },
  col("保管場所", "text", "", "アプリの「設定」の「保管場所」と同じ名前。ない名前なら、取り込むときに足します"),
  col("業者", "text", "代理店A", "いつも頼む業者。アプリの「設定」の「業者」と同じ名前にします"),
];
const DANGER = [
  col("有害性", "text", "", `次から選び、2つ以上は「、」でつなぐ：${HAZARDS.join("、")}`),
  col("SDSのアドレス", "text", "https://example.com/sds.pdf", "https:// から始まるアドレス"),
];
const LOW = [
  col("下限", "int", 3, "これより少なくなると、再発注の依頼を自動で出します。空なら出しません。「1本ずつ管理」で中身の数を入れた品は、中身の単位（prep など）で数えます"),
  col("いつもの数", "int", 5, "再発注するときの数。箱や本の数です"),
];
const example = (columns: ImportColumn[], values: (string | number)[]) => columns.map((c, i) => ({ ...c, example: values[i] ?? c.example }));
const YESNO = ["はい", "いいえ"] as const;

export const IMPORT_SHEETS = {
  試薬: example(
    [
      ...ITEM,
      col("単価", "yen", 8400, "税込の円"),
      col("未開封の数", "int", 2, "この数だけ、管理番号とラベルを作ります"),
      col("開封中の数", "int", 1, "この数だけ、管理番号とラベルを作ります"),
      col("開封中の残り", "int", 40, "中身の数を入れた品で、開封中のもの1つに残っている数。空なら、減っていないとみなします"),
      col("開封日", "date", "2026/11/20", "開封中の数を入れたら必要。分からなければ、おおよその日でかまいません"),
      col("納品日", "date", "2026/10/02", "分からなければ空のまま"),
      col("KUCRS!", ["要る", "要らない"], "要る", "KUCRS への登録が要るか"),
      col("KUCRSに登録済み", YESNO, "はい", "入庫の登録が済んでいれば「はい」。空は「いいえ」と同じ"),
      ...DANGER,
      ...LOW,
      col("買った人", "text", "", "2人で共有するとき、だれの予算で買ったか。空なら、取り込む人になります"),
      col("メモ", "text", "", ""),
    ],
    ["DNA 抽出キット", "メーカーA", "AB-1234", "96 prep", "箱", 96, "prep", "冷蔵庫1"],
  ),
  消耗品: example(
    [
      ...ITEM,
      col("単価", "yen", 4950, "税込の円"),
      col("いまの在庫!", "int", 6, "数えた数。棚番号は、アプリが付けます"),
      ...LOW,
      ...DANGER,
      col("商品ページ", "text", "https://example.com/tip200", "通販で買う品の、https:// から始まるアドレス"),
      col("メモ", "text", "", ""),
    ],
    ["フィルター付きチップ 200 µL", "メーカーB", "TF-200", "96本 × 10ラック", "箱", 960, "本", "棚A"],
  ),
  備品: [
    col("資産番号", "text", "Z000012345", "シールの番号。英字1文字と数字9桁。まだなら空（番号待ちになります）"),
    col("管理部局", "text", "〇〇研究科", "ここから耐用月数までは、資産シールと同じ項目です"),
    col("保有部署", "text", "〇〇分野", ""),
    col("名称／規格!", "text", "サーマルサイクラー", ""),
    col("プロジェクト", "text", "", ""),
    col("購入財源", "text", "", ""),
    col("取得日", "date", "2024/07/12", ""),
    col("勘定科目", "text", "", ""),
    col("耐用月数", "int", 48, "数字だけ"),
    col("区分", ASSET_KINDS, "固定資産", ""),
    col("取得価額", "yen", 748000, "税込の円"),
    col("研究費", "text", "基盤B", "アプリに入れた研究費と同じ名前。ない研究費なら空にし、メモに書きます"),
    col("場所", "text", "実験室", ""),
    col("状態", ASSET_STATES, "使用中", "空なら「使用中」"),
    col("メモ", "text", "", ""),
  ],
} satisfies Record<string, ImportColumn[]>;
export type ImportKind = keyof typeof IMPORT_SHEETS;
/** シートの名前。0.6.0 までのひな形の名前（試薬、消耗品）も読む */
export const IMPORT_TITLES: Record<ImportKind, string> = { 試薬: "1本ずつ管理", 消耗品: "数だけ管理", 備品: "備品" };
export const IMPORT_KINDS = Object.keys(IMPORT_SHEETS) as ImportKind[];

export interface ImportProblem {
  sheet: string;
  row: number | null;
  text: string;
}
export interface ImportRow {
  row: number;
  cells: Cells;
}
export interface ImportPlan {
  rows: Record<ImportKind, ImportRow[]>;
  problems: ImportProblem[];
  /** 止めはしないが、知らせること */
  notes: string[];
}

const squash = (s: string) => s.normalize("NFKC").replace(/[\s*＊]/g, "");
const same = (s: Value | undefined) => String(s ?? "").normalize("NFKC").toUpperCase().replace(/\s/g, "");
const LIMIT = 2000;

const sheetFor = (kind: ImportKind, sheets: SheetData[]) => sheets.find((s) => squash(s.name) === squash(IMPORT_TITLES[kind])) ?? sheets.find((s) => squash(s.name) === kind);
export function readImport(sheets: SheetData[], stock: Stock, book: Book): ImportPlan {
  const plan: ImportPlan = { rows: { 試薬: [], 消耗品: [], 備品: [] }, problems: [], notes: [] };
  const found = IMPORT_KINDS.filter((k) => sheetFor(k, sheets));
  if (!found.length) {
    plan.problems.push({ sheet: "", row: null, text: "「1本ずつ管理」「数だけ管理」「備品」の名前のシートがありません。ひな形のシートの名前を変えずに使ってください。" });
    return plan;
  }
  for (const kind of found) {
    const { rows, dateShift } = sheetFor(kind, sheets)!;
    const columns: ImportColumn[] = IMPORT_SHEETS[kind];
    const problem = (row: number | null, text: string) => plan.problems.push({ sheet: IMPORT_TITLES[kind], row, text });
    const header = (rows[0] ?? []).map((v) => squash(String(v ?? "")));
    const at = new Map(columns.map((c) => [c.name, header.indexOf(squash(c.name))]));
    const lost = columns.filter((c) => c.required && at.get(c.name)! < 0);
    if (rows.length > 1 && lost.length) {
      problem(1, `見出しの「${lost.map((c) => c.name).join("」「")}」がありません。1行目の見出しは変えずに使ってください。`);
      continue;
    }
    rows.slice(1).forEach((raw, i) => {
      const n = i + 2;
      const value = (c: ImportColumn): Raw => raw[at.get(c.name)!] ?? null;
      if (columns.every((c) => value(c) === null || String(value(c)).trim() === "")) return;
      const cells: Record<string, Value> = {};
      for (const c of columns) {
        let v: unknown = value(c);
        if (typeof v === "string") v = c.type === "text" ? v.trim() : v.normalize("NFKC").trim();
        if (c.type === "date" && typeof v === "number") v = dateFromSerial(v + dateShift) ?? "?";
        if (c.type === "text" && typeof v === "number") v = String(v);
        const read = readCell(v, c);
        if (read !== BAD) cells[c.name] = read;
        else problem(n, v === null || v === "" ? `「${c.name}」が空です。` : `「${c.name}」の「${String(v)}」を読めません。${Array.isArray(c.type) ? `${c.type.join("、")}から選んでください。` : c.type === "date" ? "2026/12/24 の形で入れてください。" : "整数で入れてください。"}`);
      }
      const number = (name: string) => (typeof cells[name] === "number" ? (cells[name] as number) : 0);
      for (const c of columns) if ((c.type === "int" || c.type === "yen") && number(c.name) < 0) problem(n, `「${c.name}」は 0 以上にしてください。`);
      for (const name of ["SDSのアドレス", "商品ページ"]) if (cells[name] && !/^https?:\/\/\S+$/i.test(String(cells[name]))) problem(n, `「${name}」は https:// から入れてください。`);
      if (kind === "試薬") {
        if (number("未開封の数") + number("開封中の数") < 1) problem(n, "「未開封の数」か「開封中の数」に、1以上を入れてください。");
        if (number("開封中の数") > 0 && !cells["開封日"]) problem(n, "「開封中の数」を入れた行には、「開封日」が要ります。");
        if (cells["開封中の残り"] != null && (!number("中身の数") || number("開封中の残り") > number("中身の数") || number("開封中の残り") < 1)) problem(n, "「開封中の残り」は、1 から「中身の数」までの数を入れてください。");
      }
      if (kind !== "備品") {
        if (!number("中身の数") !== !cells["中身の単位"]) problem(n, "「中身の数」と「中身の単位」は、両方を入れるか、両方を空にしてください。");
        const unknown = String(cells["有害性"] ?? "").split(/[,、，]/).map((h) => h.trim()).filter((h) => h && !HAZARDS.includes(h));
        if (unknown.length) problem(n, `「有害性」の「${unknown.join("、")}」は一覧にありません。`);
      }
      if (kind === "備品" && cells["資産番号"]) {
        const a = assetNumber(String(cells["資産番号"]));
        cells["資産番号"] = a.value;
        if (!a.ok) problem(n, `「資産番号」の「${a.value}」は、英字1文字と数字9桁の形ではありません。`);
      }
      plan.rows[kind].push({ row: n, cells });
    });
    if (plan.rows[kind].length > LIMIT) problem(null, `一度に取り込めるのは ${LIMIT}行までです。`);
  }
  const pieces = plan.rows.試薬.reduce((a, r) => a + Number(r.cells["未開封の数"] ?? 0) + Number(r.cells["開封中の数"] ?? 0), 0);
  if (pieces > LIMIT) plan.problems.push({ sheet: IMPORT_TITLES.試薬, row: null, text: `一度に番号を付けられるのは ${LIMIT}本までです。` });

  // 重なり
  const have = new Set(book.assetNumbers);
  const seen = new Map<string, number>();
  for (const r of plan.rows.備品) {
    const no = String(r.cells["資産番号"] ?? "");
    if (!no) continue;
    if (have.has(no)) plan.problems.push({ sheet: "備品", row: r.row, text: `資産番号 ${no} は、もうアプリに入っています。この行を消してください。` });
    else if (seen.has(no)) plan.problems.push({ sheet: "備品", row: r.row, text: `資産番号 ${no} が、${seen.get(no)}行目と重なっています。` });
    else seen.set(no, r.row);
  }
  for (const r of plan.rows.備品) if (r.cells["研究費"] && !fundOf(book, r.cells["研究費"])) plan.problems.push({ sheet: "備品", row: r.row, text: `研究費「${r.cells["研究費"]}」が、アプリにありません。空にするか、名前を合わせてください。` });
  const known = IMPORT_KINDS.slice(0, 2).flatMap((k) => plan.rows[k].filter((r) => match(stock, k, r.cells)));
  if (known.length) plan.notes.push(`${known.length}行は、もうアプリにある品目です。品目は増やさず、${known.some((r) => plan.rows.試薬.includes(r)) ? "本数を足します。" : "在庫を数え直した数にします。"}同じファイルを2度取り込まないよう気を付けてください。`);
  const vendors = new Set(book.vendors.map((v) => String(v.cells["名前"])));
  const strange = [...new Set([...plan.rows.試薬, ...plan.rows.消耗品].map((r) => String(r.cells["業者"] ?? "")).filter((v) => v && !vendors.has(v)))];
  if (strange.length) plan.notes.push(`業者「${strange.slice(0, 5).join("」「")}」${strange.length > 5 ? "など" : ""}は、「設定」の業者の一覧にありません。このまま取り込めますが、再発注のメールを作るには、業者の追加が要ります。`);
  const places = new Set(stock.places.map((p) => same(p.name)));
  const news = [...new Set([...plan.rows.試薬, ...plan.rows.消耗品].map((r) => String(r.cells["保管場所"] ?? "")).filter((v) => v && !places.has(same(v))))];
  if (news.length) plan.notes.push(`保管場所「${news.slice(0, 5).join("」「")}」${news.length > 5 ? "など" : ""}を、新しく足します。書き間違いがないか確かめてください。`);
  return plan;
}
const fundOf = (book: Book, name: Value) => book.funds.find((f) => same(f.name) === same(name));
/** 型番があれば型番で、なければ品名と内容量で、同じ品目を探す */
function match(stock: Stock, kind: ImportKind, cells: Cells) {
  return [...stock.items.values()].find((i) => i.kind === kind && (cells["型番"] ? same(i.model) === same(cells["型番"]) : same(i.name) === same(cells["品名"]) && same(i.size) === same(cells["内容量"])));
}

export function importParts(plan: ImportPlan, c: Context): { parts: Part[]; reagents: string[]; supplies: string[] } {
  const stock: Change[] = [];
  const funds: Change[] = [];
  const reagents: string[] = [];
  const supplies: string[] = [];
  const made = new Map<string, string>();
  const places = new Map(c.stock.places.map((p) => [same(p.name), p.id]));
  let order = Math.max(0, ...c.stock.places.map((p) => p.order));
  const placeOf = (name: Value | undefined): string | null => {
    if (!name) return null;
    const have = places.get(same(name));
    if (have) return have;
    const id = ulid(c.now);
    places.set(same(name), id);
    stock.push(addRow("保管場所", id, { 名前: name, 並び順: ++order }));
    return id;
  };
  const dangerOf = (r: Cells): Cells => ({ 有害性: String(r["有害性"] ?? "").split(/[,、，]/).map((h) => h.trim()).filter(Boolean).join(","), SDS: r["SDSのアドレス"] ?? null });
  const itemOf = (kind: "試薬" | "消耗品", cells: Cells, more: Cells): { id: string; fresh: boolean } => {
    const old = match(c.stock, kind, cells);
    if (old) return { id: old.id, fresh: false };
    const key = `${kind}/${cells["型番"] ? same(cells["型番"]) : `${same(cells["品名"])}/${same(cells["内容量"])}`}`;
    const again = made.get(key);
    if (again) return { id: again, fresh: false };
    const id = ulid(c.now);
    made.set(key, id);
    const pick = Object.fromEntries(["品名", "メーカー", "型番", "内容量", "単位", "中身の数", "中身の単位", "業者", "単価", "下限", "いつもの数", "メモ"].map((k) => [k, cells[k] ?? null]));
    stock.push(addRow("品目", id, { 種類: kind, ...pick, ...dangerOf(cells), 場所ID: placeOf(cells["保管場所"]), ...more }, kind === "消耗品" ? { kind: "shelf", year: 0 } : undefined));
    return { id, fresh: true };
  };
  for (const { cells: r } of plan.rows.試薬) {
    const { id } = itemOf("試薬", r, { KUCRS: r["KUCRS"]! });
    const old = c.stock.items.get(id);
    const inner = r["中身の数"] ?? old?.inner ?? null;
    const place = placeOf(r["保管場所"]);
    const put = (count: Value | undefined, opened: Value) => {
      for (let i = 0; i < Number(count ?? 0); i++) {
        const own = ulid(c.now);
        reagents.push(own);
        stock.push(addRow("試薬", own, { 品目ID: id, 業者: r["業者"] ?? null, 納品日: r["納品日"] ?? null, 開封日: opened, "KUCRS 入庫の登録日": r["KUCRS"] === "要る" && r["KUCRSに登録済み"] === "はい" ? c.today : null, 買った人: r["買った人"] ?? c.who, 中身の数: inner, 場所ID: old && place !== old.place ? place : null }, { kind: "reagent", year: fiscalYear(c.today) }));
        const left = opened && typeof inner === "number" ? Number(r["開封中の残り"] ?? inner) - inner : 0;
        if (left) stock.push(addRow("消耗品の出入り", ulid(c.now), { 品目ID: id, 試薬ID: own, 増減: left, 日時: c.at, 理由: "数え直した", 記録した人: c.who }));
      }
    };
    put(r["未開封の数"], null);
    put(r["開封中の数"], r["開封日"] ?? null);
  }
  const counted = new Map<string, number>();
  for (const { cells: r } of plan.rows.消耗品) {
    const { id, fresh } = itemOf("消耗品", r, { KUCRS: "要らない", リンク: r["商品ページ"] ?? null });
    const old = c.stock.items.get(id);
    const count = Number(r["いまの在庫"]);
    const before = counted.get(id) ?? (fresh ? 0 : onHand(c.stock, id));
    counted.set(id, count);
    if (fresh) supplies.push(id);
    if (count !== before) stock.push(...(old ? moveStock(c, old, count - before, "数え直した") : [addRow("消耗品の出入り", ulid(c.now), { 品目ID: id, 増減: count - before, 日時: c.at, 理由: "数え直した", 記録した人: c.who })]));
  }
  for (const { cells: r } of plan.rows.備品) {
    const { 研究費: fund, 状態: state, ...rest } = r;
    funds.push(addRow("備品", ulid(c.now), { ...rest, 研究費ID: fund ? fundOf(c.book, fund)!.id : null, 状態: state ?? "使用中" }));
  }
  return { parts: [{ ledger: "stock" as const, changes: stock }, { ledger: "funds" as const, changes: funds }].filter((p) => p.changes.length), reagents, supplies };
}
