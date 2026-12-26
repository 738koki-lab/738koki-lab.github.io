/** アプリ全体で1つだけ持つもの。トークン、同期、自動のつなぎ直し、定期の読み込み。 */
import { useSyncExternalStore } from "react";
import { ApiError, createRequest, type ApiErrorCode } from "../core/google/http";
import { authorizeByRedirect, authorizeInPopup, authorizeSilently, cancelSilent, OAuthError, joining, stopJoining, type AccessToken, type OAuthErrorCode, type Pick, type ReturnResult } from "../core/google/oauth";
import { Drive } from "../core/google/drive";
import { shouldReconnect } from "../core/google/reconnect";
import { plain, store } from "../core/store";
import { Engine, type Snapshot } from "../core/sync/engine";
import { isIPhone, isWide } from "./device";
import { dialogOpen } from "./dialog";
import { checkMaster, hasLock, isShared, isUnlocked, showScreen, unlocked } from "./lock";
import { nav } from "./nav";

// ---- トークン。メモリーだけに持つ ----
let token: AccessToken | null = null;
let authError: OAuthErrorCode | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
const live = () => (token && token.expiresAt > Date.now() ? token : null);
export const hasToken = () => !!live();
function setToken(next: AccessToken | null, error: OAuthErrorCode | null = null): void {
  token = next;
  authError = error;
  emit();
}

const channel = new BroadcastChannel("lab-ledger");
const request = createRequest(live, () => setToken(null));
export const drive = new Drive(request);
export const engine = new Engine({
  request,
  store,
  hasToken,
  online: () => navigator.onLine,
  now: Date.now,
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  exclusive: (work) => navigator.locks.request("lab-ledger-google", work) as never,
  master: (account) => checkMaster(drive, account),
  joining,
  joined: stopJoining,
  announce: () => channel.postMessage("changed"),
});
channel.onmessage = () => void (isUnlocked() && engine.load());

export const useEngine = (): Snapshot => useSyncExternalStore(engine.subscribe, engine.getSnapshot);
export interface Connection {
  connected: boolean;
  error: OAuthErrorCode | null;
}
let connection: Connection = { connected: false, error: null };
const readConnection = (): Connection => {
  const next = { connected: hasToken(), error: authError };
  if (next.connected !== connection.connected || next.error !== connection.error) connection = next;
  return connection;
};
export const useConnection = (): Connection =>
  useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, readConnection);

/** まだパスワードのない端末で、つなぐのを待っているとき */
let arrived: (() => void) | null = null;
async function accept(next: AccessToken): Promise<void> {
  setToken(next);
  await plain.put("halted", false).catch(() => {});
  if (arrived) return arrived();
  await engine.connect();
}
/** Google につなぐ。別ウィンドウを開くため、クリックの処理から直接呼ぶ。iPhone では画面全体を移す。 */
export async function connect(selectAccount = false, pick?: Pick): Promise<void> {
  const popup = isIPhone ? null : authorizeInPopup(selectAccount, pick);
  if (!popup) {
    nav.keep();
    return authorizeByRedirect(selectAccount, pick);
  }
  try {
    await accept(await popup);
  } catch (e) {
    if (!(e instanceof OAuthError)) throw e;
    if (e.code !== "superseded") setToken(token, e.code);
  }
}
/** この端末からつながりを消す。台帳と、Google 側の許可には触れない。 */
export async function disconnect(): Promise<void> {
  setToken(null);
  await engine.forget();
}

// ---- 自動のつなぎ直し（仕様 4.2） ----
const TRIED_KEY = "reconnect-at";
let lastTouchedAt = Date.now();
let departing = false;
for (const type of ["pointerdown", "keydown", "wheel", "touchmove"])
  addEventListener(
    type,
    () => {
      lastTouchedAt = Date.now();
      if (!departing) return;
      departing = false; // 移り始めた後に操作を始めたら、取りやめる
      cancelSilent();
      void plain.put("halted", false).catch(() => {});
    },
    { capture: true, passive: true },
  );

async function reconnect(justShown: boolean): Promise<boolean> {
  if (departing) return false;
  try {
    const [link, halted] = await Promise.all([store.get("link"), plain.get("halted")]);
    const ready = () =>
      shouldReconnect({
        linked: !!link,
        hasToken: hasToken(),
        halted: !!halted,
        online: navigator.onLine,
        visible: document.visibilityState === "visible",
        held: nav.guarded() || dialogOpen() || nav.current().page === "scan",
        justShown,
        lastTriedAt: Number(sessionStorage.getItem(TRIED_KEY) ?? 0),
        lastTouchedAt,
        now: Date.now(),
      });
    if (!ready()) return false;
    await plain.put("halted", true);
    if (!ready()) {
      await plain.put("halted", false);
      return false;
    }
    sessionStorage.setItem(TRIED_KEY, String(Date.now()));
    departing = true;
    nav.keep();
    authorizeSilently(link!.account);
    return true;
  } catch {
    return false; // 保存できない端末では、繰り返しを止められないので試みない
  }
}

/** 画面を出さない認可に移っている途中か */
export const isDeparting = () => departing;
// 応答を待つ間に別の画面を開いていたら、戻ったときにその画面を出す
addEventListener("pagehide", () => departing && nav.keep());

// ---- 起動と、定期の読み込み（仕様 3.5、6.2） ----
const STOCK_EVERY_MS = 60_000;
const FUNDS_EVERY_MS = 10 * 60_000;

/** はじめての端末では、Google につなぎ、台帳のマスターパスワードを確かめてから始める（仕様 3.5）。 */
async function firstTime(): Promise<void> {
  let error: ApiErrorCode | null = null;
  for (;;) {
    if (!hasToken()) {
      const token = new Promise<void>((done) => (arrived = done));
      showScreen({ mode: "connect", error });
      await token;
      arrived = null;
    }
    showScreen({ mode: "busy" });
    try {
      return await checkMaster(drive, await drive.account());
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      error = e.code;
      setToken(null);
    }
  }
}

/** 起動したとき。台帳を描いてよくなったら draw を呼ぶ。 */
export async function start(returned: Exclude<ReturnResult, { kind: "popup" }>, draw: () => void): Promise<void> {
  if (returned.kind === "error") setToken(null, returned.code);
  else if (returned.kind !== "none" && returned.token) setToken(returned.token);
  if (await hasLock()) await unlocked();
  else await firstTime();
  if (returned.kind === "none") {
    // 応答を待つ上限は1.5秒。過ぎたら先に描く。操作を始めれば、移動は取りやめになる
    if (await reconnect(true)) await new Promise((done) => setTimeout(done, 1500));
  }
  nav.restore();
  await engine.load();
  draw();
  showScreen(null);
  const ready = live();
  if (ready) await accept(ready);

  let shownAt = Date.now();
  let fundsAt = Date.now();
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    if (token && !live()) emit(); // 期限が切れたことを画面に出す
    if (!hasToken()) return void reconnect(false);
    if (!isWide() && !isShared()) return;
    const both = Date.now() - fundsAt >= FUNDS_EVERY_MS;
    if (both) fundsAt = Date.now();
    void engine.sync(both ? undefined : ["stock"]);
  }, STOCK_EVERY_MS);
  // 止まっている間に30秒たったら、つなぎ直しを試みる
  setInterval(() => void (hasToken() || reconnect(false)), 10_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return void (shownAt = Date.now());
    if (!hasToken()) return void reconnect(true);
    if (Date.now() - shownAt >= 60_000) void engine.sync();
  });
  addEventListener("online", () => void (hasToken() ? engine.sync() : reconnect(true)));
}
