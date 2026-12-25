/** 段階2からの画面で使う部品。 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { readBook, type Book, type Fund, type Status } from "../core/book";
import type { Change, Copy } from "../core/sync/model";
import { dateJst } from "../core/time";
import { isIPhone, useWide } from "./device";
import { confirm, say } from "./dialog";
import { Icon } from "./icons";
import { nav } from "./nav";
import { engine, useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const books = new WeakMap<Copy, Book>();
export function bookOf(copy: Copy): Book {
  let book = books.get(copy);
  if (!book) books.set(copy, (book = readBook(copy)));
  return book;
}
export const useBook = (): Book => bookOf(useEngine().copies.funds);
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
