import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { FakeGoogle } from "../fake-google";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
export interface Google {
  api: FakeGoogle;
  asked: URLSearchParams[];
  /** prompt=none への答え方 */
  silent: "token" | "error" | "hang";
  deny: boolean;
}
/** Google の認可画面と API を、この文脈の中だけで置き換える。 */
export async function mockGoogle(context: BrowserContext, api = new FakeGoogle()): Promise<Google> {
  const google: Google = { api, asked: [], silent: "token", deny: false };
  await context.route("https://accounts.google.com/**", (route) => {
    const p = new URL(route.request().url()).searchParams;
    google.asked.push(p);
    const none = p.get("prompt") === "none";
    if (none && google.silent === "hang") return;
    const state = encodeURIComponent(p.get("state") ?? "");
    const picked = p.get("trigger_onepick") ? `&picked_file_ids=${api.pick(p.get("file_ids") ?? "").join(",")}` : "";
    const answer = google.deny
      ? `error=access_denied&state=${state}`
      : none && google.silent === "error"
        ? `error=interaction_required&state=${state}`
        : `state=${state}&access_token=${[...api.tokens][0]}&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(SCOPE)}${picked}`;
    return route.fulfill({
      contentType: "text/html",
      body: `<link rel="icon" href="data:,"><script>location.replace("http://localhost:4173/#${answer}")</script>`,
    });
  });
  await context.route(/^https:\/\/(www|sheets)\.googleapis\.com\//, async (route) => {
    const r = route.request();
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    let reply;
    try {
      reply = api.handle(r.method(), r.url(), r.headers()["authorization"] ?? null, r.postData() ?? "");
    } catch {
      return route.abort();
    }
    await route.fulfill({ status: reply.status, headers: cors, contentType: "application/json", body: reply.body });
  });
  return google;
}

/** 画面のエラー、CSP 違反、想定外の通信が1つでもあれば失敗させる。 */
export const test = base.extend<{ problems: string[]; google: Google }>({
  /** 本物の Google には決してつながないよう、いつも置き換える */
  google: [async ({ context }, use) => use(await mockGoogle(context)), { auto: true }],
  problems: [
    async ({ context }, use) => {
      const problems: string[] = [];
      const watch = (page: Page) => {
        page.on("pageerror", (e) => problems.push(e.message));
        page.on("console", (m) => {
          if (/Service Worker registration blocked|Failed to load resource/.test(m.text())) return;
          // WebKit が、Google のページへの特別な扱いを知らせるもの。アプリの問題ではない
          if (/^https:\/\/accounts\.google\.com\/\S* has active WebKit quirks: /.test(m.text())) return;
          if (m.type() === "error" || m.type() === "warning") problems.push(m.text());
        });
        page.on("request", (r) => {
          if (!/^(http:\/\/localhost:4173|blob:|data:|https:\/\/(accounts\.google|script\.google|(www|sheets)\.googleapis)\.com\/)/.test(r.url()))
            problems.push(`外部への通信: ${r.url()}`);
        });
      };
      context.on("page", watch);
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const PASSWORD = "ためし1234";
/** はじめての端末で、つないでマスターパスワードを決めるか、入れる */
export async function open(page: Page, password = PASSWORD): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
  await page.getByLabel("マスターパスワード").fill(password);
  const again = page.getByLabel("もう一度");
  if (await again.isVisible()) await again.fill(password);
  await page.getByRole("button", { name: /このパスワードにする|進む/ }).click();
}
/** 長く開いたままにする場面で、先にロックしないようにする */
export const keepOpen = (page: Page) => page.getByLabel("さわらないときにロックするまで").selectOption("480");

export async function connect(page: Page): Promise<void> {
  await open(page);
  await expect(page.getByRole("heading", { name: "まだ研究費がありません" })).toBeVisible();
}
export async function setName(page: Page, value: string): Promise<void> {
  await page.getByRole("button", { name: "名乗りを変える" }).click();
  await page.getByLabel("名乗り").fill(value);
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText(value)).toBeVisible();
}
export const nameInLedger = (g: Google) => g.api.records("funds", "設定").find((r) => r["キー"] === "メール_名乗り")!["値"];
