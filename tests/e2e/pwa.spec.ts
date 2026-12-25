import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

test("2回目からは、つながっていなくても開ける。静的なページはそのまま出る", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.goto("/privacy.html");
  await expect(page.getByRole("heading", { name: "プライバシーポリシー" })).toBeVisible();
  await context.setOffline(true);
  await page.goto("/about.html");
  await expect(page.getByRole("heading", { name: "ラボ台帳" })).toBeVisible();
  await page.goto("/ほかのアドレス");
  await expect(page.getByRole("button", { name: "Google ドライブにつなぐ" })).toBeVisible();
});
