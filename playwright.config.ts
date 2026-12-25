import { defineConfig, devices } from "@playwright/test";

const executablePath = process.env["CHROMIUM_PATH"];
const chromium = executablePath ? { launchOptions: { executablePath } } : {};
/** WebKit を入れられない環境では、iPhone の幅を Chromium で確かめる */
const noWebKit = !!process.env["NO_WEBKIT"];

/** CSP を含む本番相当のビルド結果に対して実行する。 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  forbidOnly: !!process.env["CI"],
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    // Service Worker が通信を代わりに受けると、模擬の応答に差し替えられない。pwa.spec.ts だけで有効にする
    serviceWorkers: "block",
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
  },
  projects: [
    { name: "pc", testIgnore: /phone/, use: { ...devices["Desktop Chrome"], ...chromium, viewport: { width: 1440, height: 900 } } },
    { name: "portrait", testMatch: /layout|funds|stock/, grep: /44 px/, use: { ...devices["Desktop Chrome"], ...chromium, viewport: { width: 1080, height: 1800 } } },
    {
      name: "phone",
      testMatch: /phone|layout|lock|funds|stock/,
      use: noWebKit
        ? { ...devices["Desktop Chrome"], ...chromium, userAgent: devices["iPhone 15"].userAgent, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
        : { ...devices["iPhone 15"], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: { command: "npx vite preview --port 4173 --strictPort", url: "http://localhost:4173", reuseExistingServer: !process.env["CI"] },
});
