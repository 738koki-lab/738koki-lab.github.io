/**
 * アプリのロック（仕様 6.7）。
 *
 * 端末に残すものを、台帳ごとに1つの鍵で暗号化する。その鍵を、マスターパスワードから作った鍵で包み、
 * Google ドライブと端末の両方に置く。ほかの端末は、ドライブのものを同じパスワードで開いて始める。
 * 端末では、同じ鍵をパスキー（WebAuthn の PRF）でも包んでおける。
 * 開いている間の鍵は、取り出せない形で IndexedDB に置く。Google との行き来や、画面を開き直したときに
 * 毎回パスワードを求めないため。決めた時間さわらなければ捨てる。
 */
export interface LockRecord {
  /** 包んでいる鍵の番号。0.2.0 で端末ごとに決めたものにはない */
  id?: string;
  salt: Uint8Array<ArrayBuffer>;
  iterations: number;
  iv: Uint8Array<ArrayBuffer>;
  wrapped: ArrayBuffer;
  /** 何分さわらなければロックするか */
  minutes: number;
}
/** Google ドライブに置く形。ファイルの appProperties に入れるので、どれも短い文字にする */
export type MasterProps = Record<"key" | "salt" | "iterations" | "iv" | "wrapped", string>;
export interface PasskeyRecord {
  credentialId: Uint8Array<ArrayBuffer>;
  salt: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  wrapped: ArrayBuffer;
}
export interface Session {
  key: CryptoKey;
  touchedAt: number;
}
export interface Box {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}
export const MIN_LENGTH = 6;
export const MINUTES = [5, 15, 60, 480] as const;
export const DEFAULT_MINUTES = 15;
const ITERATIONS = 600_000;

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
async function wrappingKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const raw = new TextEncoder().encode(password.normalize("NFKC"));
  const base = await crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function wrap(raw: ArrayBuffer, password: string, minutes: number, iterations: number): Promise<LockRecord> {
  const [salt, iv] = [random(16), random(12)];
  const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await wrappingKey(password, salt, iterations), raw);
  return { salt, iterations, iv, wrapped, minutes };
}
async function unwrap(record: LockRecord, password: string): Promise<ArrayBuffer | null> {
  const key = await wrappingKey(password, record.salt, record.iterations);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv }, key, record.wrapped).catch(() => null);
}
const importKey = (raw: ArrayBuffer) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

/** raw は、パスキーで包むためだけに使う。すぐに手放すこと */
export interface Opened {
  raw: ArrayBuffer;
  key: CryptoKey;
}
export async function createLock(password: string, iterations = ITERATIONS): Promise<{ record: LockRecord; opened: Opened }> {
  const raw = random(32).buffer;
  const id = text(random(16));
  return { record: { id, ...(await wrap(raw, password, DEFAULT_MINUTES, iterations)) }, opened: { raw, key: await importKey(raw) } };
}
/** パスワードが違えば null */
export async function openLock(record: LockRecord, password: string): Promise<Opened | null> {
  const raw = await unwrap(record, password);
  return raw && { raw, key: await importKey(raw) };
}
/** 中身の鍵は変えずに、包み直す。いまのパスワードが違えば null */
export async function changePassword(record: LockRecord, current: string, next: string): Promise<LockRecord | null> {
  const raw = await unwrap(record, current);
  return raw && { ...(record.id ? { id: record.id } : {}), ...(await wrap(raw, next, record.minutes, ITERATIONS)) };
}

const text = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
export const toProps = (r: LockRecord): MasterProps => ({ key: r.id!, salt: text(r.salt), iterations: String(r.iterations), iv: text(r.iv), wrapped: text(r.wrapped) });
/** 読めない内容なら null */
export function fromProps(p: Partial<MasterProps>, minutes: number): LockRecord | null {
  try {
    const iterations = Number(p.iterations);
    if (!p.key || !p.salt || !p.iv || !p.wrapped || !(iterations > 0 && iterations <= 10_000_000)) return null;
    return { id: p.key, salt: bytes(p.salt), iterations, iv: bytes(p.iv), wrapped: bytes(p.wrapped).buffer, minutes };
  } catch {
    return null;
  }
}

/** パスキーが返す32バイトから、包むための鍵を作る。 */
async function passkeyKey(secret: BufferSource): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  const info = new TextEncoder().encode("lab-ledger passkey");
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function wrapWithPasskey(raw: ArrayBuffer, secret: BufferSource): Promise<Pick<PasskeyRecord, "iv" | "wrapped">> {
  const iv = random(12);
  return { iv, wrapped: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await passkeyKey(secret), raw) };
}
export async function openWithPasskey(record: Pick<PasskeyRecord, "iv" | "wrapped">, secret: BufferSource): Promise<CryptoKey | null> {
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv }, await passkeyKey(secret), record.wrapped).catch(() => null);
  return raw && importKey(raw);
}

export async function seal(key: CryptoKey, value: unknown): Promise<Box> {
  const iv = random(12);
  return { iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value))) };
}
export async function unseal<T>(key: CryptoKey, box: Box): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv }, key, box.data))) as T;
}

/** 時計が戻されていても、ロックする側に倒す。 */
export const expired = (touchedAt: number, minutes: number, now: number): boolean =>
  now - touchedAt >= minutes * 60_000 || touchedAt - now > 60_000;
