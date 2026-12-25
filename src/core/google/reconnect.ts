/**
 * 自動のつなぎ直し（仕様 4.2）。画面を出さない認可（prompt=none）のために、画面全体を Google に移す。
 * 出発の前に「止めている」を保存し、トークンを受け取れたときだけ外す。失敗したら、本人が押すまで試みない。
 */
export const RECONNECT_INTERVAL_MS = 5 * 60_000;
export const IDLE_MS = 30_000;

export interface ReconnectConditions {
  linked: boolean;
  hasToken: boolean;
  halted: boolean;
  online: boolean;
  visible: boolean;
  /** 入力の途中か、ダイアログを開いている */
  held: boolean;
  /** 起動した直後か、隠れていた画面が表示に戻った直後 */
  justShown: boolean;
  lastTriedAt: number;
  lastTouchedAt: number;
  now: number;
}

export function shouldReconnect(c: ReconnectConditions): boolean {
  return (
    c.linked &&
    !c.hasToken &&
    !c.halted &&
    c.online &&
    c.visible &&
    !c.held &&
    (c.justShown || c.now - c.lastTouchedAt >= IDLE_MS) &&
    // 時計が戻されていたら試みてよい（halted が繰り返しを止める）
    !(c.now >= c.lastTriedAt && c.now - c.lastTriedAt < RECONNECT_INTERVAL_MS)
  );
}
