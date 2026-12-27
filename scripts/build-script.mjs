/** 学生用の受け口のスクリプトを、アプリと同じ関数から1つのファイルにまとめる。台帳の ID は、アプリがコピーするときに入れる。 */
import { mkdirSync, writeFileSync } from "node:fs";
import { build } from "vite";

const HEAD = `/**
 * ラボ台帳 学生用の受け口とメールの知らせ。
 * アプリの「設定」→「学生の記録とメール」からコピーしたもの。中身を直す必要はありません。
 * 読み書きするのは、下の LEDGER_ID の台帳（試薬と消耗品）だけです。
 */
const LEDGER_ID = "__LEDGER_ID__";
const APP_URL = "__APP_URL__";

/** はじめに1回だけ、これを選んで「実行」を押す */
function start() { ledger.begin(LEDGER_ID, APP_URL); }
/** 5分ごとに動く。依頼と発注をメールで知らせる */
function notifyByMail() { ledger.tell(LEDGER_ID, APP_URL); }
/** 学生の端末からの記録を受け取る */
function doPost(e) { return ledger.receive(LEDGER_ID, APP_URL, e); }
function doGet() { return ledger.hello(); }

// ここから下は、アプリと同じ台帳の決まり
`;
export async function buildScript() {
  const [out] = [await build({ configFile: false, logLevel: "error", publicDir: false, build: { write: false, minify: false, target: "es2019", lib: { entry: "src/script/main.ts", formats: ["iife"], name: "ledger", fileName: "script" } } })].flat();
  return HEAD + out.output[0].code;
}
if (process.argv[1]?.endsWith("build-script.mjs")) {
  mkdirSync("dist", { recursive: true });
  writeFileSync("dist/student-script.txt", await buildScript());
  console.log("受け口のスクリプト: dist/student-script.txt");
}
