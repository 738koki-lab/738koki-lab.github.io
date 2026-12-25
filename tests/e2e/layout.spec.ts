import type { Page } from "@playwright/test";
import { expect, open, test } from "./helpers";

for (const colorScheme of ["light", "dark"] as const)
  test(`どの画面も横にはみ出さず、押せるものは 44 px 以上（${colorScheme}）`, async ({ page, google, browserName }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Google ドライブにつなぐ" })).toBeVisible();
    const check = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      // WebKit では、撮る道具が必ずスタイルを差し込み、CSP に断られて記録に残る。CSP の検査を優先して撮らない
      if (browserName !== "webkit") await page.screenshot({ path: info.outputPath(`${name}.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll("button, a, textarea, select, input:not([type=file])")]
          .filter((e) => (e as HTMLElement).offsetParent)
          .map((e) => [e.textContent, e.getBoundingClientRect().height] as const)
          .filter(([, h]) => h < 43.5),
      );
      expect(small, name).toEqual([]);
    };
    const settings = async (p: Page) => {
      if (await p.getByRole("button", { name: "メニュー" }).isVisible()) await p.getByRole("button", { name: "メニュー" }).click();
      await p.getByRole("button", { name: "設定" }).click();
    };
    await check("0-connect");
    await page.getByRole("button", { name: "Google ドライブにつなぐ" }).click();
    await expect(page.getByLabel("もう一度")).toBeVisible();
    await check("1-master");
    await open(page);
    await expect(page.getByRole("heading", { name: "まだ研究費がありません" })).toBeVisible();
    await check("2-home");
    await settings(page);
    await check("3-settings");
    await page.getByRole("button", { name: "署名を変える" }).click();
    await check("4-edit");
    await page.getByRole("button", { name: "やめる", exact: true }).click();
    await page.getByRole("button", { name: "パスワードを変える" }).click();
    await page.getByLabel("いまのパスワード").scrollIntoViewIfNeeded();
    await check("4-password");
    await page.getByRole("button", { name: "やめる", exact: true }).click();
    await page.getByRole("button", { name: "試し刷りへ" }).click();
    await expect(page.getByRole("img")).toBeVisible();
    await check("5-label");
    google.api.sheet("stock", "品目").rows[0]![1] = "なまえ";
    await page.reload();
    await page.getByRole("button", { name: "確認が必要です" }).click();
    await check("6-check");
  });
