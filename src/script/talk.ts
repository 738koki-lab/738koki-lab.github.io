/** 学生用の画面と、受け口のスクリプトの間でやりとりする形（仕様 10.3）。 */
/** 受け口の決まりが変わったら上げる。アプリは、古い受け口を見つけたら貼り直しを頼む */
export const SCRIPT_VERSION = 2;

export type Ask = { key: string; number: string } & (
  | { do: "ping" }
  | { do: "look" }
  | { do: "open"; name: string; op: string }
  | { do: "finish"; name: string; op: string }
  | { do: "take"; name: string; op: string }
  | { do: "use"; name: string; op: string; count: number }
  | { do: "request"; name: string; op: string; count: number; note: string }
  | { do: "undo"; name: string; op: string; target: string; was: Card["state"] }
);
interface Told {
  by: string;
  count: number;
  day: string;
}
/** 学生に見せるもの。単価、業者、注文日、研究費は入れない */
export interface Card {
  number: string;
  /** 試薬は「1本ずつ管理」、消耗品は「数だけ管理」 */
  kind: "試薬" | "消耗品";
  name: string;
  sub: string;
  unit: string;
  hazards: string[];
  sds: string;
  state: "未開封" | "開封中" | "使い切り" | "廃棄" | null;
  place: string;
  /** この1本の中身。数えない品目では null */
  inner: { left: number; full: number; unit: string } | null;
  /** 1本ずつ管理するものは未開封の数、数だけ管理するものは在庫 */
  left: number;
  /** 再発注する数の初期値 */
  count: number;
  requested: Told | null;
  ordered: Told | null;
}
export type Answer = { ok: true; card: Card } | { ok: true; version: number; notifying: boolean } | { ok: false; error: string; stale?: true };

/** ウェブアプリのアドレスから、デプロイの ID を取り出す */
export const deployId = (address: string): string | null => /^https:\/\/script\.google\.com\/(?:a\/(?:macros\/)?[\w.-]+\/)?(?:macros\/)?s\/([\w-]{20,200})\/exec\/?$/.exec(address.trim())?.[1] ?? null;

/** 受け口を呼ぶ。別の配信元なので、確かめの通信（プリフライト）が要らない形で送る */
export async function talk(id: string, ask: Ask): Promise<Answer> {
  const res = await fetch(`https://script.google.com/macros/s/${id}/exec`, { method: "POST", body: JSON.stringify(ask), credentials: "omit", signal: AbortSignal.timeout(45_000) });
  if (!res.ok) throw new Error(`応答 ${res.status}`);
  return (await res.json()) as Answer;
}
