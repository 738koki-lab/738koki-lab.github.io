import type { Page } from "@playwright/test";
import vectors from "../../docs/test-vectors.json" with { type: "json" };
import { NOW } from "../fixtures/stage2";
import { seed } from "../fixtures/stage5";
import { connect, expect, open, test, type Google } from "./helpers";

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
const main = (page: Page) => page.getByRole("navigation", { name: "メイン" });
const menu = async (page: Page, name: string) => {
  if (!narrow(page)) return main(page).getByRole("button", { name }).click();
  if (["備品", "購入・支出", "消耗品"].includes(name)) return main(page).getByRole("button", { name: name === "購入・支出" ? "支出" : name }).click();
  await main(page).getByRole("button", { name: "ホーム" }).click();
  await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("main").getByRole("button", { name }).click();
};
/** ラベルを読んで開いたときと同じ。新しいページとして開く。自動のつなぎ直しは5分に1回なので、時計を進める */
const scan = async (page: Page, number: string, minutes = 6) => {
  await page.clock.setFixedTime(NOW.getTime() + minutes * 60_000);
  await page.goto("about:blank");
  await page.goto(`/#${number}`);
};
const live = (g: Google, ledger: string, sheet: string) => g.api.records(ledger, sheet).filter((r) => !r["削除日時"]);

test("段階3〜5の画面は横にはみ出さず、押せるものは 44 px 以上", async ({ page, google, browserName }, info) => {
  test.setTimeout(90_000);
  for (const scheme of ["light", "dark"] as const) {
    if (scheme === "light") await start(page, google);
    else await page.emulateMedia({ colorScheme: scheme });
    const check = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      if (browserName !== "webkit") await page.screenshot({ path: info.outputPath(`${name}-${scheme}.png`), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll("button, a, textarea, select, input:not([type=file], [type=radio], [type=checkbox]), label:has([type=radio], [type=checkbox])")]
          .filter((e) => (e as HTMLElement).offsetParent && !(e.matches("th button") && !e.closest("nav")))
          .map((e) => [e.textContent, e.getBoundingClientRect().height] as const)
          .filter(([, h]) => h < 43.5),
      );
      expect(small, name).toEqual([]);
    };
    await main(page).getByRole("button", { name: "ホーム" }).click();
    await check("home");
    await menu(page, "消耗品");
    await check("supplies");
    await page.getByRole("button", { name: /脱イオンホルムアミド/ }).click();
    await check("pieces");
    await page.getByRole("button", { name: /R26-0049/ }).click();
    await check("piece");
    await menu(page, "消耗品");
    await page.getByRole("button", { name: /フィルター付きチップ/ }).click();
    await check("supply");
    await menu(page, "再発注");
    await check("reorder");
    await page.getByRole("button", { name: "発注済みにする" }).click();
    await check("place");
    await page.getByRole("button", { name: "閉じる" }).click();
    await menu(page, "購入候補");
    if (narrow(page)) await check("wishes");
    await page.getByRole("button", { name: /卓上遠心機/ }).first().click();
    await check("wish");
    await page.getByRole("button", { name: "直す", exact: true }).click();
    await check("wish-edit");
    await menu(page, "備品");
    await check("assets");
    await page.getByRole("button", { name: "微量分光光度計の番号を入れる" }).click();
    await check("asset-number");
    await menu(page, "備品");
    await page.getByRole("button", { name: /サーマルサイクラー/ }).click();
    await check("asset");
    await menu(page, "消耗品");
    await page.getByRole("button", { name: "手元の品を登録" }).click();
    await check("own");
    await menu(page, "消耗品");
    await page.getByRole("button", { name: "届いた品を登録する" }).click();
    await page.getByRole("checkbox", { name: /NEBNext/ }).check();
    await page.getByRole("checkbox", { name: /AMPure/ }).check();
    await page.getByRole("radio", { name: "1本ずつ管理する" }).check();
    await check("receive");
    await main(page).getByRole("button", { name: "ホーム" }).click();
    await page.getByRole("button", { name: "入力をやめる" }).click();
    await menu(page, "設定");
    await page.getByRole("button", { name: "Excel から取り込む" }).click();
    await check("import");
  }
});

test("使い切りから依頼し、もう1台で発注し、届いた品を登録してラベルを読む", async ({ page, google, browser }) => {
  test.setTimeout(60_000);
  await start(page, google);
  const lab = live(google, "stock", "試薬").find((r) => r["管理番号"] === "R26-0042")!;
  // 番号で開く
  await scan(page, "R26-0042");
  await expect(page.getByText("R26-0042").first()).toBeVisible();
  await page.getByRole("button", { name: "使い切りを記録する" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("前回は2箱");
  await dialog.getByRole("button", { name: "再発注を依頼する" }).click();
  await expect.poll(() => live(google, "stock", "再発注の依頼").filter((r) => r["状態"] === "依頼中").length).toBe(2);
  expect(live(google, "stock", "試薬").find((r) => r["ID"] === lab["ID"])!["終わり方"]).toBe("使い切り");

  // 居室の PC
  const office = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  const { mockGoogle } = await import("./helpers");
  await mockGoogle(office, google.api);
  const pc = await office.newPage();
  await pc.clock.setFixedTime(NOW);
  await open(pc);
  const row = pc.getByRole("row", { name: /KOD One PCR/ });
  await expect(row).toContainText("2箱");
  await expect(row).toContainText("11/20");
  await expect(row).toContainText("代理店A");
  await expect(row).toContainText("43,600円");
  await expect(row).toContainText("学変A公募");
  await row.getByRole("button", { name: /注文へ/ }).click();
  const body = pc.getByLabel("本文");
  await expect(body).toHaveValue(/KOD One PCR Master Mix（KMM-101）　2箱/);
  await expect(pc.getByRole("link", { name: "メールソフトで開く" })).toHaveAttribute("href", /^mailto:order(@|%40)example\.co\.jp\?subject=/);
  await pc.getByRole("button", { name: "発注済みにする" }).click();
  await pc.getByRole("dialog").getByRole("button", { name: "発注済みにする" }).click();
  await expect.poll(() => live(google, "stock", "再発注の依頼").filter((r) => r["状態"] === "依頼中").length).toBe(0);
  const order = live(google, "funds", "購入・支出").find((r) => r["品名"] === "KOD One PCR Master Mix" && !r["納品日"])!;
  expect(order).toMatchObject({ 金額: 43_600, 数: 2, 業者: "代理店A", 支払い方法: "公費払い" });
  await pc.getByRole("navigation", { name: "メイン" }).getByRole("button", { name: "ホーム" }).click();
  await expect(pc.getByText("再発注の依頼はありません")).toBeVisible();
  await expect(pc.getByRole("row", { name: /学変A公募/ })).toContainText((738_750 - 43_600).toLocaleString("en-US"));

  // 届いた
  await pc.getByRole("navigation", { name: "メイン" }).getByRole("button", { name: "消耗品" }).click();
  await pc.getByRole("button", { name: "届いた品を登録する" }).click();
  await pc.getByRole("checkbox", { name: /KOD One/ }).check();
  await expect(pc.getByRole("heading", { name: "ラベル 2枚" })).toBeVisible();
  await pc.getByRole("button", { name: "登録だけする" }).click();
  await expect.poll(() => live(google, "stock", "試薬").map((r) => r["管理番号"])).toContain("R26-0051");
  expect(live(google, "stock", "試薬").map((r) => r["管理番号"])).toContain("R26-0050");
  expect(live(google, "funds", "購入・支出").find((r) => r["ID"] === order["ID"])!["納品日"]).toBeTruthy();
  await office.close();
  // はじめの端末で、新しい番号を読む
  await scan(page, "R26-0050", 12);
  await expect(page.getByRole("heading", { name: "KOD One PCR Master Mix" })).toBeVisible();
  await expect(page.getByRole("button", { name: "開封を記録する" })).toBeVisible();
});

test("消耗品は、取り出すと減り、下限を下回ると依頼が1件だけできる。取り消せる", async ({ page, google }) => {
  await start(page, google);
  await scan(page, "C-0007");
  await expect(page.getByText("下限は3箱です。次に取り出すと、再発注の依頼を自動で出します。")).toBeVisible();
  const asks = () => live(google, "stock", "再発注の依頼").filter((r) => r["きっかけ"] === "下限").length;
  const take = page.getByRole("button", { name: "1つ取り出した" });
  await take.click();
  await expect.poll(asks).toBe(1);
  await expect(page.getByText(/5箱の再発注を依頼しています。/).first()).toBeVisible();
  await take.click();
  await expect.poll(() => live(google, "stock", "消耗品の出入り").filter((r) => r["理由"] === "取り出した").length).toBe(6);
  expect(asks()).toBe(1);
  await page.getByRole("button", { name: "取り消す" }).click();
  await expect.poll(() => live(google, "stock", "消耗品の出入り").filter((r) => r["理由"] === "取り出した").length).toBe(5);
  expect(asks()).toBe(1);
  await page.getByRole("button", { name: "数え直す" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "1つ増やす" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "この数にする" }).click();
  await expect.poll(() => live(google, "stock", "消耗品の出入り").at(-1)!["理由"]).toBe("数え直した");
});

test("候補の提案が計算例と同じになり、選んだ研究費で発注できる", async ({ page, google }) => {
  await start(page, google);
  await menu(page, "購入候補");
  await page.getByRole("button", { name: /卓上遠心機/ }).first().click();
  for (const x of vectors.研究費の提案.例[0]!.買える) {
    const li = page.getByRole("listitem").filter({ hasText: x.理由 });
    await expect(li).toContainText(x.研究費);
    await expect(li).toContainText(`${x.使える額.toLocaleString("en-US")} → ${x.買った後.toLocaleString("en-US")}`);
  }
  await expect(page.getByText("197,160円 足りません")).toBeVisible();
  await page.getByRole("button", { name: "学変A公募で発注する" }).click();
  await expect(page.getByLabel("品名")).toHaveValue("卓上遠心機（24本架け）");
  await page.getByRole("radio", { name: "公費払い" }).check();
  await page.getByRole("button", { name: /^(記録|保存)する$/ }).click();
  await expect.poll(() => live(google, "funds", "購入候補").find((r) => r["品名"] === "卓上遠心機（24本架け）")!["状態"]).toBe("発注した");
  const spend = live(google, "funds", "購入・支出").find((r) => r["品名"] === "卓上遠心機（24本架け）")!;
  expect(spend).toMatchObject({ 金額: 346_500, 納品日: null });
  // 届いたら、備品にするかを尋ねる
  await menu(page, "購入・支出");
  await page.getByRole("button", { name: /卓上遠心機/ }).first().click();
  await page.getByRole("button", { name: "届いた", exact: true }).click();
  await page.getByRole("button", { name: "届いた", exact: true }).click();
  await page.getByRole("dialog", { name: "備品の登録" }).getByRole("radio", { name: "はい" }).check();
  await page.getByRole("dialog", { name: "備品の登録" }).getByRole("button", { name: "記録する" }).click();
  await expect.poll(() => live(google, "funds", "備品").find((r) => r["名称／規格"] === "卓上遠心機（24本架け）")).toMatchObject({ 区分: "少額資産", 取得価額: 346_500, 状態: "使用中", 資産番号: null });
});

test("資産番号を入れ、番号の一部で探す", async ({ page, google }) => {
  await start(page, google);
  await menu(page, "備品");
  await page.getByRole("button", { name: "微量分光光度計の番号を入れる" }).click();
  const input = page.getByLabel("資産番号", { exact: false });
  await input.fill("Ｚ０００03 1842");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByText("Z000031842 は、「27型モニター」に付いています。")).toBeVisible();
  await input.fill("z000036517");
  await expect(page.getByText("英字1文字と数字9桁の形に合っています")).toBeVisible();
  await page.getByRole("button", { name: "保存する" }).click();
  await expect.poll(() => live(google, "funds", "備品").find((r) => r["名称／規格"] === "微量分光光度計")!["資産番号"]).toBe("Z000036517");
  await page.getByRole("searchbox").fill("3651");
  await expect(page.getByRole("button", { name: /微量分光光度計/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /27型モニター/ })).toHaveCount(0);
});

test("ひな形に書いた一覧を取り込む。直すところがあれば何も入れない", async ({ page, google }) => {
  await start(page, google);
  await menu(page, "設定");
  await page.getByRole("button", { name: "Excel から取り込む" }).click();
  const { importFile } = await import("../fixtures/import-file");
  const before = live(google, "stock", "品目").length;
  const pick = page.locator('input[type="file"]');
  await pick.setInputFiles({ name: "手元の一覧.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: importFile(true) });
  await expect(page.getByRole("alert")).toContainText("直すところが");
  await expect(page.getByRole("button", { name: /を取り込む/ })).toHaveCount(0);
  expect(live(google, "stock", "品目")).toHaveLength(before);
  await pick.setInputFiles({ name: "手元の一覧.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: importFile(false) });
  await page.getByRole("button", { name: "3行を取り込む" }).click();
  await expect(page.getByRole("heading", { name: "取り込みました" })).toBeVisible();
  expect(live(google, "stock", "試薬").filter((r) => ["R26-0050", "R26-0051", "R26-0052"].includes(String(r["管理番号"])))).toHaveLength(3);
  expect(live(google, "stock", "品目").find((r) => r["品名"] === "取り込みのチューブ")!["棚番号"]).toBe("C-0008");
  expect(live(google, "funds", "備品").find((r) => r["資産番号"] === "Z000099999")).toBeTruthy();
  await page.getByRole("button", { name: "1本ずつのラベル 3枚" }).click();
  await expect(page.getByRole("img").first()).toBeVisible();
});

test("つながらない間の開封と取り出しは、つながったあとに送る。番号の要る登録は待ってもらう", async ({ page, context, google }) => {
  await start(page, google);
  await scan(page, "C-0005");
  await expect(page.getByRole("heading", { name: "ワイプ" })).toBeVisible();
  await page.waitForLoadState("networkidle"); // 開いたときの同期が終わってから切る
  await context.setOffline(true);
  await page.getByRole("button", { name: "1つ取り出した" }).click();
  await expect(page.getByText(/残り11個/).first()).toBeVisible();
  const taken = () => live(google, "stock", "消耗品の出入り").filter((r) => r["理由"] === "取り出した").length;
  expect(taken()).toBe(4);
  await menu(page, "消耗品");
  await page.getByRole("button", { name: "手元の品を登録" }).click();
  await expect(page.getByText("番号を付けるため、Google につながっているときだけ登録できます。")).toBeVisible();
  await context.setOffline(false);
  await expect.poll(taken).toBe(5);
});

test("一部だけ届いたら、残りを発注中のままにし、金額を分ける。手元の試薬も登録できる", async ({ page, google }) => {
  await start(page, google);
  google.api.edit("funds", "購入・支出", google.api.records("funds", "購入・支出").findIndex((r) => r["品名"] === "AMPure XP 5 mL") + 1, { 数: 3 });
  await scan(page, "C-0005");
  await expect(page.getByRole("heading", { name: "ワイプ" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await menu(page, "消耗品");
  await page.getByRole("button", { name: "届いた品を登録する" }).click();
  await page.getByRole("checkbox", { name: /AMPure/ }).check();
  await page.getByRole("group", { name: "AMPure XP 5 mLの届いた数" }).getByRole("button", { name: "1つ減らす" }).click();
  await page.getByRole("button", { name: /^登録/ }).first().click();
  await expect(page.getByText("どちらかを選んでください。")).toBeVisible();
  await page.getByRole("radio", { name: "あとで届く" }).check();
  await page.getByRole("radio", { name: "管理しない" }).check();
  await page.getByRole("button", { name: "登録する" }).click();
  const lines = () => live(google, "funds", "購入・支出").filter((r) => r["品名"] === "AMPure XP 5 mL").map((r) => [r["数"], r["金額"], !!r["納品日"]]);
  await expect.poll(lines).toEqual(expect.arrayContaining([[2, 25_600, true], [1, 12_800, false]]));

  await menu(page, "消耗品");
  await page.getByRole("button", { name: "手元の品を登録" }).click();
  await page.getByRole("radio", { name: /エタノール/ }).check();
  await page.getByRole("button", { name: "1つ増やす" }).click();
  await page.getByRole("button", { name: "登録してラベルへ" }).click();
  await expect(page.getByRole("img").first()).toBeVisible();
  expect(live(google, "stock", "試薬").map((r) => r["管理番号"])).toEqual(expect.arrayContaining(["R26-0050", "R26-0051"]));
});

test("大学の残高を入れると、差が出る", async ({ page, google }) => {
  await start(page, google);
  await page.getByRole("button", { name: /校費/ }).first().click();
  await page.getByRole("button", { name: "大学の残高を入れる" }).click();
  await page.getByLabel("大学の残高").fill("100,000");
  await page.getByRole("button", { name: "記録する", exact: true }).click();
  await expect(page.getByText(/大学の残高のほうが .*円 少ない/)).toBeVisible();
  await expect.poll(() => live(google, "funds", "大学の残高").at(-1)).toMatchObject({ 残高: 100_000 });
});

test("単位と保管場所を選んでキットを登録し、使った prep で残りが減る", async ({ page, google, browserName }, info) => {
  // WebKit の撮影は、CSP に触れるスタイルを足す
  const shoot = async (name: string) => void (browserName !== "webkit" && (await page.screenshot({ path: info.outputPath(name), fullPage: true })));
  test.setTimeout(60_000);
  await start(page, google);
  await menu(page, "設定");
  await page.getByLabel(/足す場所/).fill("冷蔵庫1");
  await page.getByLabel(/足す場所/).press("Enter");
  await expect(page.getByRole("button", { name: "冷蔵庫1を消す" })).toBeVisible();
  await page.getByLabel(/足す場所/).fill("−20℃ 冷凍庫A 2段目");
  await page.getByLabel(/足す場所/).press("Enter");
  await page.getByRole("button", { name: "−20℃ 冷凍庫A 2段目を上へ" }).click();
  await expect.poll(() => live(google, "stock", "保管場所").sort((a, b) => Number(a["並び順"]) - Number(b["並び順"])).map((r) => r["名前"])).toEqual(["−20℃ 冷凍庫A 2段目", "冷蔵庫1"]);

  await menu(page, "消耗品");
  await page.getByRole("button", { name: "手元の品を登録" }).click();
  await page.getByRole("radio", { name: "新しい品目" }).check();
  await expect(page.getByRole("radio", { name: "1本ずつ管理" })).toBeChecked();
  await page.getByLabel("品名").fill("DNA 抽出キット");
  await page.getByLabel("数える単位").selectOption("箱");
  await page.getByLabel("1箱に入っている数").fill("96");
  await page.getByRole("button", { name: "登録してラベルへ" }).click();
  await expect(page.getByText("中身の単位を選んでください。")).toBeVisible();
  await page.getByLabel("中身の単位").selectOption("prep");
  await page.getByLabel("いつもの保管場所").selectOption("冷蔵庫1");
  await page.getByLabel(/^下限（prep）/).fill("100");
  await page.getByRole("radio", { name: "要らない" }).check();
  await page.getByRole("button", { name: "1つ増やす" }).click();
  await shoot("new.png");
  await page.getByRole("button", { name: "登録してラベルへ" }).click();
  await expect(page.getByRole("img").first()).toBeVisible();
  const kit = live(google, "stock", "品目").find((r) => r["品名"] === "DNA 抽出キット")!;
  expect(kit).toMatchObject({ 種類: "試薬", 単位: "箱", 中身の数: 96, 中身の単位: "prep", 下限: 100 });
  await scan(page, "R26-0050");
  await expect(page.getByText("冷蔵庫1").first()).toBeVisible();
  // iPhone は、開いた直後に Google と行き来してつなぎ直す。終わってから入れる
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("同期しています")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "つながっていません" })).toHaveCount(0);
  await page.getByLabel("使った数（prep）").fill("8");
  await shoot("kit.png");
  await page.getByRole("button", { name: "使った数を記録する" }).click();
  await expect(page.getByText("8 prep 使いました。残り 88 prep。")).toBeVisible();
  const piece = () => live(google, "stock", "試薬").find((r) => r["管理番号"] === "R26-0050")!;
  await expect.poll(() => piece()["開封日"]).toBe("2026-12-24");
  await page.getByRole("button", { name: "取り消す" }).click();
  await expect.poll(() => piece()["開封日"]).toBeNull();
  await expect(page.getByText("/ 96 prep")).toBeVisible();
  // 数え直して 0 にすると使い切り。残りの合計が下限を下回るので、依頼もできている
  await page.getByRole("button", { name: "数え直す" }).click();
  await page.getByRole("dialog").getByLabel("数（prep）").fill("0");
  await page.getByRole("dialog").getByRole("button", { name: "この数にする" }).click();
  await expect(page.getByRole("dialog", { name: "使い切りを記録しました" })).toContainText("の再発注を依頼しています。");
  await page.getByRole("dialog").getByRole("button", { name: "閉じる" }).last().click();
  await expect.poll(() => piece()["使い切り日"]).toBe("2026-12-24");
  expect(live(google, "stock", "再発注の依頼").filter((r) => r["品目ID"] === kit["ID"])).toMatchObject([{ きっかけ: "下限", 状態: "依頼中" }]);

  // 1本だけ、別の場所へ
  await scan(page, "R26-0051", 12);
  await page.getByText("場所と日付を直す・そのほか").click();
  await page.getByLabel("この1本の保管場所").selectOption("−20℃ 冷凍庫A 2段目");
  await expect.poll(() => live(google, "stock", "試薬").find((r) => r["管理番号"] === "R26-0051")!["場所ID"]).toBe(live(google, "stock", "保管場所").find((r) => String(r["名前"]).startsWith("−20℃"))!["ID"]);
  await menu(page, "消耗品");
  await page.getByRole("searchbox").fill("冷凍庫A");
  await expect(page.getByRole("button", { name: /DNA 抽出キット/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /エタノール/ })).toHaveCount(0);
  await expect(page.getByText("残り 96 prep")).toBeVisible();
  await shoot("list.png");
  // 使っている場所は消せない。名前を変えると、すべてに反映する
  await menu(page, "設定");
  await page.getByRole("button", { name: "冷蔵庫1を消す" }).click();
  await expect(page.getByText(/「冷蔵庫1」には 1件の消耗品があります/)).toBeVisible();
  await page.getByRole("button", { name: "−20℃ 冷凍庫A 2段目の名前を変える" }).click();
  await page.getByLabel("保管場所の名前").fill("冷凍庫B");
  await page.getByRole("button", { name: "保存する" }).click();
  await expect.poll(() => live(google, "stock", "保管場所").map((r) => r["名前"])).toContain("冷凍庫B");
  await menu(page, "消耗品");
  await page.getByRole("searchbox").fill("冷凍庫B");
  await expect(page.getByRole("button", { name: /DNA 抽出キット/ })).toBeVisible();
});
