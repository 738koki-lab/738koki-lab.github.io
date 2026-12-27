/** 学生用の受け口を、配るのと同じ文字列のまま動かす。Google Apps Script のサービスは模型につなぐ。 */
import vm from "node:vm";
// @ts-expect-error 型のない組み立て用のスクリプト
import { buildScript } from "../scripts/build-script.mjs";
import type { FakeGoogle } from "./fake-google";

export interface FakeScript {
  post(body: unknown): any;
  start(): void;
  tick(): void;
  mails: { to: string; subject: string; body: string }[];
  triggers: string[];
  now: number;
  mailFails: boolean;
}
let code: Promise<string> | null = null;
export async function fakeScript(api: FakeGoogle, ledger: string, now: number): Promise<FakeScript> {
  const source = ((await (code ??= buildScript() as Promise<string>)) as string).replace("__LEDGER_ID__", ledger).replace("__APP_URL__", "https://example.com/");
  const props: Record<string, string> = {};
  const call = (method: string, path: string, body?: unknown) => {
    const r = api.handle(method, `https://sheets.googleapis.com/v4/spreadsheets/${path}`, "Bearer token-1", JSON.stringify(body ?? ""));
    if (r.status !== 200) throw new Error(`API ${r.status} ${r.body}`);
    return JSON.parse(r.body);
  };
  const self: FakeScript = { mails: [], triggers: [], now, mailFails: false, post: (b) => JSON.parse(context.doPost({ postData: { contents: typeof b === "string" ? b : JSON.stringify(b) } })), start: () => context.start(), tick: () => context.notifyByMail() };
  const context: any = vm.createContext({
    console: { log() {}, error() {} },
    clock: () => self.now,
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t: string) => ({ setMimeType: () => t }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperties: () => ({ ...props }),
        setProperties: (p: Record<string, string>) => {
          for (const v of Object.values(p)) if (Buffer.byteLength(v) > 9 * 1024) throw new Error("長すぎる値"); // 本物の上限
          Object.assign(props, p);
        },
      }),
    },
    MailApp: {
      sendEmail: (m: FakeScript["mails"][number]) => {
        if (self.mailFails) throw new Error("送れない");
        self.mails.push(m);
      },
    },
    ScriptApp: {
      getProjectTriggers: () => self.triggers.map((t) => ({ getHandlerFunction: () => t })),
      deleteTrigger: (t: { getHandlerFunction(): string }) => (self.triggers = self.triggers.filter((x) => x !== t.getHandlerFunction())),
      newTrigger: (f: string) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => self.triggers.push(f) }) }) }),
    },
    Sheets: {
      Spreadsheets: {
        get: (id: string) => call("GET", id),
        batchUpdate: (body: unknown, id: string) => call("POST", `${id}:batchUpdate`, body),
        Values: { batchGet: (id: string, o: { ranges: string[] }) => call("GET", `${id}/values:batchGet?${o.ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&")}`) },
      },
    },
  });
  // 本物にあるか分からない新しい関数を外しておく。使っていれば、ここで分かる
  vm.runInContext("delete Map.groupBy; delete Object.groupBy; delete Array.prototype.at; delete String.prototype.at; delete String.prototype.replaceAll; delete Array.prototype.findLast; delete Array.prototype.toSorted; Date.now = () => clock();", context);
  vm.runInContext(source, context);
  return self;
}
