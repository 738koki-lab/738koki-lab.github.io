import type { Page } from "@playwright/test";
import { connect, expect, test } from "./helpers";

for (const colorScheme of ["light", "dark"] as const)
  test(`どの画面も横にはみ出さず、押せるものは 44 px 以上（${colorScheme}）`, async ({ page, google }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    const check = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      // caret を既定のままにすると、撮る道具がスタイルを差し込み、WebKit では CSP に断られて記録に残る
      await page.screenshot({ path: info.outputPath(`${name}.png`), caret: "initial" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll("button, a, textarea, input:not([type=file])")]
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
    await check("1-connect");
    await connect(page);
    await check("2-home");
    await settings(page);
    await check("3-settings");
    await page.getByRole("button", { name: "署名を変える" }).click();
    await check("4-edit");
    await page.getByRole("button", { name: "やめる", exact: true }).click();
    await page.getByRole("button", { name: "試し刷りへ" }).click();
    await expect(page.getByRole("img")).toBeVisible();
    await check("5-label");
    google.api.sheet("stock", "品目").rows[0]![1] = "なまえ";
    await page.reload();
    await page.getByRole("button", { name: "確認が必要です" }).click();
    await check("6-check");
  });
