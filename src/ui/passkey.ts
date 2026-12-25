/**
 * パスキー（Windows Hello、Face ID）で鍵を包む（仕様 6.7）。（セキュリティレビュー対象）
 * 認証の成否ではなく、PRF 拡張が返す秘密の値で鍵を開ける。画面を書き換えても、本人の認証なしには開かない。
 */
import { openWithPasskey, wrapWithPasskey, type PasskeyRecord } from "../core/lock";
import { dateJst } from "../core/time";

export const passkeyName = /iPhone/.test(navigator.userAgent) ? "Face ID" : /Windows/.test(navigator.userAgent) ? "Windows Hello" : "パスキー";
export const canUsePasskey = async (): Promise<boolean> =>
  !!(await globalThis.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.().catch(() => false));

/** unsupported: この端末のパスキーでは、鍵を作れない / cancelled: 本人がやめたか、時間切れ */
export class PasskeyError extends Error {
  constructor(readonly code: "unsupported" | "cancelled") {
    super(code);
  }
}
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
async function ask(job: Promise<Credential | null>): Promise<PublicKeyCredential> {
  const credential = await job.catch(() => null);
  if (!credential) throw new PasskeyError("cancelled");
  return credential as PublicKeyCredential;
}
async function secretOf(credentialId: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>): Promise<BufferSource> {
  const found = await ask(
    navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        allowCredentials: [{ type: "public-key", id: credentialId, transports: ["internal"] }],
        userVerification: "required",
        extensions: { prf: { eval: { first: salt } } },
      },
    }),
  );
  const secret = found.getClientExtensionResults().prf?.results?.first;
  if (!secret) throw new PasskeyError("unsupported");
  return secret;
}

/** この端末にパスキーを作り、鍵を包む。クリックの処理から呼ぶ。 */
export async function registerPasskey(raw: ArrayBuffer): Promise<PasskeyRecord> {
  const salt = random(32);
  const name = `ラボ台帳 ${dateJst(Date.now())}`;
  const made = await ask(
    navigator.credentials.create({
      publicKey: {
        challenge: random(32),
        rp: { name: "ラボ台帳" },
        user: { id: random(16), name, displayName: name }, // 同じ番号にすると、Safari とホーム画面のアプリで上書きし合う
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required", userVerification: "required" },
        extensions: { prf: { eval: { first: salt } } },
      },
    }),
  );
  const credentialId = new Uint8Array(made.rawId);
  const { prf } = made.getClientExtensionResults();
  if (!prf?.enabled && !prf?.results) throw new PasskeyError("unsupported");
  // 作ったときに値を返さない端末では、続けてもう一度認証する
  const secret = prf.results?.first ?? (await secretOf(credentialId, salt));
  return { credentialId, salt, ...(await wrapWithPasskey(raw, secret)) };
}
export async function openPasskey(record: PasskeyRecord): Promise<CryptoKey | null> {
  return openWithPasskey(record, await secretOf(record.credentialId, record.salt));
}
