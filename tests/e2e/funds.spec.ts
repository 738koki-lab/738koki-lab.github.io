import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import vectors from "../../docs/test-vectors.json" with { type: "json" };
import { NOW, seed } from "../fixtures/stage2";
import { connect, expect, test, type Google } from "./helpers";

const narrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 900;
async function start(page: Page, google: Google, colorScheme: "light" | "dark" = "light") {
  await page.emulateMedia({ colorScheme });
  await page.clock.setFixedTime(NOW);
  await connect(page);
  await page.waitForLoadState("networkidle");
  seed(google.api);
  await page.reload();
  await expect(page.getByText("基盤B").first()).toBeVisible();
}
const menu = async (page: Page, name: string) => {
  if (!narrow(page)) return page.getByRole("navigation", { name: "メイン" }).getByRole("button", { name }).click();
  await page.getByRole("navigation", { name: "メイン" }).getByRole("button", { name: "ホーム" }).click();
  await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("main").getByRole("button", { name }).click();
};
const rows = (g: Google, sheet = "購入・支出") => g.api.records("funds", sheet).filter((r) => !r["削除日時"]);
const find = (g: Google, name: string) => rows(g).find((r) => r["品名"] === name);

test("5つの研究費の数字が、計算例と同じになる", async ({ page, google }) => {
  test.skip(narrow(page), "PC の形だけ");
  await start(page, google);
  for (const f of vectors.使える額.研究費) await expect(page.getByRole("row", { name: new RegExp(f.研究費) })).toContainText(f.使える額.toLocaleString("en-US"));
  await expect(page.getByRole("row", { name: /合計/ })).toContainText("3,425,670");
  await expect(page.getByText("1,016,650")).toBeVisible();
  await expect(page.getByText("学変A公募、基盤A分担、校費の3件です。")).toBeVisible();
  const todo = page.getByRole("button", { name: /立替払いを申請する/ });
  await expect(todo).toHaveCount(2);
  await expect(todo.first()).toContainText("あと2日");
  await menu(page, "研究費");
  await expect(page.getByText("4,047,600").first()).toBeVisible();
  await expect(page.getByText("繰越 247,600 を含む")).toBeVisible();
  await expect(page.getByText("どの費目も計画の中に収まっています。")).toBeVisible();
  await expect(page.getByText("1費目につき 7,000,000円まで承認なし")).toBeVisible();
  await expect(page.getByText(/このほかに、アプリを始める前の使用分が/)).toBeVisible();
});

test("研究費を追加し、支出を記録し、日付を入れ、絞り込み、書き出す", async ({ page, google }, info) => {
  test.skip(narrow(page), "PC の形だけ");
  await page.clock.setFixedTime(NOW);
  await connect(page);
  await page.getByRole("button", { name: "研究費を追加する" }).click();
  await page.getByRole("button", { name: "追加する" }).click();
  await expect(page.getByText("名前を入れてください。")).toBeVisible();
  await page.getByLabel("名前", { exact: true }).fill("基盤C");
  await page.getByLabel("使える期間のおわり").fill("2029-03-31");
  await page.getByLabel("計画 2026年度 物品費").fill("１，０００，０００");
  await page.getByLabel("計画 2027年度 旅費").fill("300000");
  await page.getByLabel("計画 2026年度 旅費").fill("約5");
  await page.getByRole("button", { name: "追加する" }).click();
  await expect(page.getByRole("alert")).toContainText("金額として読めない");
  await page.getByLabel("計画 2026年度 旅費").fill("200000");
  await expect(page.getByText("1,500,000").first()).toBeVisible();
  await page.getByText("これまでに使った額", { exact: true }).click();
  await page.getByLabel("これまでに使った額 2026年度 物品費").fill("100000");
  await page.getByRole("button", { name: "追加する" }).click();
  await expect(page.getByRole("heading", { name: "基盤C" })).toBeVisible();
  await expect(page.getByText("1,100,000").first()).toBeVisible();
  await expect.poll(() => rows(google, "配分").length).toBe(3);

  await page.keyboard.press("n");
  await expect(page.getByRole("heading", { name: "支出を記録" })).toBeVisible();
  await page.getByLabel("品名").fill("ラベル");
  await page.getByLabel("業者").fill("Amazon");
  await page.getByLabel("数", { exact: true }).fill("3");
  await page.getByLabel("単価（税込）").fill("2900");
  await expect(page.getByLabel("金額（税込）")).toHaveValue("8,700");
  await page.getByRole("radio", { name: "法人カード" }).check();
  await expect(page.getByText("領収書と請求書は 届いてから14日以内に")).toBeVisible();
  await page.getByLabel("使った日").fill("2027-02-10");
  await expect(page.getByText("2月と3月は、法人カードを使えません")).toBeVisible();
  await expect(page.getByRole("button", { name: "それでも記録する" })).toBeVisible();
  await page.getByLabel("使った日").fill("2026-12-22");
  await expect(page.getByRole("complementary", { name: "記録したあと" })).toContainText("1,091,300");
  await page.getByRole("button", { name: "記録する", exact: true }).click();
  await expect.poll(() => find(google, "ラベル")).toMatchObject({ 金額: 8700, 数: 3, 単価: 2900, 年度: 2026, 品物: "はい", 支払い方法: "法人カード", 版: 1 });

  await menu(page, "購入・支出");
  await page.getByRole("button", { name: "ラベル", exact: true }).click();
  const detail = page.getByRole("complementary", { name: "支出の記録" });
  await detail.getByRole("button", { name: "届いた" }).click();
  await detail.getByLabel("納品の日付").fill("2027-04-02");
  await detail.getByRole("button", { name: "届いた" }).click();
  await expect(page.getByRole("dialog")).toContainText("どちらの年度に数えますか");
  await page.getByRole("button", { name: "2026年度のまま" }).click();
  await expect(detail.getByText("書類 4/16まで")).toBeVisible();
  await detail.getByRole("button", { name: "納品の日付を直す" }).click();
  await detail.getByLabel("納品の日付").fill("2026-12-24");
  await detail.getByRole("button", { name: "保存する" }).click();
  await detail.getByRole("button", { name: "検収を受けた" }).click();
  await detail.getByRole("button", { name: "検収を受けた" }).click();
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(page.getByText("1/7まで").first()).toBeVisible();
  await page.getByRole("button", { name: "提出した" }).click();
  await page.getByRole("button", { name: "今日の日付で記録する" }).click();
  await expect.poll(() => find(google, "ラベル")).toMatchObject({ 納品日: "2026-12-24", 検収日: "2026-12-24", 領収書の提出日: "2026-12-24", 請求書の提出日: "2026-12-24", 年度: 2026 });
  await expect(page.getByRole("row", { name: /ラベル/ })).toContainText("完了");

  await page.getByLabel("状態").selectOption("発注中");
  await expect(page.getByText("当てはまる支出はありません。")).toBeVisible();
  await page.getByLabel("状態").selectOption("すべて");
  await page.getByRole("button", { name: "Excel・CSV に書き出す" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("ラボ台帳_購入支出_2026-12-24.xlsx");
  const path = info.outputPath("out.xlsx");
  await file.saveAs(path);
  expect(readFileSync(path).subarray(0, 2).toString()).toBe("PK");
});

test("過去の注文から写し、使える額を超えると知らせ、書きかけは確かめてから離れる", async ({ page, google }) => {
  test.skip(narrow(page), "PC の形だけ");
  await start(page, google);
  await page.getByRole("button", { name: "支出を記録" }).click();
  await page.getByRole("button", { name: "過去の注文から選ぶ" }).click();
  await page.getByLabel("過去の注文を探す").fill("ａｍｐｕｒｅ");
  await page.getByRole("dialog").getByRole("button", { name: /AMPure/ }).click();
  await expect(page.getByLabel("品名")).toHaveValue("AMPure XP 5 mL");
  await expect(page.getByLabel("型番")).toHaveValue("A63880");
  await page.getByRole("radio", { name: /財団助成/ }).check();
  await page.getByLabel("数", { exact: true }).fill("30");
  await expect(page.getByText("使える額を超えます。")).toBeVisible();
  await page.getByRole("radio", { name: "人件費・謝金" }).check();
  await expect(page.getByText("財団助成の費目から選び直してください。")).toBeVisible();
  await page.getByRole("button", { name: "やめる" }).click();
  await page.getByRole("button", { name: "入力を続ける" }).click();
  await expect(page.getByLabel("数", { exact: true })).toHaveValue("30");
  await page.getByRole("button", { name: "やめる" }).click();
  await page.getByRole("button", { name: "入力をやめる" }).click();
  await expect(page.getByRole("button", { name: "支出を記録" })).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.getByLabel("探す")).toBeFocused();
  await page.keyboard.type("書店");
  await page.getByRole("button", { name: /統計解析の書籍/ }).click();
  await expect(page.getByRole("complementary", { name: "支出の記録" })).toContainText("申請済み");
});

test("研究費をごみ箱に入れて戻す。業者と期限の日数を変える", async ({ page, google }) => {
  test.skip(narrow(page), "PC の形だけ");
  await start(page, google);
  const before = rows(google).length;
  await menu(page, "研究費");
  await page.getByRole("button", { name: "校費" }).click();
  await page.getByRole("button", { name: "終了・削除" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ごみ箱に入れる" }).click();
  await expect.poll(() => rows(google, "研究費").length).toBe(4);
  expect(rows(google).length).toBeLessThan(before);
  await menu(page, "設定");
  await page.getByRole("button", { name: "ごみ箱を開く" }).click();
  await page.getByRole("button", { name: "校費を戻す" }).click();
  await expect.poll(() => rows(google).length).toBe(before);
  await expect(page.getByText("ごみ箱は空です。")).toBeVisible();

  await menu(page, "設定");
  await page.getByRole("button", { name: "請求書の期限の日数を変える" }).click();
  await page.getByLabel("請求書の期限の日数").fill("たくさん");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("alert")).toContainText("1〜365");
  await page.getByLabel("請求書の期限の日数").fill("30");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("支払った日の翌日から 30日以内")).toBeVisible();
  await page.getByRole("button", { name: "業者を追加" }).click();
  await page.getByLabel("名前").fill("代理店A");
  await page.getByRole("button", { name: "追加する" }).click();
  await expect(page.getByText("同じ名前の業者があります。")).toBeVisible();
  await page.getByLabel("名前").fill("代理店C");
  await page.getByRole("button", { name: "追加する" }).click();
  await expect.poll(() => rows(google, "業者").some((r) => r["名前"] === "代理店C")).toBe(true);
});

for (const scheme of ["light", "dark"] as const)
  test(`段階2の画面は横にはみ出さず、押せるものは 44 px 以上（${scheme}）`, async ({ page, google, browserName }, info) => {
    await start(page, google, scheme);
    const check = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      if (browserName !== "webkit") await page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll("button, a, select, summary, input:not([type=file]):not([type=checkbox])")]
          .filter((e) => (e as HTMLElement).offsetParent && !(e.matches("th button") && !e.closest("nav")))
          .map((e) => [e.textContent, e.getBoundingClientRect().height] as const)
          .filter(([, h]) => h < 43.5),
      );
      expect(small, name).toEqual([]);
    };
    await check("a-home");
    await menu(page, "研究費");
    await check("b-fund");
    await page.getByRole("button", { name: "編集" }).click();
    await check("c-fund-edit");
    await page.getByRole("button", { name: "やめる" }).click();
    if (narrow(page)) await page.getByRole("navigation", { name: "メイン" }).getByRole("button", { name: "支出" }).click();
    else await menu(page, "購入・支出");
    await check("d-spend");
    await page.getByRole("button", { name: "プリンタートナー" }).click();
    await expect(page.getByRole("heading", { name: "プリンタートナー" })).toBeVisible();
    await check("e-detail");
    await page.getByRole("button", { name: "直す", exact: true }).click();
    await check("f-entry");
    await menu(page, "設定");
    await check("g-settings");
  });

test("iPhone で支出を記録し、札で絞り込む", async ({ page, google }) => {
  test.skip(!narrow(page), "iPhone の形だけ");
  await start(page, google);
  await expect(page.getByText("3,425,670")).toBeVisible();
  await page.getByRole("button", { name: "支出を記録" }).click();
  await page.getByLabel("品名").fill("手袋");
  await page.getByLabel("金額（税込）").fill("1200");
  await page.getByLabel("研究費").selectOption({ label: "校費　149,340" });
  await page.getByRole("radio", { name: "立替払い" }).check();
  await page.getByRole("radio", { name: "届いている" }).check();
  await page.getByLabel("検収を受けた").check();
  await expect(page.getByText("立替払請求書は 1月7日までに")).toBeVisible();
  await page.getByRole("button", { name: "記録する", exact: true }).click();
  await expect.poll(() => find(google, "手袋")).toMatchObject({ 納品日: "2026-12-24", 検収日: "2026-12-24", 品物: "はい", 数: 1 });
  await page.getByRole("navigation", { name: "メイン" }).getByRole("button", { name: "支出" }).click();
  await page.getByRole("radio", { name: /やることあり/ }).check();
  await expect(page.getByRole("button", { name: /手袋/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /DNeasy/ })).toHaveCount(0);
  await page.getByRole("button", { name: /手袋/ }).click();
  await page.getByRole("button", { name: "申請した" }).click();
  await page.getByRole("button", { name: "申請した" }).click();
  await expect(page.getByText("申請済み")).toBeVisible();
  await page.getByRole("button", { name: "戻る" }).click();
  await expect(page.getByRole("button", { name: /手袋/ })).toHaveCount(0);
});
