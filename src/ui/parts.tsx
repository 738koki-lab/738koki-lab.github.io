/** 段階2からの画面で使う部品。 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { editRow, readBook, type Book, type Fund, type Status } from "../core/book";
import { innerText, NAME_KEY, readStock, type Context, type Item, type Stock } from "../core/stock";
import type { Change, Copy, Part } from "../core/sync/model";
import { dateJst, isoJst } from "../core/time";
import { isIPhone, useWide } from "./device";
import { confirm, say } from "./dialog";
import { Icon } from "./icons";
import { nav } from "./nav";
import { engine, useConnection, useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const books = new WeakMap<Copy, Book>();
export function bookOf(copy: Copy): Book {
  let book = books.get(copy);
  if (!book) books.set(copy, (book = readBook(copy)));
  return book;
}
export const useBook = (): Book => bookOf(useEngine().copies.funds);
const stocks = new WeakMap<Copy, Stock>();
export function stockOf(copy: Copy): Stock {
  let stock = stocks.get(copy);
  if (!stock) stocks.set(copy, (stock = readStock(copy)));
  return stock;
}
export const useStock = (): Stock => stockOf(useEngine().copies.stock);
/** いまの台帳と時刻。操作を作る直前に呼ぶ */
export function context(): Context {
  const { copies, link } = engine.getSnapshot();
  const now = Date.now();
  return { stock: stockOf(copies.stock), book: bookOf(copies.funds), today: dateJst(now), at: isoJst(now), now, who: nameOf(link?.account ?? "") };
}
/** 記録に残す名前。決めていなければ、メールアドレス */
export const nameOf = (account: string) => engine.setting("stock", NAME_KEY + account) || account;
/** 「買った人」に選べる名前 */
export function buyers(): string[] {
  const { copies, link } = engine.getSnapshot();
  const named = (copies.stock["設定"]?.rows ?? []).flatMap((r) => (r.id.startsWith(NAME_KEY) && r.cells["値"] ? [String(r.cells["値"])] : []));
  return [...new Set([nameOf(link?.account ?? ""), ...named, ...stockOf(copies.stock).reagents.map((r) => r.buyer)])].filter(Boolean);
}
/** 操作を記録する。undo は、取り消すときの変更をその場で作る。まだ送っていなければ、操作ごとやめる */
export async function commit(label: string, parts: Part[], done = "記録しました", undo?: () => Part[]): Promise<string> {
  const id = await engine.enqueue(label, parts);
  say(done, undo && (() => void cancel(id, label, undo)));
  return id;
}
export async function cancel(id: string, label: string, undo: () => Part[]): Promise<void> {
  if (!(await engine.discard(id))) await engine.enqueue(`${label}（取り消し）`, undo());
  say("取り消しました");
}
/** 試薬と消耗品の台帳の変更を、元に戻す変更にする。足した行はごみ箱へ、直した列は前の値へ。もう発注した依頼には触れない */
export function undoOf(changes: Change[]): Part[] {
  const { copies } = engine.getSnapshot();
  const at = isoJst(Date.now());
  const back = changes.flatMap((x): (Change | null)[] => {
    if (x.type === "setting") return [];
    const row = copies.stock[x.sheet]?.rows.find((r) => r.id === x.id);
    if (!row || (x.sheet === "再発注の依頼" && row.cells["状態"] !== "依頼中")) return [];
    return [editRow(x.sheet, row, x.type === "add" ? { 削除日時: at } : Object.fromEntries(Object.keys(x.set).map((c) => [c, x.before[c] ?? null])))];
  });
  return [{ ledger: "stock", changes: back.filter((c) => c !== null) }];
}
/** 在庫の記録。下限を下回って依頼ができたら、それも伝える */
export async function commitStock(item: Item, label: string, changes: Change[], text: string): Promise<string> {
  const undo = () => undoOf(changes);
  const op = await commit(label, [{ ledger: "stock", changes }], text, undo);
  const asked = changes.find((x) => x.type === "add" && x.sheet === "再発注の依頼");
  const made = asked?.type === "add" && context().stock.requests.find((r) => r.id === asked.id);
  if (made) say(`${text}下限を下回ったので、${made.count}${item.unit}の再発注を依頼しました`, () => void cancel(op, label, undo));
  return op;
}
/** 番号の要る登録ができるか（仕様 5.5） */
export function useCanNumber(): boolean {
  const { connected } = useConnection();
  const { error, readOnly } = useEngine();
  return connected && navigator.onLine && error !== "retry" && !readOnly;
}
export const NEEDS_LINE = "番号を付けるため、Google につながっているときだけ登録できます。";
export const missingItem = "（品目が見つかりません）";
export const itemSub = (item: Item) => [item.model, item.size, innerText(item)].filter(Boolean).join("　");

export const todayJst = () => dateJst(Date.now());
export const comma = (n: number) => n.toLocaleString("en-US");
export const slash = (date: string) => date.split("-").map(Number).join("/");

/** 研究費と備品の台帳への変更を記録する。変わったところがなければ何もしない。 */
export async function save(label: string, changes: (Change | null)[], done = "記録しました"): Promise<void> {
  const real = changes.filter((c) => c !== null);
  if (real.length) await engine.enqueue(label, [{ ledger: "funds", changes: real }]);
  say(real.length ? done : "変わったところはありません");
}
/** 書きかけのまま離れるときに確かめる */
export function useGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    nav.setGuard(() => confirm({ title: "入力をやめますか", body: "まだ保存していない内容は消えます。", action: "入力をやめる", cancel: "入力を続ける" }));
    return () => nav.setGuard(null);
  }, [dirty]);
}
export async function saveFile(name: string, data: BlobPart, type: string): Promise<void> {
  const file = new File([data], name, { type });
  if (isIPhone && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch((e: unknown) => {
      if ((e as DOMException).name !== "AbortError") throw e;
    });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export const FundName = ({ fund, small }: { fund: Fund | undefined; small?: boolean }) => (
  <span className={l.fund}>
    <span className={l.swatch} data-color={fund?.color ?? 0} data-small={small} />
    {fund?.name ?? "（研究費が見つかりません）"}
  </span>
);
export const StatusTags = ({ list }: { list: Status[] }) => (
  <span className={l.tags}>
    {list.map((x) => (
      <span key={x.text} className={l.state} data-tone={x.tone}>
        {x.tone === "ordered" && <span className={l.hatchMark} />}
        {x.text}
      </span>
    ))}
  </span>
);
export const Money = ({ n, big }: { n: number; big?: boolean }) => (
  <span className={big ? l.huge : l.money} data-minus={n < 0}>
    {comma(n)}
    {big && <small> 円</small>}
  </span>
);

export interface Option<T extends string> {
  value: T;
  label: string;
  color?: number;
  extra?: string;
}
/** 1つを選ぶ。select なら、iPhone の幅では選択の欄にする */
export function Choice<T extends string>({ label, options, value, onChange, select, error, look = "chip" }: { label: string; options: Option<T>[]; value: T | null; onChange: (v: T) => void; select?: boolean; error?: string | undefined; look?: "chip" | "pill" | "segment" }) {
  const wide = useWide();
  const id = useId();
  if (select && !wide)
    return (
      <Field label={label} error={error}>
        {(p) => (
          <select {...p} className={l.select} value={value ?? ""} onChange={(e) => onChange(e.target.value as T)}>
            {value === null && <option value="">選んでください</option>}
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
                {o.extra ? `　${o.extra}` : ""}
              </option>
            ))}
          </select>
        )}
      </Field>
    );
  return (
    <fieldset className={l.choice} data-look={look}>
      <legend>{label}</legend>
      <div>
        {options.map((o) => (
          <label key={o.value} className={l.chip}>
            <input type="radio" name={id} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.color !== undefined && <span className={l.swatch} data-color={o.color} />}
            <span>{o.label}</span>
            {o.extra && <span className={l.extra}>{o.extra}</span>}
          </label>
        ))}
      </div>
      {error && <p className={l.error}>{error}</p>}
    </fieldset>
  );
}
interface FieldProps {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}
export function Field({ label, error, wide, children }: { label: string; error?: string | undefined; wide?: boolean; children: (p: FieldProps) => ReactNode }) {
  const id = useId();
  return (
    <div className={l.field} data-wide={wide}>
      <label htmlFor={id}>{label}</label>
      {children({ id, ...(error ? { "aria-invalid": true as const, "aria-describedby": `${id}-e` } : {}) })}
      {error && (
        <p id={`${id}-e`} className={l.error}>
          {error}
        </p>
      )}
    </div>
  );
}
export function TextField({ label, value, onChange, error, wide, type = "text", money, list }: { label: string; value: string; onChange: (v: string) => void; error?: string | undefined; wide?: boolean; type?: "text" | "date" | "email" | "tel" | "url"; money?: boolean; list?: string[] }) {
  const id = useId();
  return (
    <Field label={label} error={error} {...(wide ? { wide } : {})}>
      {(p) => (
        <>
          <input {...p} className={s.input} type={type} value={value} data-money={money} inputMode={money ? "decimal" : undefined} autoComplete="off" list={list ? id : undefined} onChange={(e) => onChange(e.target.value)} />
          {list && (
            <datalist id={id}>
              {list.map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          )}
        </>
      )}
    </Field>
  );
}

export function Stepper({ label, value, unit, min = 1, max = 9999, onChange }: { label: string; value: number; unit: string; min?: number; max?: number; onChange: (n: number) => void }) {
  return (
    <span className={l.stepper} role="group" aria-label={label}>
      <button type="button" aria-label="1つ減らす" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output>
        {comma(value)}
        {unit}
      </output>
      <button type="button" aria-label="1つ増やす" disabled={value >= max} onClick={() => onChange(value + 1)}>
        ＋
      </button>
    </span>
  );
}
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={l.check}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
export function SearchBox({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className={l.search}>
      <Icon name="search" size={16} />
      <input type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
export const plain = (v: unknown) => String(v ?? "").normalize("NFKC").toLowerCase();
/** どれかに、探す文字が含まれるか。番号はハイフンなしでも当たる */
export const matches = (query: string, ...values: unknown[]) => {
  const q = plain(query).trim();
  return values.some((v) => plain(v).includes(q) || plain(v).replaceAll("-", "").includes(q));
};
export const Chips = ({ label, tabs, value, onChange }: { label: string; tabs: [string, number][]; value: string; onChange: (v: string) => void }) => (
  <div className={l.chipRow}>
    <Choice label={label} look="pill" options={tabs.map(([v, n]) => ({ value: v, label: `${v} ${n}` }))} value={value} onChange={onChange} />
  </div>
);

/** 重ねて出す面 */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className={`${s.dialog} ${l.modal}`} aria-label={title} onCancel={onClose}>
      <header className={l.modalHead}>
        <h2>{title}</h2>
        <button className={s.round} aria-label="閉じる" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
