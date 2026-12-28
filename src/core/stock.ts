/** 試薬、消耗品、再発注の依頼の計算と、台帳への変更（仕様 7.9、8.3）。研究費の台帳がなくても動く。 */
import { addRow, editRow, isOrdered, liveRows, longDay, monthDay, type Book, type Method, type Spend } from "./book";
import { type Cells, type Change, type Copy, type Part, type Row } from "./sync/model";
import { daysBetween, fiscalYear } from "./time";
import { ulid } from "./ulid";

/** 台帳の「種類」の値。画面では、試薬を「1本ずつ管理」、消耗品を「数だけ管理」と呼ぶ（D-35） */
export type ItemKind = "試薬" | "消耗品";
export interface Item {
  row: Row;
  id: string;
  kind: ItemKind;
  name: string;
  maker: string;
  model: string;
  size: string;
  unit: string;
  vendor: string;
  link: string;
  price: number | null;
  hazards: string[];
  sds: string;
  kucrs: boolean;
  shelf: string;
  low: number | null;
  usual: number | null;
  /** 1つに入っている数と、その単位。例：1箱に 96 prep */
  inner: number | null;
  innerUnit: string;
  /** いつもの保管場所の ID */
  place: string;
}
export interface Place {
  row: Row;
  id: string;
  name: string;
  order: number;
}
export interface Reagent {
  row: Row;
  id: string;
  number: string;
  item: string;
  ordered: string | null;
  vendor: string;
  delivered: string | null;
  opened: string | null;
  finished: string | null;
  scrapped: boolean;
  kucrsIn: string | null;
  kucrsOut: string | null;
  spend: string;
  buyer: string;
  openedBy: string;
  finishedBy: string;
  /** はじめに入っていた数と、残り。中身を数えない品目では null */
  full: number | null;
  left: number | null;
  /** この1本だけの場所。空なら、品目のいつもの場所 */
  place: string;
}
export interface Move {
  row: Row;
  id: string;
  item: string;
  delta: number;
  at: string;
  reason: string;
  by: string;
  spend: string;
  /** 中身を使ったときの、その1本の ID */
  reagent: string;
}
export interface Request {
  row: Row;
  id: string;
  item: string;
  count: number;
  note: string;
  at: string;
  by: string;
  cause: "使い切り" | "下限" | "手で";
  number: string;
  state: "依頼中" | "発注済み" | "見送り";
  /** 発注した支出の ID。研究費を使わない人が発注したときは、届いた品と結ぶためだけの番号 */
  spend: string;
  orderedOn: string | null;
  orderedAt: string;
  orderedBy: string;
}
export interface Stock {
  items: Map<string, Item>;
  /** 管理番号の新しい順 */
  reagents: Reagent[];
  /** 新しい順 */
  moves: Move[];
  requests: Request[];
  /** 並び順のとおり */
  places: Place[];
}
export const WARN_HAZARDS = ["急性毒性", "発がん性", "生殖毒性", "変異原性", "腐食性", "爆発性"];
export const HAZARDS = [...WARN_HAZARDS, "引火性", "酸化性", "高圧ガス", "感作性", "水生環境有害性", "そのほか"];

const text = (r: Row, c: string) => String(r.cells[c] ?? "");
const maybe = <T extends string | number>(r: Row, c: string) => (r.cells[c] ?? null) as T | null;

export function readStock(copy: Copy): Stock {
  const items = liveRows(copy, "品目").map(
    (row): Item => ({
      row,
      id: row.id,
      kind: text(row, "種類") as ItemKind,
      name: text(row, "品名"),
      maker: text(row, "メーカー"),
      model: text(row, "型番"),
      size: text(row, "内容量"),
      unit: text(row, "単位"),
      vendor: text(row, "業者"),
      link: text(row, "リンク"),
      price: maybe<number>(row, "単価"),
      hazards: text(row, "有害性").split(/[,、]/).map((h) => h.trim()).filter(Boolean),
      sds: text(row, "SDS"),
      kucrs: text(row, "KUCRS") === "要る",
      shelf: text(row, "棚番号"),
      low: maybe<number>(row, "下限"),
      usual: maybe<number>(row, "いつもの数"),
      inner: maybe<number>(row, "中身の数"),
      innerUnit: text(row, "中身の単位"),
      place: text(row, "場所ID"),
    }),
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const moves = liveRows(copy, "消耗品の出入り").map(
    (row): Move => ({ row, id: row.id, item: text(row, "品目ID"), delta: maybe<number>(row, "増減") ?? 0, at: text(row, "日時"), reason: text(row, "理由"), by: text(row, "記録した人"), spend: text(row, "支出ID"), reagent: text(row, "試薬ID") }),
  );
  const used = new Map<string, number>();
  for (const m of moves) if (m.reagent) used.set(m.reagent, (used.get(m.reagent) ?? 0) + m.delta);
  return {
    items: byId,
    reagents: liveRows(copy, "試薬")
      .map(
        (row): Reagent => {
          const full = byId.get(text(row, "品目ID"))?.inner == null ? null : (maybe<number>(row, "中身の数") ?? byId.get(text(row, "品目ID"))!.inner);
          return {
          row,
          id: row.id,
          number: text(row, "管理番号"),
          item: text(row, "品目ID"),
          ordered: maybe<string>(row, "注文日"),
          vendor: text(row, "業者"),
          delivered: maybe<string>(row, "納品日"),
          opened: maybe<string>(row, "開封日"),
          finished: maybe<string>(row, "使い切り日"),
          scrapped: text(row, "終わり方") === "廃棄",
          kucrsIn: maybe<string>(row, "KUCRS 入庫の登録日"),
          kucrsOut: maybe<string>(row, "KUCRS 使い切りの登録日"),
          spend: text(row, "支出ID"),
          buyer: text(row, "買った人"),
          openedBy: text(row, "開封した人"),
          finishedBy: text(row, "使い切った人"),
          full,
          left: full === null ? null : row.cells["使い切り日"] ? 0 : Math.max(0, full + (used.get(row.id) ?? 0)),
          place: text(row, "場所ID"),
          };
        },
      )
      .sort((a, b) => (a.number && b.number ? b.number.localeCompare(a.number, "en", { numeric: true }) : Number(!!a.number) - Number(!!b.number)) || b.id.localeCompare(a.id)),
    moves: moves.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)),
    places: liveRows(copy, "保管場所").map((row): Place => ({ row, id: row.id, name: text(row, "名前"), order: maybe<number>(row, "並び順") ?? 0 })).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)),
    requests: liveRows(copy, "再発注の依頼")
      .map(
        (row): Request => ({
          row,
          id: row.id,
          item: text(row, "品目ID"),
          count: maybe<number>(row, "数") ?? 1,
          note: text(row, "メモ"),
          at: text(row, "依頼日時"),
          by: text(row, "依頼者"),
          cause: text(row, "きっかけ") as Request["cause"],
          number: text(row, "管理番号"),
          state: text(row, "状態") as Request["state"],
          spend: text(row, "支出ID"),
          orderedOn: maybe<string>(row, "発注日"),
          orderedAt: text(row, "発注日時"),
          orderedBy: text(row, "発注した人"),
        }),
      )
      .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)),
  };
}

// ---- 試薬 ----
export type ReagentState = "未開封" | "開封中" | "使い切り";
export const reagentState = (r: Reagent): ReagentState => (r.finished ? "使い切り" : r.opened ? "開封中" : "未開封");
/** KUCRS に、まだ登録していないこと */
export function kucrsMissing(r: Reagent, stock: Stock): ("入庫" | "使い切り")[] {
  if (!stock.items.get(r.item)?.kucrs) return [];
  return [...(r.kucrsIn ? [] : ["入庫" as const]), ...(r.finished && !r.kucrsOut ? ["使い切り" as const] : [])];
}
export const unopenedOf = (stock: Stock, item: string) => stock.reagents.filter((r) => r.item === item && reagentState(r) === "未開封").length;

// ---- 在庫 ----
/** 数だけ管理する品目の在庫 */
export const onHand = (stock: Stock, item: string) => stock.moves.filter((m) => m.item === item && !m.reagent).reduce((a, m) => a + m.delta, 0);
/** 1本ずつ管理する品目の、使い切っていないもの。開封中、番号の順 */
export const piecesOf = (stock: Stock, item: string) =>
  stock.reagents.filter((r) => r.item === item && !r.finished).sort((a, b) => Number(!!b.opened) - Number(!!a.opened) || a.number.localeCompare(b.number, "en", { numeric: true }));
/** 下限と比べる数。中身を数える品目では、残りの合計（例 184 prep） */
export function stockLeft(stock: Stock, item: Item): number {
  if (item.kind === "消耗品") return onHand(stock, item.id);
  const list = piecesOf(stock, item.id);
  return item.inner === null ? list.length : list.reduce((a, r) => a + (r.left ?? 0), 0);
}
/** 下限と比べる数の単位 */
export const leftUnit = (item: Item) => (item.kind === "試薬" && item.inner !== null ? item.innerUnit : item.unit);
/** 数と単位。prep のような英字の単位は、数との間を空ける */
export const withUnit = (n: number, unit: string) => `${n.toLocaleString("en-US")}${/^[A-Za-zµμ]/.test(unit) ? " " : ""}${unit}`;
/** 例 1箱 96 prep */
export const innerText = (item: Pick<Item, "inner" | "innerUnit" | "unit">) => (item.inner === null ? "" : `1${item.unit}に ${withUnit(item.inner, item.innerUnit)}`);
export const placeName = (stock: Stock, id: string) => stock.places.find((p) => p.id === id)?.name ?? "";
/** その1本の場所。決めていなければ、品目のいつもの場所 */
export const placeOf = (stock: Stock, r: Reagent) => placeName(stock, r.place) || placeName(stock, stock.items.get(r.item)?.place ?? "");
export const itemPlaces = (stock: Stock, item: Item) => (item.kind === "消耗品" ? [placeName(stock, item.place)] : [...new Set(piecesOf(stock, item.id).map((r) => placeOf(stock, r)))].concat(piecesOf(stock, item.id).length ? [] : [placeName(stock, item.place)])).filter(Boolean);
export const UNITS = ["箱", "袋", "本", "個", "瓶", "缶", "パック", "セット", "キット", "巻", "枚", "式"];
export const INNER_UNITS = ["prep", "回", "本", "個", "枚", "セット", "袋", "パック", "巻", "mL", "µL", "g"];
export const isLow = (item: Item, count: number) => item.low !== null && count < item.low;

// ---- 注文と依頼 ----
/** その品目の、これまでの注文。新しい順。品目につながる前の支出は、型番が同じなら含める */
export const ordersOf = (book: Book, item: Item): Spend[] =>
  book.spends.filter((s) => s.row.cells["品目ID"] === item.id || (!s.row.cells["品目ID"] && item.model !== "" && s.row.cells["型番"] === item.model));
/** 試薬と消耗品の台帳から分かる、前回の注文。共有している人は、ほかの人の支出を見られないので、これで補う */
export function lastKnown(stock: Stock, item: Item): { date: string; vendor: string; count: number } | null {
  const placed = stock.requests.filter((r) => r.item === item.id && r.state === "発注済み" && r.orderedOn).map((r) => ({ date: r.orderedOn!, vendor: item.vendor, count: r.count }));
  const days = new Map<string, Reagent[]>();
  for (const r of stock.reagents) if (r.item === item.id && r.ordered) days.set(r.ordered, [...(days.get(r.ordered) ?? []), r]);
  const bought = [...days].map(([date, list]) => ({ date, vendor: list[0]!.vendor || item.vendor, count: list.length }));
  return [...placed, ...bought].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}
export const lastCount = (book: Book, stock: Stock, item: Item): number | null => ordersOf(book, item)[0]?.count ?? lastKnown(stock, item)?.count ?? null;
export const openRequest = (stock: Stock, item: string) => stock.requests.find((r) => r.item === item && r.state === "依頼中");
/** 再発注する数の初期値。下限が中身の数（prep など）のときは、箱の数には使わない */
export const orderCount = (item: Pick<Item, "usual" | "low"> & { kind?: ItemKind; inner?: number | null }, lastCount: number | null) => item.usual ?? lastCount ?? ((item.kind === "試薬" && item.inner != null ? 1 : item.low) || 1);
/** 下限からの依頼の数。出さないときは null */
export function autoRequest(s: { left: number; low: number | null; requested: boolean; ordered: boolean; usual: number | null; last: number | null }): number | null {
  if (s.low === null || s.left >= s.low || s.requested || s.ordered) return null;
  return orderCount(s, s.last);
}
export interface Context {
  stock: Stock;
  book: Book;
  today: string;
  /** 例 2026-12-24T18:42:05+09:00 */
  at: string;
  now: number;
  /** 記録に残す名前 */
  who: string;
}
export const requestRow = (c: Context, item: string, count: number, cause: Request["cause"], more: Cells = {}): Change =>
  addRow("再発注の依頼", ulid(c.now), { 品目ID: item, 数: count, 依頼日時: c.at, 依頼者: c.who || "（不明）", きっかけ: cause, 状態: "依頼中", ...more });

const WAIT_DAYS = 90;
/** 発注して、まだ届いていないもの。ほかの人の発注は研究費の台帳では分からないので、依頼の記録で調べる（仕様 7.9） */
export function openOrder(c: Pick<Context, "stock" | "book" | "today">, item: string): Request | undefined {
  return c.stock.requests.find((r) => {
    if (r.item !== item || r.state !== "発注済み" || !r.spend || !r.orderedOn || daysBetween(r.orderedOn, c.today) > WAIT_DAYS) return false;
    const mine = c.book.spends.find((s) => s.id === r.spend);
    if (mine && !isOrdered(mine)) return false;
    return !c.stock.reagents.some((x) => x.spend === r.spend) && !c.stock.moves.some((m) => m.spend === r.spend);
  });
}
/** 発注したことを、一緒に使う人にも分かるように残す。依頼があればそれを、なければ新しい行を「発注済み」にする */
export function noteOrder(c: Context, item: string, count: number, spend: string): Change {
  const done = { 状態: "発注済み", 数: count, 発注日: c.today, 支出ID: spend, 発注した人: c.who, 発注日時: c.at };
  const open = openRequest(c.stock, item);
  return open ? editRow("再発注の依頼", open.row, done)! : requestRow(c, item, count, "手で", done);
}
/** 支出をごみ箱に入れたとき、その発注を待っている記録も外す */
export const dropOrder = (c: Pick<Context, "stock">, spend: string): Change[] =>
  c.stock.requests.filter((r) => r.spend === spend && r.state === "発注済み").flatMap((r) => editRow("再発注の依頼", r.row, { 状態: "見送り" }) ?? []);

/** 在庫の増減。減るときは、下限を下回っていたら出す依頼を、条件付きで添える */
export function moveStock(c: Context, item: Item, delta: number, reason: "取り出した" | "届いた" | "数え直した", spend = ""): Change[] {
  const move = addRow("消耗品の出入り", ulid(c.now), { 品目ID: item.id, 増減: delta, 日時: c.at, 理由: reason, 記録した人: c.who, 支出ID: spend });
  return delta < 0 ? [move, ...askIfLow(c, item)] : [move];
}
/** 下限を決めた品目が減るときに添える依頼。書くときに下限を下回っていなければ、足さない */
function askIfLow(c: Context, item: Item): Change[] {
  if (item.low === null || ordersOf(c.book, item).some(isOrdered) || openOrder(c, item.id)) return [];
  const request = requestRow(c, item.id, orderCount(item, lastCount(c.book, c.stock, item)), "下限");
  return [{ ...(request as Extract<Change, { type: "add" }>), unlessStocked: item.id }];
}
const editReagent = (r: Reagent, set: Cells): Change[] => [editRow("試薬", r.row, set) ?? []].flat();
export const openReagent = (c: Context, r: Reagent): Change[] => editReagent(r, { 開封日: c.today, 開封した人: c.who });
export function finishReagent(c: Context, r: Reagent, scrapped = false): Change[] {
  const item = c.stock.items.get(r.item);
  return [...editReagent(r, { 使い切り日: c.today, 終わり方: scrapped ? "廃棄" : "使い切り", 使い切った人: c.who }), ...(item ? askIfLow(c, item) : [])];
}
/** 1本の中身の残りを変える。はじめて使うなら開封、なくなれば使い切りも、一緒に記録する */
export function setLeft(c: Context, r: Reagent, left: number, reason: "使った" | "数え直した"): Change[] {
  const item = c.stock.items.get(r.item);
  if (!item || r.left === null || left < 0 || left === r.left) return [];
  const down = left < r.left;
  const set: Cells = { ...(down && !r.opened ? { 開封日: c.today, 開封した人: c.who } : {}), ...(left === 0 ? { 使い切り日: c.today, 終わり方: "使い切り", 使い切った人: c.who } : {}) };
  // 重なった記録で合計が負になっていても、数え直した数にそろえる
  const now = (r.full ?? 0) + c.stock.moves.filter((m) => m.reagent === r.id).reduce((a, m) => a + m.delta, 0);
  const delta = reason === "使った" ? left - r.left : left - now;
  const move = addRow("消耗品の出入り", ulid(c.now), { 品目ID: item.id, 試薬ID: r.id, 増減: delta, 日時: c.at, 理由: reason, 記録した人: c.who });
  return [...(Object.keys(set).length ? editReagent(r, set) : []), move, ...(down ? askIfLow(c, item) : [])];
}
/** 今回の金額の見込み。税込 */
export function estimate(item: Item, orders: Spend[], count: number): number | null {
  const last = orders[0];
  const unit = last ? (last.price ?? Math.floor(last.amount / Math.max(1, last.count))) : item.price;
  return unit === null ? null : unit * count;
}
export function whenText(at: string, today: string): string {
  const day = at.slice(0, 10);
  return day === today ? `今日 ${at.slice(11, 16)}` : day.slice(0, 4) === today.slice(0, 4) ? longDay(day) : day.split("-").map(Number).join("/");
}
/** 依頼のわけ */
export function requestReason(r: Request, item: Item, c: Pick<Context, "stock" | "today">): string {
  const when = whenText(r.at, c.today);
  if (r.cause === "使い切り") {
    const left = unopenedOf(c.stock, item.id);
    return `${when} に${r.number ? ` ${r.number} を` : ""}使い切り。${left ? `未開封が ${left}${item.unit}あります` : "未開封はありません"}。`;
  }
  if (r.cause === "下限") return `残り${withUnit(stockLeft(c.stock, item), leftUnit(item))}で、下限の${withUnit(item.low ?? 0, leftUnit(item))}を下回りました。`;
  return `${when} に依頼しました。`;
}

// ---- 発注を確定する ----
export interface OrderLine {
  request: Request;
  item: Item;
  count: number;
  amount: number;
  /** 空なら、研究費の台帳には書かない */
  fund: string;
  method: Method;
}
export function placeOrder(c: Context, vendor: string, lines: OrderLine[]): Part[] {
  const spends = lines.map((l) => ({
    l,
    id: ulid(c.now),
  }));
  return [
    { ledger: "stock", changes: spends.map(({ l, id }) => editRow("再発注の依頼", l.request.row, { 状態: "発注済み", 発注日: c.today, 支出ID: id, 数: l.count, 発注した人: c.who, 発注日時: c.at })!) },
    {
      ledger: "funds",
      changes: spends.filter(({ l }) => l.fund).map(({ l, id }) =>
        addRow("購入・支出", id, {
          日付: c.today,
          年度: fiscalYear(c.today),
          品名: l.item.name,
          型番: l.item.model,
          メーカー: l.item.maker,
          業者: vendor,
          研究費ID: l.fund,
          費目: "物品費",
          数: l.count,
          単位: l.item.unit,
          単価: l.amount % l.count === 0 ? l.amount / l.count : null,
          金額: l.amount,
          支払い方法: l.method,
          品物: "はい",
          品目ID: l.item.id,
          依頼ID: l.request.id,
        }),
      ),
    } as Part,
  ].filter((p) => p.changes.length) as Part[];
}

// ---- 届いた品 ----
export type Manage = { to: "item"; id: string } | { to: "new"; kind: ItemKind; kucrs: boolean; unit: string; inner: number | null; innerUnit: string; place: string } | { to: "none" };
export interface Arrival {
  spend: Spend;
  got: number;
  /** 届いた分の金額 */
  amount: number;
  /** 注文より少ないとき。later は残りを別の行に分ける */
  rest: "later" | "never" | null;
  inspected: boolean;
  label: boolean;
  kucrs: boolean;
  manage: Manage;
  /** 備品として登録するときの区分 */
  asset: string | null;
}
/** 届いた分の金額。端数は、こちらに入れる */
export const splitAmount = (amount: number, count: number, got: number) => amount - Math.floor(amount / count) * (count - got);

/** 戻り値の reagents は、ラベルを作る試薬の ID */
export function receive(c: Context, lines: Arrival[], delivered: string, year: number | null): { parts: Part[]; reagents: string[] } {
  const stock: Change[] = [];
  const funds: Change[] = [];
  const reagents: string[] = [];
  for (const a of lines) {
    const s = a.spend;
    const cell = (name: string) => String(s.row.cells[name] ?? "");
    let itemId = a.manage.to === "item" ? a.manage.id : "";
    let kind: ItemKind | null = a.manage.to === "item" ? (c.stock.items.get(itemId)?.kind ?? null) : a.manage.to === "new" ? a.manage.kind : null;
    let kucrs = a.manage.to === "item" ? !!c.stock.items.get(itemId)?.kucrs : a.manage.to === "new" && a.manage.kucrs;
    const inner = a.manage.to === "item" ? (c.stock.items.get(itemId)?.inner ?? null) : a.manage.to === "new" ? a.manage.inner : null;
    const day = s.delivered ?? delivered;
    if (a.manage.to === "new") {
      itemId = ulid(c.now);
      stock.push(
        addRow("品目", itemId, { 種類: a.manage.kind, 品名: s.name, メーカー: cell("メーカー"), 型番: cell("型番"), 単位: a.manage.unit || "個", 中身の数: a.manage.inner, 中身の単位: a.manage.innerUnit, 場所ID: a.manage.place, 業者: s.vendor, 単価: s.price, KUCRS: kucrs ? "要る" : "要らない" }, a.manage.kind === "消耗品" ? { kind: "shelf", year: 0 } : undefined),
      );
    } else if (itemId && s.price !== null) {
      const change = editRow("品目", c.stock.items.get(itemId)!.row, { 単価: s.price });
      if (change) stock.push(change);
    }
    if (kind === "試薬" && a.label)
      for (let i = 0; i < a.got; i++) {
        const id = ulid(c.now);
        reagents.push(id);
        stock.push(addRow("試薬", id, { 品目ID: itemId, 注文日: s.date, 業者: s.vendor, 納品日: day, "KUCRS 入庫の登録日": kucrs && a.kucrs ? c.today : null, 支出ID: s.id, 買った人: c.who, 中身の数: inner }, { kind: "reagent", year: fiscalYear(day) }));
      }
    if (kind === "消耗品") stock.push(addRow("消耗品の出入り", ulid(c.now), { 品目ID: itemId, 増減: a.got, 日時: c.at, 理由: "届いた", 支出ID: s.id, 記録した人: c.who }));

    const short = a.got < s.count;
    const set: Cells = { 納品日: day, 検収日: s.inspected ?? (a.inspected ? day : null), 数: a.got, 金額: a.amount, 品目ID: itemId || cell("品目ID"), ...(year === null ? {} : { 年度: year }) };
    const change = editRow("購入・支出", s.row, set);
    if (change) funds.push(change);
    if (short && a.rest === "later") {
      const { ID: _i, 版: _v, 更新日時: _t, 更新者: _b, 操作: _o, 削除日時: _d, ...rest } = s.row.cells;
      funds.push(addRow("購入・支出", ulid(c.now), { ...rest, 数: s.count - a.got, 金額: s.amount - a.amount, 品目ID: itemId || cell("品目ID") }));
    }
    if (a.asset) funds.push(...assetRows(c, { ...s, count: a.got, amount: a.amount, delivered: day }, a.asset));
  }
  return { parts: [{ ledger: "stock", changes: stock } as Part, { ledger: "funds", changes: funds } as Part].filter((p) => p.changes.length), reagents };
}

// ---- 備品（7.8） ----
export const unitPrice = (s: Pick<Spend, "price" | "amount" | "count">) => s.price ?? Math.floor(s.amount / Math.max(1, s.count));
export function assetClass(price: number, keeps: boolean, liquid: boolean): string | null {
  if (price >= 100_000) return keeps ? (price >= 500_000 ? "固定資産" : "少額資産") : null;
  return liquid ? "換金性物品" : null;
}
const LIQUID = /PC|パソコン|タブレット|IPAD|スマートフォン|IPHONE|カメラ|モニター|ディスプレイ|レコーダー|ドローン/;
/** keeps は1年以上使うか、liquid は換金性の高い品かを尋ねる。mark は、手で印を付けられるだけ */
export function assetAsk(price: number, name: string, item: string): "keeps" | "liquid" | "mark" {
  if (price >= 100_000) return "keeps";
  return item === "物品費" && LIQUID.test(name.normalize("NFKC").toUpperCase()) ? "liquid" : "mark";
}
export function assetRows(c: Pick<Context, "now">, s: Pick<Spend, "id" | "name" | "price" | "amount" | "count" | "fund" | "delivered">, kind: string): Change[] {
  return Array.from({ length: s.count }, () => addRow("備品", ulid(c.now), { "名称／規格": s.name, 取得日: s.delivered, 区分: kind, 取得価額: unitPrice(s), 研究費ID: s.fund, 支出ID: s.id, 状態: "使用中" }));
}
export function assetNumber(input: string): { value: string; ok: boolean } {
  const value = input.normalize("NFKC").toUpperCase().replace(/[\s‐‑–—−ー-]/g, "");
  return { value, ok: /^[A-Z]\d{9}$/.test(value) };
}
export const ASSET_KINDS = ["固定資産", "少額資産", "換金性物品", "その他"] as const;
export const ASSET_STATES = ["使用中", "貸出中", "修理中", "廃棄済み"] as const;
/** 資産シールと同じ順の項目 */
export const SEAL = ["資産番号", "管理部局", "保有部署", "名称／規格", "プロジェクト", "購入財源", "取得日", "勘定科目", "耐用月数"] as const;

// ---- 注文のメール ----
export interface MailInput {
  vendor: string;
  contact: string;
  intro: string;
  sign: string;
  place: string;
  /** 全部の品で同じときだけ */
  method: Method | null;
  lines: { name: string; model: string; count: number; unit: string }[];
}
export function orderMail(m: MailInput): { subject: string; body: string } {
  const pay = m.method === "公費払い" || m.method === "法人カード" ? `お支払いは${m.method}でお願いいたします。` : "";
  const place = m.place.trim();
  const blocks = [
    `${m.vendor}　${m.contact ? `${m.contact}様` : "ご担当者様"}`,
    ["いつもお世話になっております。", m.intro].filter(Boolean).join("\n"),
    "次の品を注文いたします。\n納期をお知らせいただけますでしょうか。",
    m.lines.map((l, i) => `${i + 1}. ${l.name}${l.model ? `（${l.model}）` : ""}　${l.count}${l.unit}`).join("\n"),
    [pay, place && (place.includes("\n") ? `納品先は、次のとおりです。\n${place}` : `納品先は、${place.replace(/(です)?。$/, "")}です。`)].filter(Boolean).join("\n"),
    "どうぞよろしくお願いいたします。",
    m.sign,
  ];
  const more = m.lines.length - 1;
  return { subject: `注文のお願い（${m.lines[0]?.name ?? ""}${more > 0 ? ` ほか${more}点` : ""}）`, body: blocks.filter(Boolean).join("\n\n") };
}
export const MAIL = /^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/;
/** 長すぎて開けないときや、宛先の形がおかしいときは null */
export function mailto(address: string, subject: string, body: string): string | null {
  if (!MAIL.test(address)) return null;
  const url = `mailto:${encodeURIComponent(address).replace("%40", "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replaceAll("\n", "\r\n"))}`;
  return url.length > 1800 ? null : url;
}

// ---- お知らせ ----
export interface Notice {
  id: string;
  kind: "依頼" | "発注";
  who: string;
  item: string;
  count: number;
  at: string;
  request: Request;
}
export const NOTICE_DAYS = 14;
/** まだ確かめていない依頼（自分が出したものを除く）と、発注（自分のものも含む）。新しい順。
 *  オフラインの端末の記録はあとから届くので、確かめた日時でなく、確かめたお知らせの番号で見分ける */
export function noticesOf(c: Pick<Context, "stock" | "who" | "today">, seen: string, account = ""): Notice[] {
  const done = new Set(seen.split("\n"));
  const fresh = (at: string) => daysBetween(at.slice(0, 10), c.today) <= NOTICE_DAYS;
  return c.stock.requests
    .flatMap((r): Notice[] => {
      const base = { item: r.item, count: r.count, request: r };
      if (r.state === "発注済み" && r.orderedAt && fresh(r.orderedAt)) return [{ ...base, id: `発注:${r.id}`, kind: "発注", who: r.orderedBy, at: r.orderedAt }];
      return r.state === "依頼中" && r.by !== c.who && r.by !== account && fresh(r.at) ? [{ ...base, id: `依頼:${r.id}`, kind: "依頼", who: r.by, at: r.at }] : [];
    })
    .filter((n) => !done.has(n.id))
    .sort((a, b) => b.at.localeCompare(a.at));
}
/** 確かめたあとの控え。期間の過ぎたものは落とす */
export function seenAfter(c: Pick<Context, "stock" | "today">, seen: string, list: Notice[]): string {
  const recent = new Set(c.stock.requests.filter((r) => [r.at, r.orderedAt].some((at) => at && daysBetween(at.slice(0, 10), c.today) <= NOTICE_DAYS)).map((r) => r.id));
  return [...seen.split("\n").filter((id) => recent.has(id.split(":")[1] ?? "")), ...list.map((n) => n.id)].join("\n");
}

// ---- 名前 ----
/** 試薬と消耗品の台帳の「設定」に置く。アカウントごとの名前など */
export const NAME_KEY = "名前:";
export const SEEN_KEY = "確かめたお知らせ:";
/** 学生用の画面の鍵と、受け口のアドレス、依頼を知らせるメールアドレス（改行区切り） */
export const STUDENT_KEY = "学生用の鍵";
export const DOOR_KEY = "学生用の受け口";
export const MAIL_KEY = "知らせるメール";
export const splitLines = (v: string) => [...new Set(v.split("\n").map((n) => n.trim()).filter(Boolean))];

// ---- やること ----
export function stockTodos(stock: Stock): { name: string; detail: string; count: number } | null {
  const missing = stock.reagents.flatMap((r) => kucrsMissing(r, stock));
  if (!missing.length) return null;
  const n = (kind: string) => missing.filter((m) => m === kind).length;
  const detail = [n("入庫") && `入庫 ${n("入庫")}件`, n("使い切り") && `使い切り ${n("使い切り")}件`].filter(Boolean).join("・");
  return { name: "KUCRS に登録する", detail, count: missing.length };
}
export const assetDetail = (name: string, day: string | null) => `${name}${day ? `（${monthDay(day)} 納品）` : ""}`;
