/** 研究費と支出の計算（仕様7章）。今日の日付と台帳の値だけを受け取り、画面や通信には触れない。 */
import type { Value } from "./cells";
import type { NumberKind } from "./numbers";
import { sheetOf, type LedgerKind } from "./schema";
import type { Cells, Change, Copy, Row } from "./sync/model";
import { addDays, daysBetween, fiscalYear } from "./time";

export const BASIC_ITEMS = ["物品費", "旅費", "人件費・謝金", "その他"] as const;
export const GOODS = "物品費";
export const TRAVEL = "旅費";
/** 使い始める前の支出をまとめて入れた行の品名 */
export const PRIOR = "アプリを始める前の使用分";
export const METHODS = ["公費払い", "立替払い", "法人カード"] as const;
export type Method = (typeof METHODS)[number];

export interface Fund {
  row: Row;
  id: string;
  name: string;
  kind: string;
  lead: boolean;
  shared: boolean;
  start: string;
  end: string;
  /** 続けて使える */
  carries: boolean;
  total: number | null;
  shift: string;
  shiftLimit: number | null;
  closing: string | null;
  color: number;
  active: boolean;
}
export interface Alloc {
  row: Row;
  fund: string;
  year: number;
  item: string;
  plan: number;
  carry: number | null;
  give: number;
  givenUsed: number;
}
export interface Spend {
  row: Row;
  id: string;
  date: string;
  year: number;
  name: string;
  vendor: string;
  fund: string;
  item: string;
  count: number;
  price: number | null;
  amount: number;
  method: Method;
  goods: boolean;
  delivered: string | null;
  inspected: string | null;
  claimed: string | null;
  repaid: string | null;
  receipt: string | null;
  invoice: string | null;
}
export interface Rules {
  claimDays: number;
  approvalFrom: number;
  cardMonths: number[];
  cardDays: number;
}
export interface Book {
  /** 並び順。終了したものも含む */
  funds: Fund[];
  allocs: Alloc[];
  /** 新しい順 */
  spends: Spend[];
  vendors: Row[];
  /** 請求書も要る業者の名前 */
  invoiceVendors: Set<string>;
  /** 資産番号を待っている備品の支出 */
  waitingAssets: Set<string>;
  assets: Row[];
  /** ごみ箱のものは含まない */
  assetNumbers: string[];
  wishes: Row[];
  balances: Row[];
  rules: Rules;
}

const text = (r: Row, c: string) => String(r.cells[c] ?? "");
const day = (r: Row, c: string) => (r.cells[c] ?? null) as string | null;
const num = (r: Row, c: string) => (r.cells[c] ?? null) as number | null;
export const isTrashed = (r: Row) => !!r.cells["削除日時"];
export const allRows = (copy: Copy, sheet: string): Row[] => (copy[sheet]?.rows ?? []).filter((r) => !r.bad);
export const liveRows = (copy: Copy, sheet: string): Row[] => allRows(copy, sheet).filter((r) => !isTrashed(r));

export function parseMonths(value: string): number[] | null {
  const parts = value.normalize("NFKC").split(/[,、\s]+|月/).filter(Boolean).map(Number);
  return parts.every((m) => Number.isInteger(m) && m >= 1 && m <= 12) ? [...new Set(parts)].sort((a, b) => a - b) : null;
}
function readRules(copy: Copy): Rules {
  const get = (key: string) => copy["設定"]?.rows.find((r) => r.id === key);
  const int = (key: string, initial: number) => {
    const v = String(get(key)?.cells["値"] ?? "");
    return /^\d{1,9}$/.test(v) ? Number(v) : initial;
  };
  const months = get("カード_使えない月");
  return {
    claimDays: int("立替_期限日数", 14),
    approvalFrom: int("立替_事前承認の額", 500_000),
    cardMonths: months ? (parseMonths(String(months.cells["値"] ?? "")) ?? [2, 3]) : [2, 3],
    cardDays: int("カード_書類の期限日数", 14),
  };
}

export function readBook(copy: Copy): Book {
  const assets = liveRows(copy, "備品");
  const vendors = liveRows(copy, "業者").sort((a, b) => a.id.localeCompare(b.id));
  return {
    funds: liveRows(copy, "研究費")
      .map(
        (row): Fund => ({
          row,
          id: row.id,
          name: text(row, "名前"),
          kind: text(row, "種類"),
          lead: text(row, "立場") === "代表",
          shared: text(row, "立場") === "代表" && text(row, "研究分担者") === "はい",
          start: text(row, "開始日"),
          end: text(row, "終了日"),
          carries: text(row, "年度末の残り") === "続けて使える",
          total: num(row, "直接経費の総額"),
          shift: text(row, "流用の決まり"),
          shiftLimit: num(row, "流用の上限額"),
          closing: day(row, "学内の締切"),
          color: num(row, "色") ?? 1,
          active: text(row, "状態") === "使用中",
        }),
      )
      .sort((a, b) => (num(a.row, "並び順") ?? 0) - (num(b.row, "並び順") ?? 0) || a.id.localeCompare(b.id)),
    allocs: liveRows(copy, "配分").map((row) => ({
      row,
      fund: text(row, "研究費ID"),
      year: num(row, "年度")!,
      item: text(row, "費目"),
      plan: num(row, "計画額") ?? 0,
      carry: num(row, "繰越額"),
      give: num(row, "分担者へ渡す額") ?? 0,
      givenUsed: num(row, "分担者が使った額") ?? 0,
    })),
    spends: liveRows(copy, "購入・支出")
      .map(
        (row): Spend => ({
          row,
          id: row.id,
          date: text(row, "日付"),
          year: num(row, "年度")!,
          name: text(row, "品名"),
          vendor: text(row, "業者"),
          fund: text(row, "研究費ID"),
          item: text(row, "費目"),
          count: num(row, "数") ?? 1,
          price: num(row, "単価"),
          amount: num(row, "金額") ?? 0,
          method: text(row, "支払い方法") as Method,
          goods: text(row, "品物") === "はい",
          delivered: day(row, "納品日"),
          inspected: day(row, "検収日"),
          claimed: day(row, "立替の申請日"),
          repaid: day(row, "立替の入金日"),
          receipt: day(row, "領収書の提出日"),
          invoice: day(row, "請求書の提出日"),
        }),
      )
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    vendors,
    invoiceVendors: new Set(vendors.filter((v) => text(v, "請求書も要る") === "はい").map((v) => text(v, "名前"))),
    waitingAssets: new Set(assets.filter((r) => !r.cells["資産番号"] && r.cells["状態"] !== "廃棄済み" && r.cells["支出ID"]).map((r) => text(r, "支出ID"))),
    assets,
    assetNumbers: assets.map((r) => text(r, "資産番号")).filter(Boolean),
    wishes: liveRows(copy, "購入候補"),
    balances: liveRows(copy, "大学の残高").sort((a, b) => text(b, "確かめた日").localeCompare(text(a, "確かめた日")) || b.id.localeCompare(a.id)),
    rules: readRules(copy),
  };
}

// ---- 使える額と繰越（7.2、7.3） ----
export const isOrdered = (s: Pick<Spend, "goods" | "delivered">) => s.goods && !s.delivered;
const sum = (list: Iterable<number>) => [...list].reduce((a, b) => a + b, 0);

/** その研究費の費目。4つの基本の費目を先に、ほかは出てくる順に並べる */
export function itemsOf(book: Book, fund: string): string[] {
  const used = new Set([...book.allocs.filter((a) => a.fund === fund), ...book.spends.filter((s) => s.fund === fund)].map((x) => x.item));
  if (!book.allocs.some((a) => a.fund === fund)) BASIC_ITEMS.forEach((i) => used.add(i));
  return [...BASIC_ITEMS.filter((i) => used.has(i)), ...[...used].filter((i) => !BASIC_ITEMS.includes(i as never))];
}
export interface ItemBalance {
  item: string;
  carry: number;
  alloc: number;
  used: number;
  ordered: number;
  left: number;
}
export interface Balance {
  items: ItemBalance[];
  carry: number;
  alloc: number;
  used: number;
  ordered: number;
  left: number;
  /** 続けて使える研究費で、本人が入れた繰越額と自動の額との差。入れていなければ null */
  carryGap: number | null;
  /** 前の年度に、発注中のまま残っている額 */
  orderedBefore: number;
}
export function balance(book: Book, fund: Fund, year: number): Balance {
  const allocs = book.allocs.filter((a) => a.fund === fund.id && a.year === year);
  const spends = book.spends.filter((s) => s.fund === fund.id && s.year === year);
  const before = fund.carries && year > fiscalYear(fund.start) ? balance(book, fund, year - 1) : null;
  const manual = allocs.some((a) => a.carry !== null);
  const items = itemsOf(book, fund.id).map((item): ItemBalance => {
    const a = allocs.filter((x) => x.item === item);
    const own = spends.filter((s) => s.item === item);
    const auto = before?.items.find((i) => i.item === item)?.left ?? 0;
    const carry = manual ? sum(a.map((x) => x.carry ?? 0)) : auto;
    const alloc = sum(a.map((x) => x.plan - x.give)) + carry;
    const ordered = sum(own.filter(isOrdered).map((s) => s.amount));
    const used = sum(own.filter((s) => !isOrdered(s)).map((s) => s.amount));
    return { item, carry, alloc, used, ordered, left: alloc - used - ordered };
  });
  const total = (key: "carry" | "alloc" | "used" | "ordered" | "left") => sum(items.map((i) => i[key]));
  const carry = total("carry");
  return {
    items,
    carry,
    alloc: total("alloc"),
    used: total("used"),
    ordered: total("ordered"),
    left: total("left"),
    carryGap: manual && before ? carry - before.left : null,
    orderedBefore: before?.ordered ?? 0,
  };
}

// ---- 流用（7.4） ----
export const shiftLimitOf = (total: number) => Math.max(Math.floor(total / 2), 3_000_000);
export interface Shift {
  judge: "なし" | "表示だけ" | "注意" | "承認が要る";
  change: number;
  item: string | null;
  way: "増える" | "減る" | null;
  limit: number;
}
export function judgeShift(plan: Record<string, number>, use: Record<string, number>, limit: number): Shift {
  const names = Object.keys(plan);
  const x = (c: string) => (use[c] ?? 0) - plan[c]!;
  let top: Pick<Shift, "change" | "item" | "way"> = { change: 0, item: null, way: null };
  for (const item of names) {
    const up = x(item);
    const down = sum(names.filter((c) => c !== item).map(x));
    if (up > top.change) top = { change: up, item, way: "増える" };
    if (down > top.change) top = { change: down, item, way: "減る" };
  }
  const judge = top.change === 0 ? "なし" : top.change > limit ? "承認が要る" : top.change * 10 >= limit * 8 ? "注意" : "表示だけ";
  return { ...top, limit, judge };
}
export type ShiftResult = { kind: "off" } | { kind: "incomplete" } | { kind: "ok"; shift: Shift };
export function shiftOf(book: Book, fund: Fund, year: number): ShiftResult {
  const kaken = fund.kind !== "科研費以外";
  if (kaken ? !fund.lead : fund.shift !== "上限額") return { kind: "off" };
  const oneYear = fund.kind === "科研費（補助金）";
  const inRange = (y: number) => !oneYear || y === year;
  const allocs = book.allocs.filter((a) => a.fund === fund.id && inRange(a.year));
  const spends = book.spends.filter((s) => s.fund === fund.id && inRange(s.year));
  const planned = sum(allocs.map((a) => a.plan));
  const total = oneYear ? planned : (fund.total ?? planned);
  if (planned < total) return { kind: "incomplete" };
  const each = (f: (item: string) => number) => Object.fromEntries(itemsOf(book, fund.id).map((i) => [i, f(i)]));
  const plan = each((i) => sum(allocs.filter((a) => a.item === i).map((a) => a.plan + (oneYear ? (a.carry ?? 0) : 0))));
  const use = each((i) => sum(spends.filter((s) => s.item === i).map((s) => s.amount)) + sum(allocs.filter((a) => a.item === i).map((a) => a.givenUsed)));
  return { kind: "ok", shift: judgeShift(plan, use, kaken ? shiftLimitOf(total) : (fund.shiftLimit ?? 0)) };
}
export const yen = (n: number) => `${n.toLocaleString("en-US")}円`;
export function shiftText(book: Book, fund: Fund, year: number): { text: string; warn: boolean } | null {
  const r = shiftOf(book, fund, year);
  if (r.kind === "incomplete") return { text: "全期間の計画額を入れると、流用を計算できます。", warn: false };
  if (r.kind === "ok") {
    const { judge, item, way, change, limit } = r.shift;
    if (judge === "なし") return { text: "どの費目も計画の中に収まっています。", warn: false };
    if (judge === "承認が要る") return { text: "費目の変更に、承認の手続きが要ります。", warn: true };
    const how = way === "増える" ? `計画を ${yen(change)} 超えています` : `計画より ${yen(change)} 減る見込みです`;
    return { text: `${item}が${how}（${yen(limit)}まで承認なし）。`, warn: judge === "注意" };
  }
  if (fund.shift !== "できない") return null;
  const over = balance(book, fund, year).items.find((i) => i.left < 0);
  return over ? { text: `${over.item}が配分を ${yen(-over.left)} 超えています。この研究費は、費目の変更ができません。`, warn: true } : null;
}
/** 決まりの欄に出す文 */
export function shiftRule(fund: Pick<Fund, "kind" | "lead" | "shift" | "shiftLimit">, total: number): string {
  if (fund.kind !== "科研費以外") return fund.lead ? `1費目につき ${yen(shiftLimitOf(total))}まで承認なし` : "代表者に確かめる";
  if (fund.shift === "上限額") return `1費目につき ${yen(fund.shiftLimit ?? 0)}まで承認なし`;
  return fund.shift;
}

// ---- 期限（7.5） ----
export const yearEnd = (year: number) => `${year + 1}-03-31`;
export function deadlineOf(fund: Pick<Fund, "carries" | "end" | "closing">, today: string): string {
  const year = fiscalYear(today);
  const end = fund.carries || fund.end < yearEnd(year) ? fund.end : yearEnd(year);
  const inside = !fund.carries || fiscalYear(fund.end) === year;
  return inside && fund.closing && fiscalYear(fund.closing) === year && fund.closing < end ? fund.closing : end;
}
export function deadlineText(deadline: string, today: string): { text: string; warn: boolean } {
  const n = daysBetween(today, deadline);
  if (n < 0) return { text: "期限を過ぎました", warn: true };
  if (n === 0) return { text: "今日まで", warn: true };
  if (deadline <= yearEnd(fiscalYear(today))) return { text: `あと${n}日`, warn: true };
  return n <= 365 ? { text: `あと${n}日`, warn: false } : { text: "翌年度も使える", warn: false };
}
/** 3月31日までに使う額 */
export function toSpend(book: Book, today: string): { funds: Fund[]; amount: number } {
  const year = fiscalYear(today);
  const rows = book.funds
    .filter((f) => f.active && deadlineOf(f, today) <= yearEnd(year))
    .map((f) => ({ f, left: balance(book, f, year).left }))
    .filter((r) => r.left > 0);
  return { funds: rows.map((r) => r.f), amount: sum(rows.map((r) => r.left)) };
}

// ---- 支払い方法ごとの期限（7.6、7.7） ----
type Pay = Pick<Spend, "method" | "date" | "item" | "goods" | "delivered" | "vendor">;
export const claimDue = (s: Pick<Spend, "date" | "item">, rules: Rules): string | null => (s.item === TRAVEL ? null : addDays(s.date, rules.claimDays));
export const cardDue = (s: Pick<Spend, "date" | "goods" | "delivered">, rules: Rules): string | null => {
  const from = s.goods ? s.delivered : s.date;
  return from && addDays(from, rules.cardDays);
};
export const cardBlocked = (date: string, rules: Rules) => rules.cardMonths.includes(Number(date.slice(5, 7)));
export const cardPapers = (vendor: string, book: Pick<Book, "invoiceVendors">): ("領収書" | "請求書")[] => (book.invoiceVendors.has(vendor) ? ["領収書", "請求書"] : ["領収書"]);
export const missingPapers = (s: Spend, book: Book) => (s.method === "法人カード" ? cardPapers(s.vendor, book).filter((p) => !(p === "領収書" ? s.receipt : s.invoice)) : []);

export const monthDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
export const longDay = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;
export interface Note {
  title: string;
  body: string;
}
/** 記録する前に知らせること */
export function payNotes(s: Pay & { amount: number | null }, book: Book): Note[] {
  const { rules } = book;
  const notes: Note[] = [];
  if (s.method === "立替払い") {
    const due = claimDue(s, rules);
    notes.push(
      due
        ? { title: `立替払請求書は ${longDay(due)}までに`, body: `支払った日の翌日から${rules.claimDays}日以内です。「やること」に入れて、近づいたら知らせます。` }
        : { title: "旅費システムで精算します", body: "立替払請求書の期限は出しません。申請日と入金日は記録できます。" },
    );
    if ((s.amount ?? 0) >= rules.approvalFrom) notes.push({ title: "事前の承認が要ります", body: `1件${yen(rules.approvalFrom)}以上の立替払いは、事前の承認が要ります。` });
  }
  if (s.method === "法人カード") {
    if (cardBlocked(s.date, rules)) notes.push({ title: `${rules.cardMonths.map((m) => `${m}月`).join("と")}は、法人カードを使えません`, body: "すでに使ったものなら、そのまま記録できます。" });
    if (s.item === TRAVEL) notes.push({ title: "旅費には使えません", body: "乗車券、航空券、宿泊料には、法人カードを使えません。" });
    if (s.item === "その他") notes.push({ title: "学会参加費を払うとき", body: "懇親会費と一体で請求される学会参加費には、法人カードを使えません。" });
    const papers = cardPapers(s.vendor, book).join("と");
    const due = cardDue(s, rules);
    notes.push(
      due
        ? { title: `${papers}は ${longDay(due)}までに`, body: `${s.goods ? "届いた日" : "使った日"}から${rules.cardDays}日以内です。「やること」に入れて、近づいたら知らせます。` }
        : { title: `${papers}は 届いてから${rules.cardDays}日以内に`, body: "届くまでは「やること」に出ません。" },
    );
  }
  return notes;
}

// ---- 状態（8.3） ----
export interface Status {
  text: string;
  tone: "ordered" | "warn" | "plain" | "done";
}
export function statusOf(s: Spend, book: Book): Status[] {
  const list: Status[] = [];
  if (isOrdered(s)) list.push({ text: "発注中", tone: "ordered" });
  if (s.goods && s.delivered && !s.inspected) list.push({ text: "検収待ち", tone: "warn" });
  if (s.method === "立替払い") {
    const due = claimDue(s, book.rules);
    if (s.repaid) list.push({ text: "入金済み", tone: "done" });
    else if (s.claimed) list.push({ text: "申請済み", tone: "plain" });
    else list.push({ text: due ? `未申請 ${monthDay(due)}まで` : "未申請", tone: "warn" });
  }
  if (missingPapers(s, book).length) {
    const due = cardDue(s, book.rules);
    list.push(due ? { text: `書類 ${monthDay(due)}まで`, tone: "warn" } : { text: "書類は届いてから", tone: "plain" });
  }
  if (book.waitingAssets.has(s.id)) list.push({ text: "資産番号待ち", tone: "warn" });
  return list.length ? list.slice(0, 2) : [{ text: "完了", tone: "done" }];
}
export const STATES = ["やることあり", "発注中", "完了"] as const;
export type State = (typeof STATES)[number];
export function inState(s: Spend, state: State, book: Book): boolean {
  const list = statusOf(s, book);
  if (state === "発注中") return isOrdered(s);
  return state === "完了" ? list.every((x) => x.tone === "done") : list.some((x) => x.tone === "warn");
}

// ---- やること（7.13） ----
export interface Todo {
  name: string;
  detail: string;
  due: string | null;
  count: number;
  /** 押したときに開くもの */
  open: { spend: string } | { fund: string } | { state: State; year: number } | { page: "reagents" | "assets" } | "sync";
}
export function remainText(n: number): { text: string; warn: boolean } {
  return { text: n < 0 ? `${-n}日過ぎています` : n === 0 ? "今日まで" : `あと${n}日`, warn: n <= 7 };
}
/** kucrs は、試薬の台帳から数えたもの */
export function todosOf(book: Book, today: string, problems: string[], kucrs: Pick<Todo, "name" | "detail" | "count"> | null = null): Todo[] {
  const year = fiscalYear(today);
  const dated: Todo[] = [];
  for (const s of book.spends) {
    if (s.method === "立替払い" && !s.claimed && !s.repaid && s.item !== TRAVEL)
      dated.push({ name: "立替払いを申請する", detail: `${s.name}　${yen(s.amount)}`, due: claimDue(s, book.rules), count: 1, open: { spend: s.id } });
    const papers = missingPapers(s, book);
    const due = cardDue(s, book.rules);
    if (papers.length && due) dated.push({ name: "法人カードの書類を出す", detail: `${s.name}の${papers.join("と")}`, due, count: 1, open: { spend: s.id } });
  }
  const active = book.funds.filter((f) => f.active);
  for (const f of active) {
    const due = deadlineOf(f, today);
    const { left } = balance(book, f, year);
    const open = { fund: f.id };
    if (!f.carries && left > 0 && due >= today && daysBetween(today, due) <= 60) dated.push({ name: "研究費を使い切る", detail: `${f.name}　${yen(left)}`, due, count: 1, open });
    const report = f.row.cells["次の報告の期限"] as string | null;
    if (report && daysBetween(today, report) <= 30) dated.push({ name: "報告書を出す", detail: `${f.row.cells["次の報告"] ?? "報告書"}　${f.name}`, due: report, count: 1, open });
  }
  dated.sort((a, b) => a.due!.localeCompare(b.due!));
  const group = (name: string, list: Spend[], state: State): Todo[] =>
    list.length ? [{ name, detail: list.map((s) => s.name).join("、"), due: null, count: list.length, open: list.length === 1 ? { spend: list[0]!.id } : { state, year: list[0]!.year } }] : [];
  const waiting = book.assets.filter((r) => !r.cells["資産番号"] && r.cells["状態"] !== "廃棄済み");
  const shifts = active.flatMap((f): Todo[] => {
    const r = shiftOf(book, f, year);
    const heavy = r.kind === "ok" && (r.shift.judge === "注意" || r.shift.judge === "承認が要る");
    return heavy ? [{ name: "費目の流用を確かめる", detail: `${f.name}の${r.shift.item}`, due: null, count: 1, open: { fund: f.id } }] : [];
  });
  const gaps = active.flatMap((f): Todo[] => {
    const { carryGap } = balance(book, f, year);
    return carryGap ? [{ name: "繰越の額を確かめる", detail: `${f.name}　自動の額より ${yen(Math.abs(carryGap))} ${carryGap > 0 ? "多い" : "少ない"}`, due: null, count: 1, open: { fund: f.id } }] : [];
  });
  return [
    ...dated,
    ...(problems.length ? [{ name: "台帳の読めない値を直す", detail: problems[0]!, due: null, count: problems.length, open: "sync" as const }] : []),
    ...group("検収を受ける", book.spends.filter((s) => s.goods && s.delivered && !s.inspected), "やることあり"),
    ...group("前の年度の発注を確かめる", book.spends.filter((s) => s.year < year && isOrdered(s)), "発注中"),
    ...gaps,
    ...(kucrs ? [{ ...kucrs, due: null, open: { page: "reagents" as const } }] : []),
    ...shifts,
    ...(waiting.length
      ? [{ name: "資産番号を入れる", detail: waiting.map((r) => `${text(r, "名称／規格")}${r.cells["取得日"] ? `（${monthDay(text(r, "取得日"))} 納品）` : ""}`).join("、"), due: null, count: waiting.length, open: { page: "assets" as const } }]
      : []),
  ];
}

// ---- 台帳への変更を作る ----
export const addRow = (sheet: string, id: string, cells: Cells, number?: { kind: NumberKind; year: number }): Change => ({
  type: "add",
  sheet,
  id,
  cells: Object.fromEntries(Object.entries(cells).filter(([, v]) => v !== null && v !== "")),
  ...(number ? { number } : {}),
});
/** 変わった列だけの変更にする。何も変わらなければ null */
export function editRow(sheet: string, row: Row, set: Cells): Change | null {
  const clean = (v: Value | undefined) => (v === undefined || v === "" ? null : v);
  const changed = Object.entries(set).filter(([c, v]) => clean(v) !== clean(row.cells[c]));
  if (!changed.length) return null;
  const pick = (c: string): [string, Value] => [c, clean(row.cells[c])];
  return {
    type: "edit",
    sheet,
    id: row.id,
    version: row.version,
    before: Object.fromEntries([...changed.map(([c]) => pick(c)), pick("削除日時")]),
    set: Object.fromEntries(changed.map(([c, v]) => [c, clean(v)])),
  };
}
/** 研究費と一緒にごみ箱へ入れるシート */
export const FUND_CHILDREN = ["配分", "購入・支出", "大学の残高"] as const;
/** 研究費を、配分、支出、残高と一緒にごみ箱へ入れる。同じ日時を入れておき、戻すときの目印にする */
export function trashFund(copy: Copy, fund: Row, at: string): Change[] {
  const rows = FUND_CHILDREN.flatMap((sheet) => liveRows(copy, sheet).filter((r) => r.cells["研究費ID"] === fund.id).map((r) => ({ sheet: sheet as string, r })));
  return [{ sheet: "研究費", r: fund }, ...rows].map(({ sheet, r }) => editRow(sheet, r, { 削除日時: at })!);
}
export function restoreFund(copy: Copy, fund: Row): Change[] {
  const at = fund.cells["削除日時"];
  const rows = FUND_CHILDREN.flatMap((sheet) => allRows(copy, sheet).filter((r) => r.cells["研究費ID"] === fund.id && r.cells["削除日時"] === at).map((r) => ({ sheet: sheet as string, r })));
  return [{ sheet: "研究費", r: fund }, ...rows].map(({ sheet, r }) => editRow(sheet, r, { 削除日時: null })!);
}
export interface Trashed {
  ledger: LedgerKind;
  sheet: string;
  row: Row;
  name: string;
  at: string;
  /** 一緒に戻るもの */
  with: number;
  /** 研究費がごみ箱にあり、先にそちらを戻す必要がある */
  blocked: boolean;
}
export function trashList(copies: Record<LedgerKind, Copy>): Trashed[] {
  const copy = copies.funds;
  const funds = new Map(allRows(copy, "研究費").map((r) => [r.id, r]));
  const nameOf = (sheet: string, r: Row, ledger: LedgerKind = "funds") => String(r.cells[sheetOf(ledger, sheet).columns.find((c) => ["名前", "品名", "名称／規格"].includes(c.name))?.name ?? ""] ?? "");
  const list = ["研究費", "購入・支出", "購入候補", "備品", "業者"].flatMap((sheet) =>
    allRows(copy, sheet)
      .filter(isTrashed)
      .flatMap((row): Trashed[] => {
        const fund = sheet === "購入・支出" ? funds.get(String(row.cells["研究費ID"])) : undefined;
        const at = String(row.cells["削除日時"]);
        if (fund?.cells["削除日時"] === at) return []; // 研究費と一緒に入ったもの
        const children = sheet === "研究費" ? restoreFund(copy, row).filter((c) => c.type === "edit" && c.sheet === "購入・支出").length : 0;
        return [{ ledger: "funds", sheet, row, name: nameOf(sheet, row), at, with: children, blocked: !!fund && isTrashed(fund) }];
      }),
  );
  const items = new Map(allRows(copies.stock, "品目").map((r) => [r.id, r]));
  for (const sheet of ["品目", "試薬"])
    for (const row of allRows(copies.stock, sheet).filter(isTrashed)) {
      const item = items.get(String(row.cells["品目ID"]));
      const name = sheet === "品目" ? nameOf(sheet, row, "stock") : `${text(row, "管理番号")} ${item ? text(item, "品名") : ""}`.trim();
      list.push({ ledger: "stock", sheet, row, name, at: text(row, "削除日時"), with: 0, blocked: sheet === "試薬" && !!item && isTrashed(item) });
    }
  return list.sort((a, b) => b.at.localeCompare(a.at));
}
