/** ロックの状態と、さわらない時間の見張り（仕様 6.7）。 */
import { changePassword as rewrap, createLock, expired, openLock, type LockRecord } from "../core/lock";
import { plain, setKey } from "../core/store";

export type LockMode = "new" | "locked";
const CHECK_MS = 5000;
const SAVE_MS = 10_000;
const channel = new BroadcastChannel("lab-ledger-lock");

let record: LockRecord | null = null;
let key: CryptoKey | null = null;
let touchedAt = 0;
let savedAt = 0;
let done: (() => void) | null = null;
export const isUnlocked = () => !!key;
export const lockMinutes = () => record!.minutes;

/** ロックが外れるまで待つ。画面が要るときだけ show を呼ぶ。 */
export async function unlocked(show: (mode: LockMode) => void): Promise<void> {
  record = (await plain.get("lock").catch(() => undefined)) ?? null;
  if (await resume()) return;
  await new Promise<void>((resolve) => {
    done = resolve;
    show(record ? "locked" : "new");
  });
}
/** まだ時間が過ぎていなければ、前に外したときの鍵で続ける。過ぎていたら鍵を捨てる。 */
async function resume(): Promise<boolean> {
  const session = await plain.get("session").catch(() => undefined);
  if (!record || !session) return false;
  if (expired(session.touchedAt, record.minutes, Date.now())) {
    await plain.delete("session").catch(() => {});
    return false;
  }
  await enter(session.key, session.touchedAt);
  return true;
}
async function enter(next: CryptoKey, at = Date.now()): Promise<void> {
  key = next;
  setKey(next);
  touchedAt = at;
  await save();
  watch();
  done?.();
  done = null;
}
async function save(): Promise<void> {
  savedAt = Date.now();
  // 鍵を保存できない端末では、開き直すたびにパスワードを求めることになる
  await plain.put("session", { key: key!, touchedAt }).catch(() => {});
}

/** はじめてのパスワードを決める。ほかの画面が先に決めていたら、開き直す。 */
export async function setPassword(password: string): Promise<void> {
  const made = await createLock(password);
  if (!(await plain.setUp(made.record, made.key))) return location.reload();
  record = made.record;
  await enter(made.key);
  channel.postMessage("open");
}
export async function unlock(password: string): Promise<boolean> {
  const opened = await openLock(record!, password);
  if (!opened) return false;
  await enter(opened);
  channel.postMessage("open");
  return true;
}
export async function changePassword(current: string, next: string): Promise<boolean> {
  const made = await rewrap((await plain.get("lock"))!, current, next);
  if (!made) return false;
  record = made;
  await plain.put("lock", made);
  return true;
}
export async function setLockMinutes(minutes: number): Promise<void> {
  record = { ...(await plain.get("lock"))!, minutes };
  await plain.put("lock", record);
}
/** 鍵を捨てて開き直す。メモリーに残った台帳の中身とトークンも、これで消える。 */
export async function lockNow(): Promise<void> {
  key = null;
  document.getElementById("root")!.hidden = true;
  await plain.delete("session").catch(() => {});
  channel.postMessage("lock");
  location.reload();
}
/** パスワードを忘れたとき。この端末に残したものを消して、はじめからにする。 */
export async function reset(): Promise<void> {
  await plain.wipe();
  channel.postMessage("lock");
  location.reload();
}

channel.onmessage = (e: MessageEvent<"open" | "lock">) => {
  if (e.data === "lock" ? key : !key) {
    key = null; // 閉じる途中で、鍵を保存し直さないように
    document.getElementById("root")!.hidden = true;
    location.reload();
  }
};

let watching = false;
function watch(): void {
  if (watching) return;
  watching = true;
  // ほかの画面でさわっていることもあるので、過ぎたように見えたら、保存された時刻も確かめる
  const check = async () => {
    if (!key || !expired(touchedAt, record!.minutes, Date.now())) return;
    const [session, lock] = await Promise.all([plain.get("session"), plain.get("lock")]).catch(() => [undefined, undefined]);
    if (lock) record = lock;
    if (session && !expired(session.touchedAt, record!.minutes, Date.now())) return void (touchedAt = session.touchedAt);
    await lockNow();
  };
  for (const type of ["pointerdown", "keydown", "wheel", "touchmove"])
    addEventListener(
      type,
      () => {
        if (!key) return;
        if (expired(touchedAt, record!.minutes, Date.now())) return void check(); // 止まっていた時間のあとの、最初の操作では延ばさない
        touchedAt = Date.now();
        if (touchedAt - savedAt >= SAVE_MS) void save();
      },
      { capture: true, passive: true },
    );
  setInterval(() => void check(), CHECK_MS);
  document.addEventListener("visibilitychange", () => {
    if (!key) return;
    if (document.visibilityState === "visible") void check();
    else if (touchedAt > savedAt) void save();
  });
}
