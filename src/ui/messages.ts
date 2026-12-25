import type { ApiErrorCode } from "../core/google/http";
import type { OAuthErrorCode } from "../core/google/oauth";
import type { Problem } from "../core/sync/model";

export const AUTH_MESSAGES: Record<OAuthErrorCode, string> = {
  superseded: "",
  denied: "Google の画面で許可されませんでした。もう一度つないでください。",
  scope: "Google ドライブの許可が外れています。もう一度つなぎ、Google ドライブの項目に印を付けてください。",
  state: "応答を確かめられませんでした。もう一度つないでください。",
  timeout: "時間が過ぎました。もう一度つないでください。",
  failed: "Google につなげませんでした。もう一度つないでください。",
};
export const API_MESSAGES: Record<ApiErrorCode | "storage", string> = {
  auth: "つながりが切れました。つなぎ直すと、続きから送ります。",
  missing: "台帳が見つかりません。",
  "api-off": "Google Drive API か Google Sheets API が有効になっていません。「準備の手順」の2の2を確かめてください。",
  retry: "Google に届きませんでした。記録はこの端末に残っていて、次につながったときに送ります。",
  refused: "Google に断られました。しばらくしてもう一度試してください。",
  storage: "この端末に保存できませんでした。端末の空き容量と、プライベートブラウズになっていないかを確かめてください。",
};
export function problemText(p: Problem): string {
  const where = `「${p.sheet}」${p.row ? `の${p.row}行目` : ""}`;
  if (p.kind === "header-missing") return `${where}に、見出し「${p.column}」がありません。このシートには書き込みません。`;
  if (p.kind === "header-duplicate") return `${where}に、見出し「${p.column}」が2つあります。このシートには書き込みません。`;
  if (p.kind === "duplicate") return `${where}の ID が、上の行と同じです。この行は使いません。`;
  if (p.kind === "id") return `${where}に「${p.column}」がありません。この行は使いません。`;
  return `${where}の「${p.column}」を読めません。`;
}
