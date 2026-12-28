/** 台帳の写しと、送信待ちの操作（仕様6章）。通信や保存には触れない、値だけの関数。 */
import { BAD, readCell, type Value } from "../cells";
import type { Grid } from "../google/sheets";
import { SETTINGS, sheetOf, type LedgerKind } from "../schema";
import type { NumberKind } from "../numbers";

export type Cells = Record<string, Value>;
export interface Row {
  /** 設定のシートでは「キー」 */
  id: string;
  version: number;
  cells: Cells;
  /** 読めない値がある。計算には使わない */
  bad?: true;
}
export interface Problem {
  sheet: string;
  /** スプレッドシートの行番号。見出しの問題なら null */
  row: number | null;
  column: string;
  kind: "value" | "id" | "duplicate" | "header-missing" | "header-duplicate";
}
export interface SheetCopy {
  rows: Row[];
  problems: Problem[];
}
export type Copy = Record<string, SheetCopy>;

export type Change =
  | { type: "add"; sheet: string; id: string; cells: Cells; number?: { kind: NumberKind; year: number };
      /** この品目の在庫が下限を下回り、依頼中のものもないときだけ足す（7.9）。送る直前にも確かめる */
      unlessStocked?: string }
  | { type: "edit"; sheet: string; id: string; version: number; before: Cells; set: Cells }
  | { type: "setting"; key: string; value: string };
export interface Part {
  ledger: LedgerKind;
  changes: Change[];
  done?: true;
}
export interface Conflict {
  ledger: LedgerKind;
  sheet: string;
  id: string;
  /** 相手がごみ箱に入れていた */
  trashed: boolean;
  columns: { name: string; mine: Value; theirs: Value }[];
  by: string;
  at: string;
  version: number;
  theirs: Cells;
}
export interface Operation {
  id: string;
  createdAt: number;
  /** 画面に出す名前。例「注文のメールの名乗りを変える」 */
  label: string;
  parts: Part[];
  conflict?: Conflict;
  refused?: string;
}

/** 1つのシートの、読んだままの中身と、列の位置 */
export interface LiveSheet {
  copy: SheetCopy;
  columns: Map<string, number>;
  /** ID からシートの行の位置（0 から） */
  rowIndex: Map<string, number>;
  /** 必要な見出しがそろっているか */
  writable: boolean;
}

export function parseSheet(kind: LedgerKind, name: string, grid: Grid): LiveSheet {
  const sheet = sheetOf(kind, name);
  const problems: Problem[] = [];
  const header = (grid[0] ?? []).map((v) => String(v).trim());
  const columns = new Map<string, number>();
  for (const c of sheet.columns) {
    const at = header.indexOf(c.name);
    if (at < 0) problems.push({ sheet: name, row: null, column: c.name, kind: "header-missing" });
    else if (header.lastIndexOf(c.name) !== at) problems.push({ sheet: name, row: null, column: c.name, kind: "header-duplicate" });
    else columns.set(c.name, at);
  }
  const live: LiveSheet = { copy: { rows: [], problems }, columns, rowIndex: new Map(), writable: !problems.length };
  if (!live.writable) return live;
  const key = name === SETTINGS ? "キー" : "ID";
  for (let r = 1; r < grid.length; r++) {
    const raw = grid[r]!;
    if (sheet.columns.every((c) => (raw[columns.get(c.name)!] ?? "") === "")) continue;
    const cells: Cells = {};
    let bad = false;
    for (const c of sheet.columns) {
      const value = readCell(raw[columns.get(c.name)!], c);
      if (value === BAD) {
        bad = true;
        cells[c.name] = null;
        problems.push({ sheet: name, row: r + 1, column: c.name, kind: c.name === key ? "id" : "value" });
      } else cells[c.name] = value;
    }
    const id = String(cells[key] ?? "");
    if (!id) continue;
    if (live.rowIndex.has(id)) {
      problems.push({ sheet: name, row: r + 1, column: key, kind: "duplicate" });
      continue; // いちばん上だけを使う
    }
    live.rowIndex.set(id, r);
    live.copy.rows.push({ id, version: Number(cells["版"] ?? 0), cells, ...(bad ? { bad: true as const } : {}) });
  }
  return live;
}

export type Verdict =
  | { kind: "done" }
  | { kind: "write"; set: Cells; version: number }
  | { kind: "conflict"; conflict: Conflict }
  | { kind: "gone" };

/** 変更の行を、読み直した台帳と比べる（6.3 の2、6.4）。 */
export function judgeEdit(ledger: LedgerKind, change: Extract<Change, { type: "edit" }>, opId: string, live: LiveSheet): Verdict {
  const now = live.copy.rows.find((r) => r.id === change.id);
  if (!now) return { kind: "gone" };
  if (now.cells["操作"] === opId) return { kind: "done" };
  if (now.version === change.version) return { kind: "write", set: change.set, version: now.version + 1 };
  const deleted = (c: Cells) => (c["削除日時"] ?? null) !== null;
  const trashed = deleted(now.cells) && !("削除日時" in change.set) && !deleted(change.before);
  const clash = Object.keys(change.set).filter((c) => {
    const theirs = now.cells[c] ?? null;
    return theirs !== (change.before[c] ?? null) && theirs !== (change.set[c] ?? null);
  });
  if (!trashed && !clash.length) return { kind: "write", set: change.set, version: now.version + 1 };
  return {
    kind: "conflict",
    conflict: {
      ledger,
      sheet: change.sheet,
      id: change.id,
      trashed,
      columns: clash.map((name) => ({ name, mine: change.set[name] ?? null, theirs: now.cells[name] ?? null })),
      by: String(now.cells["更新者"] ?? ""),
      at: String(now.cells["更新日時"] ?? ""),
      version: now.version,
      theirs: now.cells,
    },
  };
}

/**
 * 食い違いを、選んだとおりに直した操作にする。choice は列ごとの選び方で、戻して書くときは削除日時も空にする。
 * 何も残らなければ、その変更だけを外す。
 */
export function resolveConflict(op: Operation, choice: Record<string, "mine" | "theirs">, revive: boolean): Operation {
  const { conflict: c, ...rest } = op;
  if (!c) return op;
  const parts = op.parts.map((p) => ({
    ...p,
    changes: p.changes.flatMap((change): Change[] => {
      if (p.ledger !== c.ledger || change.type !== "edit" || change.sheet !== c.sheet || change.id !== c.id) return [change];
      if (c.trashed && !revive) return [];
      const set = Object.fromEntries(Object.entries(change.set).filter(([name]) => choice[name] !== "theirs"));
      if (c.trashed) set["削除日時"] = null;
      if (!Object.keys(set).length) return [];
      return [{ ...change, set, version: c.version, before: c.theirs }];
    }),
  }));
  return { ...rest, parts: parts.filter((p) => p.changes.length) };
}

export const touchedRows = (op: Operation): string[] =>
  op.parts.flatMap((p) => p.changes.map((c) => (c.type === "setting" ? `${p.ledger}/${SETTINGS}/${c.key}` : `${p.ledger}/${c.sheet}/${c.id}`)));

/**
 * 在庫が下限より少なく、まだ依頼していないか。数えるものは、品目の管理のしかたで変わる（7.9）。
 * 数だけなら出入りの合計、1本ずつなら使い切っていない本数、中身の数があれば、その残りの合計。
 */
export function lowStock(rows: (sheet: string) => Row[], item: string): boolean {
  const live = (sheet: string) => rows(sheet).filter((r) => !r.bad && !r.cells["削除日時"]);
  const own = live("品目").find((r) => r.id === item)?.cells;
  const low = own?.["下限"];
  if (typeof low !== "number" || live("再発注の依頼").some((r) => r.cells["品目ID"] === item && r.cells["状態"] === "依頼中")) return false;
  const moves = live("消耗品の出入り").filter((r) => r.cells["品目ID"] === item);
  const sum = (rows: Row[]) => rows.reduce((a, r) => a + Number(r.cells["増減"] ?? 0), 0);
  if (own!["種類"] !== "試薬") return sum(moves) < low;
  const inner = own!["中身の数"] ?? null;
  const pieces = live("試薬").filter((r) => r.cells["品目ID"] === item && !r.cells["使い切り日"]);
  if (inner === null) return pieces.length < low;
  return pieces.reduce((a, r) => a + Math.max(0, Number(r.cells["中身の数"] ?? inner) + sum(moves.filter((m) => m.cells["試薬ID"] === r.id))), 0) < low;
}
/** 書いている途中の変更を重ねた台帳で、依頼が要るかを確かめる */
export function stillLow(live: Record<string, LiveSheet>, ledger: LedgerKind, written: Change[], item: string): boolean {
  const copy = Object.fromEntries(Object.entries(live).map(([name, s]) => [name, s.copy]));
  const now = overlay(copy, ledger, [{ id: "", createdAt: 0, label: "", parts: [{ ledger, changes: written }] }]);
  return lowStock((s) => now[s]?.rows ?? [], item);
}

/** 写しに、送信待ちの操作を重ねる。画面はいつもこれを描く。 */
export function overlay(copy: Copy, ledger: LedgerKind, ops: Operation[]): Copy {
  const changes = ops.flatMap((op) => op.parts.filter((p) => p.ledger === ledger && !p.done).flatMap((p) => p.changes));
  if (!changes.length) return copy;
  const next: Copy = Object.fromEntries(Object.entries(copy).map(([k, v]) => [k, { ...v, rows: [...v.rows] }]));
  for (const c of changes) {
    if (c.type === "add" && c.unlessStocked && !lowStock((s) => next[s]?.rows ?? [], c.unlessStocked)) continue;
    const sheet = (next[c.type === "setting" ? SETTINGS : c.sheet] ??= { rows: [], problems: [] });
    const id = c.type === "setting" ? c.key : c.id;
    const at = sheet.rows.findIndex((r) => r.id === id);
    const old = sheet.rows[at];
    const set: Cells = c.type === "setting" ? { キー: c.key, 値: c.value || null } : c.type === "add" ? { ...c.cells, ID: c.id } : c.set;
    if (old) {
      if (c.type !== "add") sheet.rows[at] = { ...old, cells: { ...old.cells, ...set } };
    } else if (c.type !== "edit") sheet.rows.push({ id, version: 0, cells: set });
  }
  return next;
}
