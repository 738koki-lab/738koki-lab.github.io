import { connect, expect, nameInLedger, setName, test } from "./helpers";

test("iPhone は画面全体の移動でつなぎ、メニューから設定を変えられる", async ({ page, google }) => {
  await connect(page);
  expect(google.asked[0]!.get("state")).toMatch(/^redirect\./);
  await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("button", { name: "設定" }).click();
  await setName(page, "〇〇大学の〇〇です。");
  await expect.poll(() => nameInLedger(google)).toBe("〇〇大学の〇〇です。");
});

test("iPhone の印刷は、ラベルの PDF を共有の画面に渡す", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (data) => {
      const file = data!.files![0]!;
      const head = new TextDecoder("latin1").decode(await file.arrayBuffer());
      document.body.dataset["shared"] = JSON.stringify([file.name, file.type, head.slice(0, 8), /MediaBox \[0 0 175\.68 82\.08\]/.test(head)]);
    };
  });
  await connect(page);
  await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("button", { name: "設定" }).click();
  await page.getByRole("button", { name: "試し刷りへ" }).click();
  await page.getByRole("button", { name: "印刷する" }).click();
  await expect(page.locator("body[data-shared]")).toBeAttached();
  expect(JSON.parse((await page.locator("body").getAttribute("data-shared"))!)).toEqual(["label-R00-0000.pdf", "application/pdf", "%PDF-1.4", true]);
});

test("カメラが使えなくても、番号で読み取れる", async ({ page }) => {
  await page.addInitScript(() => {
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("", "NotAllowedError"));
  });
  await connect(page);
  await page.getByRole("button", { name: "読み取る", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("カメラ");
  await page.getByRole("button", { name: "番号を入力する" }).click();
  await page.getByLabel("番号").fill("51");
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByText(/R\d\d-0051 は、台帳に見つかりません/)).toBeVisible();
});
