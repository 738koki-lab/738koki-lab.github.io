/**
 * Google の OAuth 2.0（ブラウザ向けフロー）。（セキュリティレビュー対象）
 * https://developers.google.com/identity/protocols/oauth2/javascript-implicit-flow
 *
 * - トークンはこのモジュールから戻り値で渡すだけで、どこにも保存しない
 * - 戻り先の URL のフラグメントは、読み取った直後に消す
 * - 応答は state を照合してから使う
 */
import { clientId, config } from "../../config";

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const CHANNEL = "oauth";
const STATE_KEY = "oauth-state";
/** QR コードから開いた番号。画面を出したときに takeOpened で受け取る */
const OPEN_KEY = "open";
/** 共有のリンクから開いた、試薬の台帳の ID。使い始めるか、やめるまで残す */
const JOIN_KEY = "join";
const LAB_KEY = "lab";
const POPUP_TIMEOUT_MS = 5 * 60_000;
/** 期限ぎりぎりのトークンで通信を始めないための余裕 */
const EXPIRY_MARGIN_MS = 60_000;

export interface AccessToken {
  value: string;
  expiresAt: number;
}
/** superseded: 利用者が押し直したので、前の待ちを取り消した */
export type OAuthErrorCode = "superseded" | "denied" | "scope" | "state" | "timeout" | "failed";
export class OAuthError extends Error {
  constructor(readonly code: OAuthErrorCode) {
    super(code);
    this.name = "OAuthError";
  }
}

type Way = "popup" | "redirect" | "silent";
interface Response {
  state: string;
  token: AccessToken | null;
  error: OAuthErrorCode | null;
}

function newState(way: Way): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `${way}.${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** 共有された台帳を、Google の画面で選んでもらう。選ぶと、このアプリから開けるようになる */
export interface Pick {
  file: string;
  account: string;
}
/** silent があれば、画面を出さずに応答するよう求める。できなければ Google がエラーを返す。 */
export function authUrl(state: string, selectAccount: boolean, silent?: { account?: string }, pick?: Pick): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: config.googleRedirectUri,
    response_type: "token",
    scope: config.driveScope,
    state,
  });
  if (selectAccount) params.set("prompt", "select_account");
  if (silent) params.set("prompt", "none");
  if (silent?.account) params.set("login_hint", silent.account);
  // https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker
  if (pick) for (const [k, v] of Object.entries({ prompt: "consent", trigger_onepick: "true", file_ids: pick.file, login_hint: pick.account })) params.set(k, v);
  return `${AUTH_ENDPOINT}?${params}`;
}

/** フラグメントを読む。OAuth の応答でなければ null。 */
export function parseResponse(hash: string, now: number = Date.now()): Response | null {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const state = p.get("state") ?? "";
  if (!p.has("access_token") && !p.has("error")) return null;
  const error = p.get("error");
  if (error) return { state, token: null, error: error === "access_denied" ? "denied" : "failed" };
  // 同意画面で Drive の権限だけを外せるため、得られた範囲を必ず確かめる
  if (!(p.get("scope") ?? "").split(" ").includes(config.driveScope))
    return { state, token: null, error: "scope" };
  const seconds = Number(p.get("expires_in"));
  const value = p.get("access_token") ?? "";
  if (!value || !(seconds > 0)) return { state, token: null, error: "failed" };
  return { state, token: { value, expiresAt: now + seconds * 1000 - EXPIRY_MARGIN_MS }, error: null };
}

export type ReturnResult =
  | { kind: "none" }
  /** 認可用の別ウィンドウだった。アプリは描画しない */
  | { kind: "popup" }
  | { kind: "redirect"; token: AccessToken }
  /** 自動の再接続から戻った。失敗しても、利用者には知らせない */
  | { kind: "silent"; token: AccessToken | null }
  | { kind: "error"; code: OAuthErrorCode };

/** 起動時に最初に呼ぶ。認可から戻ったところなら、応答を受け取って URL から消す。 */
export function consumeReturn(): ReturnResult {
  const response = parseResponse(location.hash);
  // QR コードから開いたとき。認可の画面を経由しても失わないように、先に控える
  const scanned = /^#(R\d{2}-\d{4,}|C-\d{4,})$/i.exec(location.hash)?.[1];
  if (scanned) sessionStorage.setItem(OPEN_KEY, scanned.toUpperCase());
  const joining = /^#join=([\w-]{5,100})$/.exec(location.hash)?.[1];
  if (joining) sessionStorage.setItem(JOIN_KEY, joining);
  // 学生用の「はじめの QR」
  const lab = /^#lab=([\w-]{20,200})\.([\w-]{16,64})$/.exec(location.hash);
  if (lab) sessionStorage.setItem(LAB_KEY, `${lab[1]}.${lab[2]}`);
  if (location.hash) history.replaceState(history.state, "", location.pathname);
  const expected = sessionStorage.getItem(STATE_KEY);
  if (!response) return { kind: "none" };
  if (response.state.startsWith("popup.")) {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e: MessageEvent<{ ack?: string }>) => {
      if (e.data.ack === response.state) window.close();
    };
    channel.postMessage(response);
    return { kind: "popup" };
  }
  sessionStorage.removeItem(STATE_KEY);
  if (response.state.startsWith("silent."))
    return { kind: "silent", token: response.state === expected ? response.token : null };
  if (!expected || response.state !== expected) return { kind: "error", code: "state" };
  if (!response.token) return { kind: "error", code: response.error ?? "failed" };
  return { kind: "redirect", token: response.token };
}

let cancelPrevious: (() => void) | null = null;

/**
 * 別ウィンドウで認可する。クリックの処理の中で、最初に呼ぶこと。
 * ウィンドウを開けなければ null を返す。
 */
export function authorizeInPopup(selectAccount: boolean, pick?: Pick): Promise<AccessToken> | null {
  cancelPrevious?.();
  const state = newState("popup");
  const popup = window.open(authUrl(state, selectAccount, undefined, pick), "_blank", "popup,width=520,height=680");
  if (!popup) return null;
  return new Promise<AccessToken>((resolve, reject) => {
    const channel = new BroadcastChannel(CHANNEL);
    const finish = () => {
      clearTimeout(timer);
      channel.close();
      cancelPrevious = null;
    };
    const fail = (code: OAuthErrorCode) => {
      finish();
      reject(new OAuthError(code));
    };
    const timer = setTimeout(() => fail("timeout"), POPUP_TIMEOUT_MS);
    cancelPrevious = () => fail("superseded");
    channel.onmessage = (e: MessageEvent<Response>) => {
      if (e.data.state !== state) return; // 自分が始めた認可の応答だけを受け取る
      channel.postMessage({ ack: state });
      if (!e.data.token) return fail(e.data.error ?? "failed");
      finish();
      resolve(e.data.token);
    };
  });
}

/** 画面全体を認可ページに移す。戻ったときはアプリが再起動し、consumeReturn が受け取る。 */
export function authorizeByRedirect(selectAccount: boolean, pick?: Pick): void {
  const state = newState("redirect");
  sessionStorage.setItem(STATE_KEY, state);
  location.assign(authUrl(state, selectAccount, undefined, pick));
}

/** 画面を出さない認可に移る。履歴に残さないよう、いまの画面と入れ替える。 */
export function authorizeSilently(account: string | undefined): void {
  const state = newState("silent");
  sessionStorage.setItem(STATE_KEY, state);
  location.replace(authUrl(state, false, account ? { account } : {}));
}

/** 移り始めた認可を取りやめる。応答が届いても使わない。 */
export function cancelSilent(): void {
  sessionStorage.removeItem(STATE_KEY);
  window.stop();
}

/** QR コードから開いた番号を、1度だけ受け取る。 */
export function takeOpened(): string | null {
  const value = sessionStorage.getItem(OPEN_KEY);
  sessionStorage.removeItem(OPEN_KEY);
  return value;
}
/** 開けなかった番号を、Google から戻ったあとに試すために残す */
export const keepOpened = (number: string) => sessionStorage.setItem(OPEN_KEY, number);
/** この画面で「はじめの QR」を開いていれば、その中身 */
export function labLink(): { id: string; key: string } | null {
  const [id, key] = (sessionStorage.getItem(LAB_KEY) ?? "").split(".");
  return id && key ? { id, key } : null;
}
export const forgetLab = () => sessionStorage.removeItem(LAB_KEY);
export const joining = () => sessionStorage.getItem(JOIN_KEY);
export const stopJoining = () => sessionStorage.removeItem(JOIN_KEY);
