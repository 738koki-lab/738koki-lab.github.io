import { FakeGoogle } from "../fake-google";
import { connect, expect, keepOpen, mockGoogle, nameInLedger, open, setName, test } from "./helpers";

test("つなぐと台帳ができ、1台で変えた設定がもう1台に出る", async ({ page, google, browser }) => {
  await connect(page);
  expect(google.api.files.size).toBe(3);
  await expect(page.getByRole("button", { name: /\d\d:\d\d に同期しました/ })).toBeVisible();
  await page.getByRole("button", { name: "設定" }).click();
  await setName(page, "〇〇大学の〇〇です。");
  await expect.poll(() => nameInLedger(google)).toBe("〇〇大学の〇〇です。");

  const context = await browser.newContext({ baseURL: "http://localhost:4173", locale: "ja-JP", serviceWorkers: "block" });
  await mockGoogle(context, google.api);
  const other = await context.newPage();
  await connect(other);
  await other.getByRole("button", { name: "設定" }).click();
  await expect(other.getByText("〇〇大学の〇〇です。")).toBeVisible();
  expect(google.api.files.size).toBe(3);
  await context.close();
});

test("機内モードで変えた設定は、つながったあとに送られる", async ({ page, context, google }) => {
  await connect(page);
  await page.getByRole("button", { name: "設定" }).click();
  await context.setOffline(true);
  await setName(page, "オフラインで入れた");
  await expect(page.getByRole("button", { name: "送信待ち 1件" })).toBeVisible();
  expect(nameInLedger(google)).toBeNull();
  await context.setOffline(false);
  await expect.poll(() => nameInLedger(google)).toBe("オフラインで入れた");
  await expect(page.getByRole("button", { name: /に同期しました/ })).toBeVisible();
});

test("1時間以上開いたままでも、自動でつなぎ直し、見ていた画面に戻る", async ({ page, google }) => {
  await page.clock.install();
  await connect(page);
  await page.getByRole("button", { name: "設定" }).click();
  await keepOpen(page);
  google.api.tokens = new Set(["token-2"]);
  await page.clock.runFor(61 * 60_000);
  await expect.poll(() => google.asked.filter((p) => p.get("prompt") === "none").length).toBe(1);
  expect(google.asked.at(-1)!.get("login_hint")).toBe("me@example.com");
  await expect(page.getByRole("heading", { name: "設定", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: /に同期しました/ })).toBeVisible();
});

test("自動のつなぎ直しに失敗したら、本人が押すまで繰り返さない", async ({ page, google }) => {
  await connect(page);
  google.silent = "error";
  await page.reload();
  const off = page.getByRole("button", { name: "つながっていません" });
  await expect(off).toBeVisible();
  const silent = () => google.asked.filter((p) => p.get("prompt") === "none").length;
  expect(silent()).toBe(1);
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(off).toBeVisible();
  expect(silent()).toBe(1);
  await off.click();
  await expect(page.getByRole("button", { name: /に同期しました/ })).toBeVisible();
});

test("入力の途中では、自動で移らず、離れる前に確かめる", async ({ page, google }) => {
  await page.clock.install();
  await connect(page);
  await page.getByRole("button", { name: "設定" }).click();
  await keepOpen(page);
  await page.getByRole("button", { name: "署名を変える" }).click();
  await page.getByLabel("署名").fill("書きかけ");
  google.api.tokens = new Set(["token-2"]);
  await page.clock.runFor(61 * 60_000);
  expect(google.asked.length).toBe(1);
  await page.getByRole("button", { name: "ホーム" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "やめる", exact: true }).click();
  await expect(page.getByLabel("署名")).toHaveValue("書きかけ");
});

test("許可しなければ、わけを出す", async ({ page, google }) => {
  google.deny = true;
  await open(page);
  await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
  await expect(page.getByRole("alert")).toContainText("許可されませんでした");
});

test("Sheets API が無効なら、準備の手順を案内する", async ({ page, google }) => {
  google.api.failures.push({ match: /spreadsheets/, status: 403, body: '{"error":{"status":"SERVICE_DISABLED"}}' });
  await open(page);
  await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
  await expect(page.getByRole("alert")).toContainText("有効になっていません");
  await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
  await expect(page.getByRole("heading", { name: "台帳につながりました" })).toBeVisible();
  expect(google.api.files.size).toBe(3);
});

test("台帳がごみ箱にあれば知らせ、戻せば続けられる", async ({ page, google }) => {
  await connect(page);
  const file = [...google.api.files.values()].find((f) => f.appProperties["labLedger"] === "stock")!;
  file.trashed = true;
  await page.reload();
  await expect(page.getByRole("heading", { name: "台帳が見つかりません" })).toBeVisible();
  file.trashed = false;
  await page.getByRole("button", { name: "もう一度探す" }).click();
  await expect(page.getByRole("heading", { name: "台帳につながりました" })).toBeVisible();
});

test("同じ台帳が2つあれば選んでもらう", async ({ page, google }) => {
  google.api.addFile("funds", "台帳A");
  google.api.addFile("funds", "台帳B");
  await open(page);
  await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
  await expect(page.getByRole("button", { name: "この台帳を使う" })).toBeDisabled();
  await page.getByRole("radio", { name: /台帳A/ }).check();
  await page.getByRole("button", { name: "この台帳を使う" }).click();
  await expect(page.getByRole("heading", { name: "台帳につながりました" })).toBeVisible();
  expect(google.api.sheet("funds", "設定")).toBeDefined();
});

test("読めない見出しを知らせ、接続をやめると写しが消える", async ({ page, google }) => {
  await connect(page);
  google.api.sheet("stock", "品目").rows[0]![1] = "なまえ";
  await page.reload();
  await page.getByRole("button", { name: "確認が必要です" }).click();
  await expect(page.getByText("見出し「品名」がありません")).toBeVisible();
  await page.getByRole("button", { name: "設定" }).click();
  await page.getByRole("button", { name: "接続をやめる" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "接続をやめる" }).click();
  await expect(page.getByRole("button", { name: "Google ドライブにつなぐ" })).toBeVisible();
  const left = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => (indexedDB.open("lab-ledger").onsuccess = (e) => done((e.target as IDBOpenDBRequest).result)));
    const keys = (n: string) => new Promise<unknown[]>((done) => (db.transaction(n).objectStore(n).getAllKeys().onsuccess = (e) => done((e.target as IDBRequest<unknown[]>).result)));
    return [await keys("kv"), await keys("ops")];
  });
  expect(left).toEqual([["halted", "lock", "session"], []]);
});

test("トークンは、端末にもアドレスにも残らない", async ({ page }) => {
  await connect(page);
  expect(page.url()).toBe("http://localhost:4173/");
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => (indexedDB.open("lab-ledger").onsuccess = (e) => done((e.target as IDBOpenDBRequest).result)));
    const all = await new Promise((done) => (db.transaction("kv").objectStore("kv").getAll().onsuccess = (e) => done((e.target as IDBRequest).result)));
    return JSON.stringify([all, { ...sessionStorage }, { ...localStorage }]);
  });
  expect(stored).not.toContain("token-1");
  expect(new FakeGoogle().tokens.has("token-1")).toBe(true);
});

test("ほかのサイトに埋め込まれたら、何も描かない", async ({ page }) => {
  await page.route("http://localhost:4173/frame", (r) => r.fulfill({ contentType: "text/html", body: '<link rel="icon" href="data:,"><iframe src="/"></iframe>' }));
  await page.goto("/frame");
  await page.waitForTimeout(1500);
  expect(await page.frames()[1]!.evaluate(() => document.getElementById("root")!.childElementCount)).toBe(0);
});
