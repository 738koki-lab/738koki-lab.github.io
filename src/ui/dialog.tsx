/** 確かめるための面。await confirm({...}) が、押したボタンを返す。 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import s from "./ui.module.css";

export interface Question {
  title: string;
  body: string;
  action: string;
  /** 初めは「やめる」 */
  cancel?: string;
}
let open: (Question & { answer: (ok: boolean) => void }) | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof open) => {
  open = next;
  listeners.forEach((fn) => fn());
};
export const dialogOpen = () => !!open;
export function confirm(question: Question): Promise<boolean> {
  open?.answer(false);
  return new Promise((done) => {
    set({
      ...question,
      answer: (ok) => {
        set(null);
        done(ok);
      },
    });
  });
}

export function DialogHost() {
  const q = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => open,
  );
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (q) ref.current?.showModal();
  }, [q]);
  if (!q) return null;
  return (
    <dialog ref={ref} className={s.dialog} aria-labelledby="dialog-title" onCancel={() => q.answer(false)}>
      <h2 id="dialog-title">{q.title}</h2>
      <p>{q.body}</p>
      <div className={s.actions}>
        <button className={s.solid} onClick={() => q.answer(true)}>
          {q.action}
        </button>
        <button className={s.quiet} onClick={() => q.answer(false)}>
          {q.cancel ?? "やめる"}
        </button>
      </div>
    </dialog>
  );
}

let toast: { text: string; undo?: (() => void) | undefined } = { text: "" };
let timer: ReturnType<typeof setTimeout> | undefined;
/** 画面の下に短く出す。undo があれば「取り消す」を付け、10秒出しておく。 */
export function say(text: string, undo?: () => void): void {
  clearTimeout(timer);
  toast = { text, undo };
  listeners.forEach((fn) => fn());
  if (text) timer = setTimeout(() => say(""), undo ? 10_000 : 4000);
}
export function Toast() {
  const { text, undo } = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => toast,
  );
  return (
    <div role="status" className={text ? s.toast : s.hidden}>
      {text}
      {undo && (
        <button
          className={s.text}
          onClick={() => {
            say("");
            undo();
          }}
        >
          取り消す
        </button>
      )}
    </div>
  );
}
