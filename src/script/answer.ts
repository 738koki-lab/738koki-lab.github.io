/**
 * 学生用の受け口の中身（仕様 10.3）。Google Apps Script の中で動く。
 * 台帳の読み方、書き方、番号や依頼の決まりは、アプリと同じ関数を使う。研究費の台帳には触れない。
 */
import { liveRows, type Book } from "../core/book";
// Apps Script の実行環境で動くか分からない新しい関数（Map.groupBy、at など）は使わない
import { appendRow, updateRow, type Grid, type SheetInfo, type SheetRequest } from "../core/google/sheets";
import { writeCell, type CellData } from "../core/cells";
import { LEDGER_VERSION, SCHEMA, SETTINGS } from "../core/schema";
import { finishReagent, lastCount, moveStock, NAME_KEY, NOTICE_DAYS, onHand, openOrder, openReagent, openRequest, orderCount, placeName, placeOf, reagentState, readStock, requestRow, setLeft, splitLines, STUDENT_KEY, MAIL_KEY, unopenedOf, type Context, type Item, type Request, type Stock } from "../core/stock";
import { parseSheet, stillLow, type Cells, type Change, type Copy, type LiveSheet, type Row } from "../core/sync/model";
import { dateJst, daysBetween, isoJst } from "../core/time";
import type { Answer, Ask, Card } from "./talk";
import { SCRIPT_VERSION } from "./talk";

export interface Env {
  now(): number;
  read(titles: string[]): Record<string, Grid>;
  info(): Pick<SheetInfo, "title" | "sheetId">[];
  /** 全部が入るか、何も入らないか */
  update(requests: SheetRequest[]): void;
  mail(to: string[], subject: string, body: string): void;
  /** 知らせ終えたものの控え。はじめは null */
  told: { get(): string[] | null; set(ids: string[]): void };
  appUrl: string;
}
class Refusal extends Error {}
const refuse = (text: string): never => {
  throw new Refusal(text);
};
const NOBODY = "学生用の画面";
const NO_BOOK = { spends: [] } as unknown as Book;

interface Ledger {
  live: Record<string, LiveSheet>;
  copy: Copy;
  stock: Stock;
}
function open(env: Env): Ledger {
  const titles = SCHEMA.stock.map((s) => s.name);
  const grids = env.read(titles);
  const live = Object.fromEntries(titles.map((t) => [t, parseSheet("stock", t, grids[t] ?? [])]));
  if (Object.values(live).some((s) => !s.writable)) refuse("台帳の見出しがそろっていません。管理する人に知らせてください");
  const copy = Object.fromEntries(titles.map((t) => [t, live[t]!.copy]));
  if (Number(setting(copy, "台帳の版")) > LEDGER_VERSION.stock) refuse("受け口の版が古くなっています。管理する人に知らせてください");
  return { live, copy, stock: readStock(copy) };
}
const setting = (copy: Copy, key: string) => String(copy[SETTINGS]?.rows.find((r) => r.id === key)?.cells["値"] ?? "");

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** 学生の端末からの1回の呼び出しに答える */
export function answer(env: Env, body: string): Answer {
  try {
    if (body.length > 4000) refuse("送られた内容を読めませんでした");
    let ask: Ask;
    try {
      ask = JSON.parse(body) as Ask;
    } catch {
      return { ok: false, error: "送られた内容を読めませんでした" };
    }
    const ledger = open(env);
    const key = setting(ledger.copy, STUDENT_KEY);
    if (!key || ask.key !== key) return { ok: false, error: "この登録は使えなくなっています。研究室の「はじめの QR」を読み直してください", stale: true };
    if (!["ping", "look", "open", "finish", "take", "use", "request", "undo"].includes(ask.do)) refuse("受け口の版が古くなっています。管理する人に知らせてください");
    if (ask.do === "ping") return { ok: true, version: SCRIPT_VERSION, notifying: env.told.get() !== null };
    const number = clean(ask.number, 20);
    if (ask.do === "look") return { ok: true, card: cardOf(env, ledger, number) };
    const name = clean(ask.name, 30) || refuse("名前を入れてください");
    if (typeof ask.op !== "string" || !ULID.test(ask.op)) refuse("送られた内容を読めませんでした");
    const changes = ask.do === "undo" ? undoing(env, ledger, ask) : recording(env, ledger, ask, number, name);
    write(env, ledger, ask.op, changes);
    return { ok: true, card: cardOf(env, changes.length ? open(env) : ledger, number) };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message };
    throw e;
  }
}

function contextOf(env: Env, { stock }: Ledger, who: string): Context {
  const now = env.now();
  return { stock, book: NO_BOOK, today: dateJst(now), at: isoJst(now), now, who };
}
const find = ({ stock }: Ledger, number: string) => {
  const reagent = stock.reagents.find((r) => r.number === number);
  const item = reagent ? stock.items.get(reagent.item) : [...stock.items.values()].find((i) => i.shelf === number);
  return number && item ? { reagent, item } : refuse(`${number} は、台帳に見つかりません`);
};
/** この操作は、もう書いてあるか。返事だけが届かず、送り直されたとき */
const written = (ledger: Ledger, op: string) => Object.values(ledger.copy).some((s) => s.rows.some((r) => r.cells["操作"] === op));

function recording(env: Env, ledger: Ledger, ask: Extract<Ask, { do: "open" | "finish" | "take" | "use" | "request" }>, number: string, name: string): Change[] {
  if (written(ledger, ask.op)) return [];
  const { reagent, item } = find(ledger, number);
  const c = contextOf(env, ledger, name);
  if (ask.do === "open") {
    if (!reagent || reagentState(reagent) !== "未開封") return refuse("もう開封が記録されています");
    return openReagent(c, reagent);
  }
  if (ask.do === "finish") {
    if (!reagent || reagentState(reagent) !== "開封中") return refuse("使い切りは、開封中の試薬にだけ記録できます");
    return finishReagent(c, reagent);
  }
  if (ask.do === "use") {
    if (!reagent || reagent.finished || reagent.left === null) return refuse("この品は、使った数を記録できません");
    if (!Number.isInteger(ask.count) || ask.count < 1) return refuse("数を確かめてください");
    if (ask.count > reagent.left) return refuse(`残りは ${reagent.left}${item.innerUnit} です。数を確かめてください`);
    return setLeft(c, reagent, reagent.left - ask.count, "使った");
  }
  if (ask.do === "take") {
    if (reagent || item.kind !== "消耗品" || onHand(ledger.stock, item.id) <= 0) return refuse("在庫が残っていません");
    return moveStock(c, item, -1, "取り出した");
  }
  if (openRequest(ledger.stock, item.id)) return refuse("もう再発注が依頼されています");
  const count = Number.isInteger(ask.count) && ask.count >= 1 && ask.count <= 99 ? ask.count : refuse("数を確かめてください");
  const spent = reagent && reagentState(reagent) === "使い切り";
  return [requestRow(c, item.id, count, spent ? "使い切り" : "手で", { 管理番号: reagent?.number ?? "", メモ: clean(ask.note, 200) })];
}

/** 直前の操作を戻す。そのあとでだれかが直した行には触れない */
function undoing(env: Env, ledger: Ledger, ask: Extract<Ask, { do: "undo" }>): Change[] {
  if (written(ledger, ask.op)) return [];
  const at = isoJst(env.now());
  const mine = (sheet: string) => (typeof ask.target === "string" && ULID.test(ask.target) ? liveRows(ledger.copy, sheet).filter((r) => r.cells["操作"] === ask.target) : []);
  const edit = (sheet: string, r: Row, set: Cells): Change => ({ type: "edit", sheet, id: r.id, version: r.version, before: r.cells, set });
  const changes = [
    ...mine("試薬").map((r) => edit("試薬", r, { 使い切り日: null, 終わり方: null, 使い切った人: null, ...(ask.was === "未開封" ? { 開封日: null, 開封した人: null } : {}) })),
    ...mine("消耗品の出入り").map((r) => edit("消耗品の出入り", r, { 削除日時: at })),
    ...mine("再発注の依頼").flatMap((r) => (r.cells["状態"] === "依頼中" ? [edit("再発注の依頼", r, { 削除日時: at })] : [])),
  ];
  return changes.length ? changes : refuse("ほかの人が続けて記録したので、取り消せません");
}

/** アプリと同じ決まりで書く（仕様 5.1、6.3）。1回の呼び出しで、まとめて書く */
function write(env: Env, { live }: Ledger, op: string, changes: Change[]): void {
  if (!changes.length) return;
  const at = isoJst(env.now());
  const ids = new Map(env.info().map((s) => [s.title, s.sheetId]));
  const written: Change[] = [];
  const requests: SheetRequest[] = [];
  for (const c of changes) {
    if (c.type === "setting") continue;
    const sheet = live[c.sheet]!;
    const id = ids.get(c.sheet);
    if (id === undefined) return refuse("台帳のシートが見つかりません");
    const cells = (values: Cells) => new Map<number, CellData>(Object.entries(values).map(([k, v]) => [sheet.columns.get(k)!, writeCell(v)]));
    const common = { 更新日時: at, 更新者: NOBODY, 操作: op };
    if (c.type === "add") {
      if (c.unlessStocked && !stillLow(live, "stock", written, c.unlessStocked)) continue;
      written.push(c);
      const map = cells({ ...c.cells, ID: c.id, 版: 1, ...common });
      requests.push(appendRow(id, Array.from({ length: Math.max(...map.keys()) + 1 }, (_, i) => map.get(i) ?? {})));
    } else {
      written.push(c);
      requests.push(...updateRow(id, sheet.rowIndex.get(c.id)!, cells({ ...c.set, 版: c.version + 1, ...common })));
    }
  }
  env.update(requests);
}

/** 記録に残る名前。メールアドレスのままなら、学生には見せない */
const shown = (copy: Copy, by: string) => {
  const name = setting(copy, NAME_KEY + by) || by;
  return name.includes("@") || !name ? "管理する人" : name;
};
function cardOf(env: Env, ledger: Ledger, number: string): Card {
  const { reagent, item } = find(ledger, number);
  const { stock, copy } = ledger;
  const c = contextOf(env, ledger, "");
  const requested = openRequest(stock, item.id);
  const ordered = openOrder(c, item.id);
  return {
    number,
    kind: reagent ? "試薬" : "消耗品",
    name: item.name,
    sub: [item.maker, item.model, item.size].filter(Boolean).join("　"),
    unit: item.unit,
    hazards: item.hazards,
    sds: item.sds,
    state: reagent ? (reagent.scrapped ? "廃棄" : reagentState(reagent)) : null,
    place: reagent ? placeOf(stock, reagent) : placeName(stock, item.place),
    inner: reagent && reagent.left !== null ? { left: reagent.left, full: reagent.full!, unit: item.innerUnit } : null,
    left: reagent ? unopenedOf(stock, item.id) : onHand(stock, item.id),
    count: Math.min(99, Math.max(1, orderCount(item, lastCount(NO_BOOK, stock, item)))),
    requested: requested ? { by: shown(copy, requested.by), count: requested.count, day: requested.at.slice(0, 10) } : null,
    ordered: ordered ? { by: shown(copy, ordered.orderedBy), count: ordered.count, day: ordered.orderedOn! } : null,
  };
}

// ---- メール ----
/** 依頼と発注のうち、まだ知らせていないものを、登録されたアドレスへまとめて1通で送る。時間ごとに動かす */
export function notify(env: Env): number {
  const { stock, copy } = open(env);
  const today = dateJst(env.now());
  const list = stock.requests
    .flatMap((r) => (r.state === "依頼中" ? [{ id: `依頼:${r.id}`, at: r.at, r }] : r.state === "発注済み" && r.orderedAt ? [{ id: `発注:${r.id}`, at: r.orderedAt, r }] : []))
    .filter((n) => daysBetween(n.at.slice(0, 10), today) <= NOTICE_DAYS)
    .reverse();
  const told = env.told.get();
  const fresh = told ? list.filter((n) => told.indexOf(n.id) < 0) : []; // はじめて動かしたときは、前からあるものを知らせない
  const to = splitLines(setting(copy, MAIL_KEY));
  if (fresh.length && to.length) {
    const [asks, orders] = [fresh.filter((n) => n.id.startsWith("依頼:")), fresh.filter((n) => n.id.startsWith("発注:"))];
    const title = [asks.length && `再発注の依頼 ${asks.length}件`, orders.length && `発注 ${orders.length}件`].filter(Boolean).join("、");
    const block = (head: string, rows: typeof fresh, line: (r: Request, item: Item | undefined) => string) => (rows.length ? [`■ ${head}`, ...rows.map((n) => line(n.r, stock.items.get(n.r.item))), ""] : []);
    const what = (r: Request, i: Item | undefined) => `・${i?.name ?? "（品目が見つかりません）"}${i?.model ? `（${i.model}）` : ""}　${r.count}${i?.unit ?? ""}`;
    const when = (at: string) => `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))} ${at.slice(11, 16)}`;
    env.mail(
      to,
      `【ラボ台帳】${title}`,
      [
        ...block("再発注の依頼", asks, (r, i) => [what(r, i), `　${shown(copy, r.by)}、${when(r.at)}${r.number ? `、${r.number}` : ""}`, ...(i?.vendor ? [`　いつもの業者：${i.vendor}`] : []), ...(r.note ? [`　メモ：${r.note}`] : [])].join("\n")),
        ...block("発注しました", orders, (r, i) => [what(r, i), `　${shown(copy, r.orderedBy)}、${when(r.orderedAt)}`].join("\n")),
        "注文と確認は、アプリの「再発注」から。",
        env.appUrl,
      ].join("\n"),
    );
  }
  // 送れなければ、ここまで来ない。次の回にもう一度送る
  if (!told || fresh.length || told.length !== list.length) env.told.set(list.map((n) => n.id));
  return to.length ? fresh.length : 0;
}
