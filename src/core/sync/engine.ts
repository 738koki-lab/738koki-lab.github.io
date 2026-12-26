/**
 * 台帳の用意、読み込み、書き込み（仕様 4.3、6章）。
 *
 * - 本人の操作は、送信待ちに保存してから画面に出し、古い順に送る
 * - 書く直前に台帳を読み直し、済んだ変更は飛ばす。応答が届かずに終わっても、やり直せば二重にならない
 * - 通信は、同じ端末のすべての画面を通じて、一度に1つだけにする
 */
import { writeCell, type CellData } from "../cells";
import { ApiError, type ApiErrorCode, type Request } from "../google/http";
import { Drive, type FoundFile } from "../google/drive";
import { appendRow, setupRequests, Sheets, updateRow, upgradeRequests, type SheetInfo, type SheetRequest } from "../google/sheets";
import { nextNumber } from "../numbers";
import { config } from "../../config";
import { CAMPAIGNS, LEDGER_KINDS, LEDGER_VERSION, NUMBER_COLUMNS, SCHEMA, SETTINGS, type LedgerKind } from "../schema";
import { StorageError, type Link, type StoredCopy, type store as Store } from "../store";
import { isoJst } from "../time";
import { ulid } from "../ulid";
import { judgeEdit, lowStock, overlay, parseSheet, resolveConflict, touchedRows, type Change, type Copy, type LiveSheet, type Operation, type Part, type Problem, type Row } from "./model";

export type Phase =
  | "loading"
  /** まだつないでいない */
  | "unlinked"
  /** 同じ目印の台帳が2つ以上あり、どれを使うか選んでもらう */
  | "choose"
  /** つないでいた台帳が見つからない */
  | "missing"
  /** 前と違うアカウントでつないだ */
  | "account"
  /** 共有された試薬の台帳を使い始めるところ */
  | "join"
  | "ready";
export interface Snapshot {
  phase: Phase;
  link: Link | null;
  copies: Record<LedgerKind, Copy>;
  syncedAt: number | null;
  ops: Operation[];
  busy: boolean;
  /** 最後の通信の失敗。成功したら消える */
  error: ApiErrorCode | "storage" | null;
  problems: Problem[];
  /** 台帳のほうが新しい。読むだけにする */
  readOnly: boolean;
  candidates: Partial<Record<LedgerKind, FoundFile[]>>;
  /** つなごうとしているアカウント */
  account: string;
  /** 共有された台帳。open なら、もうこのアプリから開ける */
  invite: { file: string; open: boolean } | null;
}
export interface EngineEnv {
  request: Request;
  store: typeof Store;
  hasToken(): boolean;
  online(): boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
  exclusive<T>(work: () => Promise<T>): Promise<T>;
  /** 台帳に触れる前に、マスターパスワードを確かめる */
  master?(account: string): Promise<void>;
  /** 共有のリンクから開いたときの、台帳の ID */
  joining?(): string | null;
  joined?(): void;
  /** ほかの画面に、保存した内容が変わったことを知らせる */
  announce(): void;
}

const RETRY_MS = [1000, 2000, 4000, 8000, 16_000];
const READ = (kind: LedgerKind) => SCHEMA[kind].map((s) => s.name).filter((n) => n !== CAMPAIGNS);
type Live = Record<string, LiveSheet>;
class Refused extends Error {}

export class Engine {
  private snap: Snapshot = {
    phase: "loading",
    link: null,
    copies: { funds: {}, stock: {} },
    syncedAt: null,
    ops: [],
    busy: false,
    error: null,
    problems: [],
    readOnly: false,
    candidates: {},
    account: "",
    invite: null,
  };
  private base: Record<LedgerKind, StoredCopy> = { funds: { copy: {}, syncedAt: 0 }, stock: { copy: {}, syncedAt: 0 } };
  private infos: Partial<Record<LedgerKind, SheetInfo[]>> = {};
  private working = 0;
  private readonly listeners = new Set<() => void>();
  private readonly drive: Drive;
  private readonly sheets: Sheets;

  constructor(private readonly env: EngineEnv) {
    this.drive = new Drive(env.request);
    this.sheets = new Sheets(env.request);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): Snapshot => this.snap;
  private set(patch: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  /** 写しと送信待ちから、画面に出す内容を作り直す。 */
  private render(patch: Partial<Snapshot> = {}): void {
    const ops = patch.ops ?? this.snap.ops;
    const copies = { funds: overlay(this.base.funds.copy, "funds", ops), stock: overlay(this.base.stock.copy, "stock", ops) };
    const times = LEDGER_KINDS.map((k) => this.base[k].syncedAt);
    this.set({
      ...patch,
      copies,
      syncedAt: times.every(Boolean) ? Math.min(...times) : null,
      problems: LEDGER_KINDS.flatMap((k) => Object.values(this.base[k].copy).flatMap((s) => s.problems)),
      readOnly: LEDGER_KINDS.some((k) => Number(settingOf(this.base[k].copy, "台帳の版") ?? 0) > LEDGER_VERSION[k]),
    });
  }

  /** 端末に残っている内容を読む。起動したときと、ほかの画面が書いたときに呼ぶ。 */
  async load(): Promise<void> {
    const { store } = this.env;
    try {
      const [link, funds, stock, ops] = await Promise.all([store.get("link"), store.get("copy/funds"), store.get("copy/stock"), store.ops()]);
      this.base = { funds: funds ?? { copy: {}, syncedAt: 0 }, stock: stock ?? { copy: {}, syncedAt: 0 } };
      const { phase } = this.snap;
      const next = link ? "ready" : "unlinked";
      this.render({ link: link ?? null, ops, phase: phase === "loading" || phase === "ready" || phase === "unlinked" ? next : phase });
    } catch {
      this.set({ phase: "unlinked", error: "storage" });
    }
  }

  setting(kind: LedgerKind, key: string): string {
    return settingOf(this.snap.copies[kind], key) ?? "";
  }

  // ---- 本人の操作 ----

  /** 操作を送信待ちに入れる。画面は通信を待たずに進む。 */
  async enqueue(label: string, parts: Part[]): Promise<string> {
    const now = this.env.now();
    // 2つの台帳にまたがるときは、試薬と消耗品を先に書く
    const sorted = [...parts].sort((a, b) => LEDGER_KINDS.indexOf(a.ledger) - LEDGER_KINDS.indexOf(b.ledger));
    const op: Operation = { id: ulid(now), createdAt: now, label, parts: sorted };
    await this.env.store.putOps(op);
    this.render({ ops: [...this.snap.ops, op] });
    this.env.announce();
    void this.sync([]);
    return op.id;
  }
  saveSetting(ledger: LedgerKind, key: string, value: string, label: string): Promise<string> {
    return this.enqueue(label, [{ ledger, changes: [{ type: "setting", key, value }] }]);
  }
  async resolve(opId: string, choice: Record<string, "mine" | "theirs">, revive: boolean): Promise<void> {
    await this.replaceOp(opId, (op) => resolveConflict(op, choice, revive));
  }
  /** 送れなかった操作を、もう一度送る。 */
  async retry(opId: string): Promise<void> {
    await this.replaceOp(opId, ({ refused: _, ...op }) => op);
  }
  /** 送れなかった操作をやめる。まだ台帳に書いていない分だけが消える。 */
  async discard(opId: string): Promise<boolean> {
    return this.replaceOp(opId, (op) => ({ ...op, parts: [] }));
  }
  /** 送り終わるか、止まるまで待つ。送り終わったら true */
  sent(opId: string): Promise<boolean> {
    return new Promise((done) => {
      const check = () => {
        const op = this.snap.ops.find((o) => o.id === opId);
        if (op && this.snap.busy && !op.conflict && !op.refused) return;
        stop();
        done(!op);
      };
      const stop = this.subscribe(check);
      queueMicrotask(check);
    });
  }
  /** まだ送り終わっていなければ直して true。もう無ければ false */
  private async replaceOp(id: string, change: (op: Operation) => Operation): Promise<boolean> {
    const found = await this.env.exclusive(async () => {
      const op = (await this.env.store.ops()).find((o) => o.id === id);
      if (!op) return false;
      const next = change(op);
      if (next.parts.length) await this.env.store.putOps(next);
      else await this.env.store.deleteOp(id);
      this.render({ ops: await this.env.store.ops() });
      this.env.announce();
      return true;
    });
    void this.sync([]);
    return found;
  }

  // ---- 台帳の用意 ----

  /** つないだ直後に呼ぶ。台帳を探し、なければ作り、読み込む。 */
  async connect(): Promise<void> {
    await this.work(async () => {
      const account = await this.withRetry(() => this.drive.account());
      const link = (await this.env.store.get("link")) ?? null;
      this.set({ account });
      if (link && link.account !== account) return this.set({ phase: "account" });
      await this.withRetry(async () => this.env.master?.(account));
      const invited = this.env.joining?.() ?? null;
      if (invited && invited !== link?.files.stock) return this.set({ phase: "join", invite: { file: invited, open: await this.canOpen(invited) } });
      if (invited) this.env.joined?.();
      if (!link) return this.locate(account);
      for (const kind of LEDGER_KINDS) {
        if (await this.withRetry(() => this.drive.isTrashed(link.files[kind]))) throw new ApiError("missing");
      }
      await this.prepare(link);
    });
  }
  private async canOpen(id: string): Promise<boolean> {
    try {
      return !(await this.withRetry(() => this.drive.isTrashed(id)));
    } catch (e) {
      if (e instanceof ApiError && e.code === "missing") return false;
      throw e;
    }
  }
  /** 共有された試薬の台帳を使い始める。研究費と備品の台帳は、自分のものを使うか、作る。 */
  join(): Promise<void> {
    return this.work(async () => {
      const stock = this.snap.invite!.file;
      const link = (await this.env.store.get("link")) ?? null;
      if (link) await this.prepare({ ...link, files: { ...link.files, stock } });
      else {
        const funds = await this.withRetry(() => this.drive.find("funds"));
        if (funds.length > 1) this.set({ phase: "choose", candidates: { funds, stock: [{ id: stock, name: "", modifiedTime: "" }] } });
        else await this.use({ funds: funds[0]?.id, stock }, this.snap.account);
      }
      this.env.joined?.();
      const now = this.snap.link;
      if (now) await this.withRetry(() => this.drive.rememberStock(now.files.funds, stock));
      this.set({ invite: null });
    });
  }
  /** 共有された台帳を使わずに、いまの台帳で続ける。 */
  async decline(): Promise<void> {
    this.env.joined?.();
    this.set({ invite: null, phase: this.snap.link ? "ready" : "unlinked" });
    await this.connect();
  }
  /** 目印の付いた台帳を探す。1つずつなら使い、なければ作る。 */
  private async locate(account: string): Promise<void> {
    const found: Record<LedgerKind, FoundFile[]> = {
      funds: await this.withRetry(() => this.drive.find("funds")),
      stock: await this.withRetry(() => this.drive.find("stock")),
    };
    // 前に共有された台帳を使い始めていれば、それを使う
    const shared = found.funds.length === 1 ? found.funds[0]!.appProperties?.stock : undefined;
    if (shared && (await this.canOpen(shared))) return this.use({ funds: found.funds[0]!.id, stock: shared }, account);
    if (LEDGER_KINDS.some((k) => found[k].length > 1)) return this.set({ phase: "choose", candidates: found });
    await this.use({ funds: found.funds[0]?.id, stock: found.stock[0]?.id }, account);
  }
  private async use(ids: Partial<Record<LedgerKind, string | undefined>>, account: string): Promise<void> {
    const files = { ...ids };
    if (LEDGER_KINDS.some((k) => !files[k])) {
      const folder =
        (await this.withRetry(() => this.drive.find("folder")))[0]?.id ?? (await this.drive.create("folder", config.folderName));
      for (const kind of LEDGER_KINDS) files[kind] ??= await this.drive.create(kind, config.ledgers[kind], folder);
    }
    const link: Link = { account, files: files as Record<LedgerKind, string> };
    await this.prepare(link);
  }
  private async prepare(link: Link): Promise<void> {
    this.infos = {};
    for (const kind of LEDGER_KINDS) await this.ensureSheets(kind, link);
    await this.env.store.put("link", link);
    this.set({ link, phase: "ready", candidates: {} });
    for (const kind of LEDGER_KINDS) await this.pull(kind);
    await this.drain();
  }
  private async ensureSheets(kind: LedgerKind, link: Link): Promise<SheetInfo[]> {
    const id = link.files[kind];
    let info = await this.withRetry(() => this.sheets.info(id));
    const requests = setupRequests(kind, info, this.env.now(), link.account);
    if (requests.length) {
      // 応答だけが失われたときに作り直さないよう、やり直すたびに今あるシートを確かめる
      await this.withRetry(async () => {
        const again = setupRequests(kind, await this.sheets.info(id), this.env.now(), link.account);
        if (again.length) await this.sheets.update(id, again);
      });
      info = await this.withRetry(() => this.sheets.info(id));
    }
    this.infos[kind] = info;
    return info;
  }
  /** 2つ以上見つかった台帳から、本人が選んだものを使う。 */
  choose(files: Partial<Record<LedgerKind, string>>): Promise<void> {
    return this.work(() => this.use(files, this.snap.account));
  }
  /** 見つからない台帳を、もう一度探す。 */
  async searchAgain(): Promise<void> {
    await this.connect();
    if (this.snap.phase === "missing") await this.work(() => this.locate(this.snap.account));
  }
  /** 見つからない台帳の代わりを、新しく作る。残っているほうはそのまま使う。送信待ちは残す。 */
  recreate(): Promise<void> {
    return this.work(async () => {
      const { link, account } = this.snap;
      const alive: Partial<Record<LedgerKind, string>> = {};
      for (const kind of LEDGER_KINDS) {
        try {
          if (link && !(await this.withRetry(() => this.drive.isTrashed(link.files[kind])))) alive[kind] = link.files[kind];
        } catch (e) {
          if (!(e instanceof ApiError && e.code === "missing")) throw e;
        }
      }
      await this.use(alive, account);
    });
  }
  /** この端末の写しと送信待ちとつながりを消す。台帳には触れない。 */
  async forget(): Promise<void> {
    await this.env.exclusive(() => this.env.store.clear());
    this.base = { funds: { copy: {}, syncedAt: 0 }, stock: { copy: {}, syncedAt: 0 } };
    this.infos = {};
    this.render({ link: null, ops: [], phase: "unlinked", error: null, account: "" });
    this.env.announce();
  }

  // ---- 同期 ----

  /** kinds の台帳を読み、送信待ちを送る。 */
  async sync(kinds: readonly LedgerKind[] = LEDGER_KINDS): Promise<void> {
    if (this.snap.phase !== "ready" || !this.env.hasToken() || !this.env.online()) return;
    await this.work(async () => {
      for (const kind of kinds) await this.pull(kind);
      await this.drain();
    });
  }

  private async work(job: () => Promise<void>): Promise<void> {
    this.working++;
    this.set({ busy: true });
    try {
      await this.env.exclusive(job);
      this.set({ error: null });
    } catch (e) {
      if (e instanceof ApiError) this.set({ error: e.code, ...(e.code === "missing" ? { phase: "missing" as const } : {}) });
      else if (e instanceof StorageError) this.set({ error: "storage" });
      else throw e;
    } finally {
      this.working--;
      this.set({ busy: this.working > 0 });
    }
  }
  /** 待てば直る失敗を、間を空けて5回までやり直す。 */
  private async withRetry<T>(job: () => Promise<T>): Promise<T> {
    for (let n = 0; ; n++) {
      try {
        return await job();
      } catch (e) {
        const wait = RETRY_MS[n];
        if (!(e instanceof ApiError && e.code === "retry") || wait === undefined || !this.env.online()) throw e;
        await this.env.sleep(wait * (1 + Math.random() * 0.2));
      }
    }
  }

  private async read(kind: LedgerKind): Promise<Live> {
    const link = this.snap.link!;
    const info = this.infos[kind] ?? (await this.ensureSheets(kind, link));
    const titles = READ(kind).filter((n) => info.some((i) => i.title === n));
    let grids;
    try {
      grids = await this.sheets.read(link.files[kind], titles);
    } catch (e) {
      // シートの名前が変えられたか消されたときは 400 になる。次は一覧から確かめ直す
      delete this.infos[kind];
      throw e instanceof ApiError && e.code === "refused" ? new ApiError("retry") : e;
    }
    const upgrade = upgradeRequests(kind, info, grids, this.env.now(), link.account);
    if (upgrade.length) {
      await this.sheets.update(link.files[kind], upgrade);
      grids = await this.sheets.read(link.files[kind], titles);
    }
    return Object.fromEntries(titles.map((n) => [n, parseSheet(kind, n, grids[n]!)]));
  }
  private async pull(kind: LedgerKind): Promise<void> {
    const live = await this.withRetry(() => this.read(kind));
    await this.keep(kind, live, null, []);
  }
  /** 読んだ内容を写しにし、終わった操作を送信待ちから外す。 */
  private async keep(kind: LedgerKind, live: Live, finished: string | null, changed: Operation[]): Promise<void> {
    const stored = { copy: Object.fromEntries(Object.entries(live).map(([n, s]) => [n, s.copy])), syncedAt: this.env.now() };
    await this.env.store.settle(kind, stored, finished, changed);
    this.base[kind] = stored;
    this.render({ ops: await this.env.store.ops() });
    this.env.announce();
  }

  private async drain(): Promise<void> {
    if (this.snap.readOnly) return;
    for (;;) {
      const ops = await this.env.store.ops();
      const blocked = new Set<string>();
      const next = ops.find((op) => {
        const rows = touchedRows(op);
        const stop = op.conflict || op.refused || rows.some((r) => blocked.has(r));
        if (stop) rows.forEach((r) => blocked.add(r));
        return !stop;
      });
      if (!next) return this.render({ ops });
      await this.send(next);
    }
  }

  /** 1つの操作を送る。終わった台帳には印を付け、残りだけをやり直せるようにする。 */
  private async send(op: Operation): Promise<void> {
    let current = op;
    for (const [index, part] of op.parts.entries()) {
      if (part.done) continue;
      const parts = current.parts.map((p, i) => (i === index ? { ...p, done: true as const } : p));
      const after = { ...current, parts };
      try {
        const outcome = await this.withRetry(() => this.sendPart(op, part));
        if (outcome) {
          await this.env.store.putOps({ ...current, conflict: outcome });
          return this.render({ ops: await this.env.store.ops() });
        }
      } catch (e) {
        const reason = e instanceof Refused ? e.message : e instanceof ApiError && e.code === "refused" ? e.detail : null;
        if (reason === null) throw e;
        await this.env.store.putOps({ ...current, refused: reason || "Google に断られました" });
        return this.render({ ops: await this.env.store.ops() });
      }
      current = after;
      const last = parts.every((p) => p.done);
      if (last) await this.env.store.deleteOp(op.id);
      else await this.env.store.putOps(after);
      this.render({ ops: await this.env.store.ops() });
      this.env.announce();
    }
  }

  /** 読み直して比べ、1回の呼び出しで書く。食い違いがあれば書かずに返す。 */
  private async sendPart(op: Operation, part: Part) {
    const kind = part.ledger;
    const live = await this.read(kind);
    const info = this.infos[kind]!;
    const at = isoJst(this.env.now());
    const by = this.snap.link!.account;
    const requests: SheetRequest[] = [];
    const versions = new Map<string, { version: number; set: Record<string, unknown> }>();
    const numbered: { sheet: string; column: string; id: string; number: string }[] = [];
    const taken = new Set<string>();
    const added: { sheet: string; row: Row }[] = [];

    for (const change of part.changes) {
      const name = change.type === "setting" ? SETTINGS : change.sheet;
      const sheet = live[name];
      const sheetId = info.find((i) => i.title === name)?.sheetId;
      if (!sheet?.writable || sheetId === undefined) throw new Refused(`「${name}」のシートの見出しがそろっていません`);
      const cells = (values: Record<string, string | number | null>) => new Map<number, CellData>(Object.entries(values).map(([c, v]) => [columnOf(sheet, c), writeCell(v)]));
      const row = (values: Record<string, string | number | null>) => {
        const map = cells(values);
        return Array.from({ length: Math.max(...map.keys()) + 1 }, (_, i) => map.get(i) ?? {});
      };

      if (change.type === "setting") {
        const values = { キー: change.key, 値: change.value, 更新日時: at, 更新者: by };
        const index = sheet.rowIndex.get(change.key);
        requests.push(...(index === undefined ? [appendRow(sheetId, row(values))] : updateRow(sheetId, index, cells(values))));
      } else if (change.type === "add") {
        const now = sheet.copy.rows.find((r) => r.id === change.id);
        if (now) {
          versions.set(`${name}/${change.id}`, { version: now.version, set: change.cells });
          continue;
        }
        // ほかの端末が先に依頼していたり、在庫が足されていたりすれば、依頼を作らない
        if (change.unlessStocked && !lowStock((s) => [...(live[s]?.copy.rows ?? []), ...added.filter((a) => a.sheet === s).map((a) => a.row)], change.unlessStocked)) continue;
        const own: Record<string, string | number | null> = { ...change.cells };
        if (change.number) {
          const { column } = NUMBER_COLUMNS[change.number.kind];
          const have = sheet.copy.rows.map((r) => String(r.cells[column] ?? ""));
          const number = nextNumber(change.number.kind, change.number.year, [...have, ...taken]);
          taken.add(number);
          own[column] = number;
          numbered.push({ sheet: name, column, id: change.id, number });
        }
        added.push({ sheet: name, row: { id: change.id, version: 1, cells: own } });
        requests.push(appendRow(sheetId, row({ ...own, ID: change.id, 版: 1, 更新日時: at, 更新者: by, 操作: op.id })));
        versions.set(`${name}/${change.id}`, { version: 1, set: own });
      } else {
        const verdict = judgeEdit(kind, change, op.id, sheet);
        if (verdict.kind === "conflict") return verdict.conflict;
        if (verdict.kind === "gone") throw new Refused("直そうとした行が、台帳にありません");
        if (verdict.kind === "done") {
          versions.set(`${name}/${change.id}`, { version: sheet.copy.rows.find((r) => r.id === change.id)!.version, set: change.set });
          continue;
        }
        const values = { ...verdict.set, 版: verdict.version, 更新日時: at, 更新者: by, 操作: op.id };
        requests.push(...updateRow(sheetId, sheet.rowIndex.get(change.id)!, cells(values)));
        versions.set(`${name}/${change.id}`, { version: verdict.version, set: verdict.set });
      }
    }
    if (requests.length) await this.sheets.update(this.snap.link!.files[kind], requests);

    // 同じ行への操作が続いているときは、書いたあとの版を、次の操作の元にする
    const waiting = (await this.env.store.ops()).filter((o) => o.id !== op.id);
    const rebased = waiting.flatMap((o) => {
      let hit = false;
      const parts = o.parts.map((p) => ({
        ...p,
        changes: p.changes.map((c): Change => {
          const wrote = p.ledger === kind && !p.done && c.type === "edit" ? versions.get(`${c.sheet}/${c.id}`) : undefined;
          if (!wrote || c.type !== "edit") return c;
          hit = true;
          return { ...c, version: wrote.version, before: { ...c.before, ...(wrote.set as typeof c.before) } };
        }),
      }));
      return hit && !o.conflict ? [{ ...o, parts }] : [];
    });
    if (rebased.length) await this.env.store.putOps(...rebased);

    const after = requests.length ? await this.withRetry(() => this.read(kind)) : live;
    await this.keep(kind, await this.fixNumbers(kind, after, numbered, at, by), null, []);
    return null;
  }

  /** 2台が同時に番号を付けて重なったら、ID が後の行の番号を付け直す（仕様 5.5）。 */
  private async fixNumbers(kind: LedgerKind, live: Live, mine: { sheet: string; column: string; id: string; number: string }[], at: string, by: string): Promise<Live> {
    let current = live;
    for (const m of mine) {
      const sheet = current[m.sheet]!;
      const same = sheet.copy.rows.filter((r) => r.cells[m.column] === m.number);
      const row = same.find((r) => r.id === m.id);
      if (!row || !same.some((r) => r.id < m.id)) continue;
      const number =
        m.number.startsWith("C-")
          ? nextNumber("shelf", 0, sheet.copy.rows.map((r) => String(r.cells[m.column] ?? "")))
          : nextNumber("reagent", Number(m.number.slice(1, 3)), sheet.copy.rows.map((r) => String(r.cells[m.column] ?? "")));
      const values = { [m.column]: number, 版: row.version + 1, 更新日時: at, 更新者: by };
      const sheetId = this.infos[kind]!.find((i) => i.title === m.sheet)!.sheetId;
      const cells = new Map(Object.entries(values).map(([c, v]) => [columnOf(sheet, c), writeCell(v)]));
      await this.withRetry(() => this.sheets.update(this.snap.link!.files[kind], updateRow(sheetId, sheet.rowIndex.get(m.id)!, cells)));
      current = await this.withRetry(() => this.read(kind));
    }
    return current;
  }
}

const settingOf = (copy: Copy, key: string): string | null => {
  const value = copy[SETTINGS]?.rows.find((r) => r.id === key)?.cells["値"] ?? null;
  return value === null ? null : String(value);
};
function columnOf(sheet: LiveSheet, name: string): number {
  const at = sheet.columns.get(name);
  if (at === undefined) throw new Error(`列がない: ${name}`);
  return at;
}
