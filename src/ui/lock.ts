/** ロックの状態と、さわらない時間の見張り（仕様 6.7）。 */
import { useSyncExternalStore } from "react";
import { config } from "../config";
import type { Drive } from "../core/google/drive";
import type { ApiErrorCode } from "../core/google/http";
import { changePassword as rewrap, createLock, DEFAULT_MINUTES, expired, fromProps, openLock, toProps, type LockRecord, type Opened } from "../core/lock";
import { plain, setKey } from "../core/store";
import { canUsePasskey, openPasskey, registerPasskey } from "./passkey";

/** 台帳の代わりに出す画面。null なら台帳を出す */
export type Screen =
  /** はじめての端末。先に Google につなぐ */
  | { mode: "connect"; error: ApiErrorCode | null }
  | { mode: "busy" }
  | { mode: "locked"; passkey: boolean }
  /** new: マスターパスワードを決める / enter: ほかの端末で決めたものを入れる */
  | { mode: "new" | "enter"; account: string }
  | { mode: "offer" };
let screen: Screen | null = null;
const screens = new Set<() => void>();
export function showScreen(next: Screen | null): void {
  screen = next;
  screens.forEach((fn) => fn());
}
export const useScreen = (): Screen | null =>
  useSyncExternalStore(
    (fn) => {
      screens.add(fn);
      return () => screens.delete(fn);
    },
    () => screen,
  );

const CHECK_MS = 5000;
const SAVE_MS = 10_000;
const channel = new BroadcastChannel("lab-ledger-lock");

let record: LockRecord | null = null;
let key: CryptoKey | null = null;
let touchedAt = 0;
let savedAt = 0;
let done: (() => void) | null = null;
/** パスワードを確かめた直後だけ持つ。パスキーを作るかどうかが決まったら捨てる */
let raw: ArrayBuffer | null = null;
export const isUnlocked = () => !!key;
export const lockMinutes = () => record!.minutes;
/** 共用の端末。ロックせず、記録だけの画面を出す */
export const isShared = () => record?.minutes === Infinity;
export async function setShared(on: boolean): Promise<void> {
  await setLockMinutes(on ? Infinity : DEFAULT_MINUTES);
  touchedAt = Date.now(); // パスワードを確かめた直後なので、もう一度は求めない
  await save();
  channel.postMessage("key"); // ほかの画面も開き直す
  location.reload();
}
export const checkPassword = async (password: string): Promise<boolean> => !!(await openLock((await plain.get("lock"))!, password));

export async function hasLock(): Promise<boolean> {
  record = (await plain.get("lock").catch(() => undefined)) ?? null;
  return !!record;
}
/** ロックが外れるまで待つ。決めた時間の中なら、すぐに終わる。 */
export async function unlocked(): Promise<void> {
  if (await resume()) return;
  const passkey = !!(await plain.get("passkey").catch(() => undefined));
  await new Promise<void>((resolve) => {
    done = resolve;
    showScreen({ mode: "locked", passkey });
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

export async function unlock(password: string): Promise<boolean> {
  const opened = await openLock(record!, password);
  if (!opened) return false;
  await enter(opened.key);
  channel.postMessage("open");
  return true;
}
/** この端末のパスキーで開く。クリックの処理から呼ぶ。 */
export async function unlockWithPasskey(): Promise<boolean> {
  const saved = await plain.get("passkey");
  const opened = saved && (await openPasskey(saved));
  if (!opened) return false;
  await enter(opened);
  channel.postMessage("open");
  return true;
}

// ---- マスターパスワード ----
let drive: Drive | null = null;
let remote: LockRecord | null = null;
/**
 * 台帳に触れる前に呼ぶ。この端末の鍵が、ドライブにあるものと同じなら、そのまま進む。
 * 違えばマスターパスワードを求め、ドライブになければ決めてもらう。
 */
export async function checkMaster(from: Drive, account: string): Promise<void> {
  drive = from;
  const found = await from.findMaster();
  const minutes = record?.minutes ?? DEFAULT_MINUTES;
  remote = found && fromProps(found.props, minutes);
  if (remote && remote.id === record?.id) {
    // ほかの端末でパスワードを変えていたら、次からは新しいほうで開く
    if (toProps(remote).wrapped !== toProps(record!).wrapped) await plain.put("lock", (record = remote));
    return;
  }
  await new Promise<void>((resolve) => {
    done = resolve;
    showScreen({ mode: remote ? "enter" : "new", account });
  });
}
/** 決めるか、確かめる。パスワードが違えば false */
export async function submitMaster(password: string): Promise<boolean> {
  let opened: Opened | null;
  let next: LockRecord;
  if (remote) {
    next = remote;
    opened = await openLock(remote, password);
    if (!opened) return false;
  } else {
    const made = await createLock(password);
    opened = made.opened;
    next = { ...made.record, minutes: record?.minutes ?? DEFAULT_MINUTES };
    await drive!.createMaster(config.masterName, config.folderName, toProps(next));
    remote = next; // 端末への保存に失敗しても、作り直さない
  }
  if (record) await plain.rekey(next, opened.key);
  else if (!(await plain.setUp(next, opened.key))) {
    location.reload();
    return true;
  }
  record = next;
  raw = opened.raw;
  const finish = done;
  done = null;
  await enter(opened.key);
  channel.postMessage("key");
  done = finish;
  if (await canUsePasskey()) showScreen({ mode: "offer" });
  else closeOffer();
  return true;
}
/** パスキーを作るか、あとにするかが決まったあと */
export function closeOffer(): void {
  raw = null;
  showScreen(null);
  done?.();
  done = null;
}
export async function acceptOffer(): Promise<void> {
  await plain.put("passkey", await registerPasskey(raw!));
  closeOffer();
}

// ---- 設定 ----
export const hasPasskey = async (): Promise<boolean> => !!(await plain.get("passkey"));
/** パスワードを確かめて、鍵を取り出しておく。パスキーを作る操作は、このあとのクリックで行う */
export async function addPasskey(password: string): Promise<boolean> {
  const opened = await openLock((await plain.get("lock"))!, password);
  if (!opened) return false;
  await plain.put("passkey", await registerPasskey(opened.raw));
  return true;
}
export const removePasskey = () => plain.delete("passkey");
/** ドライブのものを先に変える。違うパスワードなら false。つながっていなければ ApiError になる */
export async function changePassword(from: Drive, current: string, next: string): Promise<boolean> {
  const found = await from.findMaster();
  const now = found && fromProps(found.props, record!.minutes);
  if (!found || !now || now.id !== record!.id) return location.reload(), false; // ほかの端末で決め直されている
  const made = await rewrap(now, current, next);
  if (!made) return false;
  await from.updateMaster(found.file, toProps(made));
  await plain.put("lock", (record = made));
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
/** この端末に残したものを消して、はじめての端末に戻す。台帳とマスターパスワードはドライブに残る。 */
export async function reset(): Promise<void> {
  await plain.wipe();
  channel.postMessage("lock");
  location.reload();
}

channel.onmessage = (e: MessageEvent<"open" | "lock" | "key">) => {
  // key: 鍵が変わった。どの画面も開き直す
  if (e.data === "key" || (e.data === "lock" ? key : !key)) {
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
