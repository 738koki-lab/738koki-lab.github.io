import type { Browser, Page } from "@playwright/test";
import type { FakeGoogle } from "../fake-google";
import { NOW } from "../fixtures/stage2";
import { seed } from "../fixtures/stage5";
import { connect, expect, mockGoogle, PASSWORD, test, type Google } from "./helpers";

const main = (page: Page) => page.getByRole("navigation", { name: "メイン" });
const live = (g: FakeGoogle, ledger: string, sheet: string) => g.records(ledger, sheet).filter((r) => !r["削除日時"]);
const go = (page: Page, name: string) => main(page).getByRole("button", { name }).click();
async function owner(page: Page, google: Google): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await connect(page);
  await page.waitForLoadState("networkidle");
  seed(google.api);
  await page.reload();
  await expect(page.getByText("基盤B").first()).toBeVisible();
}
async function share(page: Page, address: string): Promise<void> {
  await go(page, "設定");
  await page.getByLabel("共有する人の Google アカウント").fill(address);
  await page.getByRole("button", { name: "試薬の台帳を共有する" }).click();
  await expect(page.getByRole("dialog")).toContainText("単価、業者、注文日、メモも見えます");
  await page.getByRole("dialog").getByRole("button", { name: "共有する" }).click();
  await expect(page.getByRole("button", { name: `${address}の共有をやめる` })).toBeVisible();
}
/** 招待のリンクから使い始める */
async function join(browser: Browser, host: FakeGoogle, address: string, size: { width: number; height: number }) {
  const api = host.guest(address);
  const context = await browser.newContext({ viewport: size, serviceWorkers: "block" });
  const google = await mockGoogle(context, api);
  const page = await context.newPage();
  await page.clock.setFixedTime(NOW);
  await page.goto(/\/#join=\S+/.exec(host.mails.findLast((m) => m.to === address)!.text)![0]);
  await expect(page.getByText("試薬の台帳が共有されています。")).toBeVisible();
  await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
  await page.getByLabel("マスターパスワード").fill(PASSWORD);
  await page.getByLabel("もう一度").fill(PASSWORD);
  await page.getByRole("button", { name: "このパスワードにする" }).click();
  await page.getByRole("button", { name: "Google の画面で台帳を選ぶ" }).click();
  await page.getByRole("button", { name: "この台帳を使う" }).click();
  await expect(page.getByRole("heading", { name: "まだ研究費がありません" })).toBeVisible();
  return { api, context, page, google };
}
const again = async (page: Page, minutes: number) => {
  await page.clock.setFixedTime(NOW.getTime() + minutes * 60_000);
  await page.goto("about:blank");
  await page.goto("/");
  await page.waitForLoadState("networkidle");
};

test("招待した相手は、研究費を見ずに同じ試薬を使え、依頼と発注は2人に知らせる", async ({ page, google, browser }, info) => {
  test.setTimeout(90_000);
  await owner(page, google);
  await share(page, "partner@example.com");
  await page.getByRole("button", { name: "自分の名前を変える" }).click();
  await page.getByLabel("記録に残す自分の名前").fill("持ち主");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("持ち主")).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings.png"), fullPage: true });
  const b = await join(browser, google.api, "partner@example.com", { width: 1440, height: 900 });
  const p = b.page;
  const invite = b.google.asked.find((a) => a.get("trigger_onepick"))!;
  expect(Object.fromEntries(invite)).toMatchObject({ prompt: "consent", response_type: "token", scope: "https://www.googleapis.com/auth/drive.file" });
  // 相手には、研究費の名前がどこにも出ない
  const names = live(google.api, "funds", "研究費").map((r) => String(r["名前"]));
  for (const name of ["ホーム", "研究費", "購入・支出", "購入候補", "再発注", "試薬", "消耗品", "備品", "設定"]) {
    await go(p, name);
    const text = await p.locator("body").innerText();
    expect(names.filter((n) => text.includes(n)), name).toEqual([]);
  }
  await expect(p.getByText("me@example.com から共有されています")).toBeVisible();
  await p.getByRole("button", { name: "自分の名前を変える" }).click();
  await p.getByLabel("記録に残す自分の名前").fill("相手");
  await p.getByRole("button", { name: "保存する" }).click();
  await go(p, "ホーム");
  await expect(p.getByRole("region", { name: "お知らせ" })).toContainText("持ち主が再発注を依頼しました");
  await p.screenshot({ path: info.outputPath("partner-home.png"), fullPage: true });

  // 相手が使い切って依頼 → 持ち主に知らせる
  await go(p, "試薬");
  await p.getByRole("row", { name: /R26-0042/ }).getByRole("button").click();
  await p.getByRole("button", { name: "使い切りを記録する" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "再発注を依頼する" }).click();
  await expect.poll(() => live(google.api, "stock", "再発注の依頼").length).toBe(2);
  expect(live(google.api, "stock", "試薬").find((r) => r["管理番号"] === "R26-0042")).toMatchObject({ 使い切った人: "相手" });
  await again(page, 6);
  const mine = page.getByRole("region", { name: "お知らせ" });
  await expect(mine).toContainText("KOD One PCR Master Mix");
  await expect(mine).toContainText("相手が再発注を依頼しました");
  await expect(mine).not.toContainText("EcoRI"); // 自分が出した依頼は出さない
  await page.screenshot({ path: info.outputPath("home.png"), fullPage: true });
  await mine.getByRole("button", { name: "確かめた" }).click();
  await expect(mine).toHaveCount(0);

  // 相手が、研究費を使わずに発注 → 2人に知らせる
  await go(p, "再発注");
  await p.screenshot({ path: info.outputPath("partner-reorder.png"), fullPage: true });
  await p.getByRole("button", { name: "発注済みにする" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "発注済みにする" }).click();
  await expect.poll(() => live(google.api, "stock", "再発注の依頼").filter((r) => r["状態"] === "発注済み" && r["発注した人"] === "相手").length).toBe(2);
  await go(p, "ホーム");
  await expect(p.getByRole("region", { name: "お知らせ" })).toContainText("相手が発注しました");
  await again(page, 12);
  await expect(page.getByRole("region", { name: "お知らせ" })).toContainText("相手が発注しました");
  await expect(page.getByText("再発注の依頼はありません")).toBeVisible();

  // 届いた → 相手が買ったものとして、番号が続きになる
  await go(p, "試薬");
  await p.getByRole("button", { name: "届いた品を登録する" }).click();
  await p.screenshot({ path: info.outputPath("partner-receive.png"), fullPage: true });
  await p.getByRole("button", { name: "KOD One PCR Master Mixが届いた" }).click();
  await p.getByRole("button", { name: "登録してラベルへ" }).click();
  await expect.poll(() => live(google.api, "stock", "試薬").filter((r) => r["買った人"] === "相手").map((r) => r["管理番号"])).toEqual(["R26-0050", "R26-0051"]);
  await go(p, "試薬");
  await p.getByRole("button", { name: "届いた品を登録する" }).click();
  await expect(p.getByRole("button", { name: "KOD One PCR Master Mixが届いた" })).toHaveCount(0);

  // 持ち主が、依頼なしで注文しても、相手に分かる
  await go(page, "購入・支出");
  await page.getByRole("button", { name: "支出を記録" }).first().click();
  await page.getByRole("button", { name: "過去の注文から選ぶ" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /フィルター付きチップ/ }).click();
  await page.getByLabel("金額（税込）").fill("4200");
  await page.getByRole("button", { name: "記録する", exact: true }).click();
  await expect.poll(() => live(google.api, "stock", "再発注の依頼").filter((r) => r["発注した人"] === "持ち主").length).toBe(1);

  // 共有をやめると、相手は開けない
  await go(page, "設定");
  await page.getByRole("button", { name: "partner@example.comの共有をやめる" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "共有をやめる" }).click();
  await expect(page.getByRole("button", { name: "partner@example.comの共有をやめる" })).toHaveCount(0);
  await again(p, 14);
  await expect(p.getByRole("heading", { name: "台帳が見つかりません" })).toBeVisible();
  await b.context.close();
});

test("研究費の台帳まで共有していたら知らせる", async ({ page, google }) => {
  await owner(page, google);
  [...google.api.files.values()].find((f) => f.appProperties["labLedger"] === "funds")!.people!.push({ id: "p9", type: "user", role: "reader", emailAddress: "someone@example.com" });
  await go(page, "設定");
  await expect(page.getByRole("alert")).toContainText("someone@example.com に見える状態です");
  await expect(page.getByText("研究費の記録があるアカウントでは、共用にできません")).toBeVisible();
});

test("共用の端末は、名前を選んで記録するだけ。戻すにはパスワードが要る", async ({ page, google, browser }, info) => {
  test.setTimeout(90_000);
  await owner(page, google);
  await share(page, "lab@example.com");
  await page.getByLabel("記録する人の名前を足す").fill("学生A");
  await page.getByRole("button", { name: "足す", exact: true }).click();
  await expect(page.getByRole("button", { name: "学生Aを外す" })).toBeVisible();
  const b = await join(browser, google.api, "lab@example.com", { width: 390, height: 844 });
  const t = b.page;
  await t.getByRole("button", { name: "メニュー" }).click();
  await t.getByRole("main").getByRole("button", { name: "設定" }).click();
  await t.getByRole("button", { name: "共用の端末にする" }).click();
  await t.getByRole("dialog").getByRole("button", { name: "共用にする" }).click();
  await expect(t.getByRole("button", { name: "ラベルを読み取る" })).toBeVisible();
  await expect(main(t)).toHaveCount(0);
  const check = async (name: string) => {
    await t.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
    expect(await t.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
    expect(await t.evaluate(() => [...document.querySelectorAll("button, a, input:not([type=radio]), label:has([type=radio])")].filter((e) => (e as HTMLElement).offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent)), name).toEqual([]);
  };
  await check("shared-home");
  // ラベルを読んで開いたとき。8時間たってもロックしない
  await t.clock.setFixedTime(NOW.getTime() + 9 * 3_600_000);
  await t.goto("about:blank");
  await t.goto("/#R26-0049");
  await expect(t.getByRole("heading", { name: "脱イオンホルムアミド" })).toBeVisible();
  const open = t.getByRole("button", { name: "開封を記録する" });
  await expect(open).toBeDisabled();
  await check("shared-card");
  await expect(t.getByRole("button", { name: /ごみ箱|直す|印刷/ })).toHaveCount(0);
  await t.getByRole("radio", { name: "学生A" }).check();
  await open.click();
  const row = () => live(google.api, "stock", "試薬").find((r) => r["管理番号"] === "R26-0049")!;
  await expect.poll(() => row()["開封した人"]).toBe("学生A");
  // 別の人が、名前を足して使い切る
  await t.getByRole("button", { name: "名前を足す" }).click();
  await t.getByLabel("名前", { exact: true }).fill("学生B");
  await t.getByRole("button", { name: "足す", exact: true }).click();
  await expect(t.getByRole("radio", { name: "学生B" })).toBeChecked();
  await t.getByRole("button", { name: "使い切りを記録する" }).click();
  await t.getByRole("dialog").getByRole("button", { name: "再発注を依頼する" }).click();
  await expect.poll(() => row()["使い切った人"]).toBe("学生B");
  await expect.poll(() => live(google.api, "stock", "再発注の依頼").at(-1)).toMatchObject({ 依頼者: "学生B", 状態: "依頼中" });
  // 3分さわらなければ、名前を選び直す
  await t.clock.setFixedTime(NOW.getTime() + 9 * 3_600_000 + 6 * 60_000);
  await t.goto("about:blank");
  await t.goto("/#C-0005");
  await expect(t.getByRole("button", { name: "1つ取り出した" })).toBeDisabled();
  await t.getByRole("radio", { name: "学生A" }).check();
  await t.getByRole("button", { name: "1つ取り出した" }).click();
  await expect.poll(() => live(google.api, "stock", "消耗品の出入り").at(-1)).toMatchObject({ 増減: -1, 記録した人: "学生A" });
  await check("shared-supply");
  // 持ち主に知らせ、だれの記録かが見える
  await again(page, 12);
  await expect(page.getByRole("region", { name: "お知らせ" })).toContainText("学生Bが再発注を依頼しました");
  // 元に戻す
  await t.goto("about:blank");
  await t.goto("/");
  await t.getByRole("button", { name: "共用をやめる" }).click();
  await t.getByLabel(/マスターパスワード/).fill("ちがう1234");
  await t.getByRole("button", { name: "やめる", exact: true }).click();
  await expect(t.getByText("パスワードが違います。")).toBeVisible();
  await t.getByLabel(/マスターパスワード/).fill(PASSWORD);
  await t.getByRole("button", { name: "やめる", exact: true }).click();
  await expect(t.getByRole("button", { name: "メニュー" })).toBeVisible();
  await b.context.close();
});
