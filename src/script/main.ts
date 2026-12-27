/** 受け口のスクリプトの入り口。Google Apps Script のサービスにつなぐ（仕様 10.3）。 */
import "./shim";
import type { Grid, SheetInfo } from "../core/google/sheets";
import { answer, notify, type Env } from "./answer";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const Sheets: any, LockService: any, MailApp: any, PropertiesService: any, ScriptApp: any, ContentService: any;

const EVERY_MINUTES = 5;
const TOLD = "told";
const CHUNK = 200;

function envOf(id: string, appUrl: string): Env {
  const props = () => PropertiesService.getScriptProperties();
  return {
    appUrl,
    now: () => Date.now(),
    read(titles) {
      const got = Sheets.Spreadsheets.Values.batchGet(id, { ranges: titles.map((t) => `'${t}'`), majorDimension: "ROWS", valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" });
      return Object.fromEntries(titles.map((t, i) => [t, (got.valueRanges?.[i]?.values ?? []) as Grid]));
    },
    info: () => (Sheets.Spreadsheets.get(id, { fields: "sheets.properties" }).sheets as { properties: SheetInfo }[]).map(({ properties: p }) => ({ title: p.title, sheetId: p.sheetId ?? 0 })),
    update: (requests) => void Sheets.Spreadsheets.batchUpdate({ requests }, id),
    mail: (to, subject, body) => void MailApp.sendEmail({ to: to.join(","), subject, body, name: "ラボ台帳" }),
    told: {
      get() {
        const all = props().getProperties() as Record<string, string>;
        if (all[TOLD] === undefined) return null;
        return Array.from({ length: Number(all[TOLD]) }, (_, i) => all[`${TOLD}${i}`] ?? "").flatMap((v) => v.split("\n").filter(Boolean));
      },
      set(ids) {
        // 1つの値に入る大きさに上限があるので、分けて控える
        const parts: Record<string, string> = {};
        for (let i = 0; i * CHUNK < ids.length; i++) parts[`${TOLD}${i}`] = ids.slice(i * CHUNK, (i + 1) * CHUNK).join("\n");
        props().setProperties({ ...parts, [TOLD]: String(Object.keys(parts).length) });
      },
    },
  };
}
/** 同時に呼ばれても、1つずつ進める */
function alone<T>(work: () => T): T {
  const lock = LockService.getScriptLock();
  lock.waitLock(25_000);
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}
const reply = (value: unknown) => ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);

export function receive(id: string, appUrl: string, e: { postData?: { contents?: string } }) {
  try {
    return reply(alone(() => answer(envOf(id, appUrl), e?.postData?.contents ?? "")));
  } catch (error) {
    console.error(error);
    return reply({ ok: false, error: "記録できませんでした。少し待って、もう一度押してください" });
  }
}
export const hello = () => ContentService.createTextOutput("ラボ台帳の学生用の受け口は動いています。このアドレスを、アプリの設定に貼ってください。");
export function tell(id: string, appUrl: string): void {
  alone(() => notify(envOf(id, appUrl)));
}
/** はじめに1回だけ、手で動かす。許可を求め、時間ごとの知らせを始める */
export function begin(id: string, appUrl: string): void {
  for (const t of ScriptApp.getProjectTriggers()) if (t.getHandlerFunction() === "notifyByMail") ScriptApp.deleteTrigger(t);
  tell(id, appUrl);
  ScriptApp.newTrigger("notifyByMail").timeBased().everyMinutes(EVERY_MINUTES).create();
  console.log("準備ができました。次は「デプロイ」→「新しいデプロイ」です。");
}
