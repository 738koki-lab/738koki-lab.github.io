/** Google の API への通信。エラーを、画面での扱いごとに分ける（仕様 4.4）。 */
import type { AccessToken } from "./oauth";

const TIMEOUT_MS = 60_000;
/**
 * auth: つなぎ直しが要る / missing: 台帳がないか見えない / api-off: API が有効になっていない
 * retry: 待てば直る見込み / refused: 待っても直らない
 */
export type ApiErrorCode = "auth" | "missing" | "api-off" | "retry" | "refused";
export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly detail = "",
  ) {
    super(code);
    this.name = "ApiError";
  }
}

export type Request = <T>(url: string, init?: { method?: string; body?: unknown }) => Promise<T>;

export function createRequest(token: () => AccessToken | null, expired: () => void): Request {
  return async <T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const access = token();
    if (!access) throw new ApiError("auth");
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${access.value}`,
          ...(init.body === undefined ? {} : { "Content-Type": "application/json; charset=UTF-8" }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      text = await res.text();
      if (res.ok) return (text ? JSON.parse(text) : {}) as T;
    } catch {
      throw new ApiError("retry"); // オフライン、時間切れ、途中で切れた応答
    }
    if (status === 401) {
      expired();
      throw new ApiError("auth");
    }
    if (status === 404) throw new ApiError("missing");
    if (status === 429 || status >= 500 || /rateLimitExceeded|RESOURCE_EXHAUSTED/i.test(text)) throw new ApiError("retry");
    if (status === 403 && /SERVICE_DISABLED|accessNotConfigured/i.test(text)) throw new ApiError("api-off");
    throw new ApiError("refused", `${status} ${messageOf(text)}`.trim());
  };
}

function messageOf(text: string): string {
  try {
    return String((JSON.parse(text) as { error?: { message?: unknown } }).error?.message ?? "").slice(0, 200);
  } catch {
    return "";
  }
}
