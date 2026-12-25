/** 段階3〜5の架空の記録。デザイン（docs/design）と同じ品目と数。段階2の「使える額」は変えない。 */
import vectors from "../../docs/test-vectors.json" with { type: "json" };
import type { FakeGoogle } from "../fake-google";
import { seed as seedFunds } from "./stage2";

type Cells = Record<string, string | number | null>;

export function seed(api: FakeGoogle): void {
  seedFunds(api);
  let n = 0;
  const add = (ledger: "funds" | "stock", sheet: string, cells: Cells) => {
    const id = `U${String(++n).padStart(5, "0")}`;
    api.push(ledger, sheet, { ID: id, 版: 1, 更新日時: "2026-12-24T09:00:00+09:00", 更新者: "me@example.com", ...cells });
    return id;
  };
  const fund = (name: string) => String(api.records("funds", "研究費").find((r) => r["名前"] === name)!["ID"]);
  const change = (ledger: "funds" | "stock", sheet: string, match: (r: Record<string, unknown>) => boolean, cells: Cells) => api.edit(ledger, sheet, api.records(ledger, sheet).findIndex(match) + 1, cells);
  /** 前の注文。同じ額を「始める前の使用分」から引き、合計を変えない */
  const past = (日付: string, 品名: string, 型番: string, 業者: string, name: string, 数: number, 金額: number, 品目ID: string) => {
    const before = (r: Record<string, unknown>) => r["品名"] === "アプリを始める前の使用分" && r["研究費ID"] === fund(name) && r["費目"] === "物品費" && r["年度"] === 2026;
    const now = Number(api.records("funds", "購入・支出").find(before)!["金額"]);
    if (now < 金額) throw new Error(`見本の額が足りない: ${name}`);
    change("funds", "購入・支出", before, { 金額: now - 金額 });
    return add("funds", "購入・支出", { 日付, 年度: 2026, 品名, 型番, 業者, 研究費ID: fund(name), 費目: "物品費", 数, 金額, 支払い方法: "公費払い", 品物: "はい", 納品日: 日付, 検収日: 日付, 品目ID });
  };
  const item = (cells: Cells) => add("stock", "品目", { KUCRS: "要らない", 単位: "本", ...cells });

  // 試薬
  const neb = item({ 種類: "試薬", 品名: "NEBNext Ultra II DNA Library Prep Kit", 型番: "E7645S", 単位: "箱", 業者: "代理店A", いつもの数: 1 });
  const kod = item({ 種類: "試薬", 品名: "KOD One PCR Master Mix", 型番: "KMM-101", 単位: "箱", 業者: "代理店A", 単価: 21_800, いつもの数: 2 });
  const eco = item({ 種類: "試薬", 品名: "EcoRI-HF", 型番: "R3101S", 業者: "代理店A", 単価: 9_900 });
  const formamide = item({ 種類: "試薬", 品名: "脱イオンホルムアミド", 内容量: "500 mL", 業者: "代理店B", 単価: 8_400, 有害性: "生殖毒性", SDS: "https://example.co.jp/sds.pdf", KUCRS: "要る" });
  const ethanol = item({ 種類: "試薬", 品名: "エタノール（99.5）", 内容量: "500 mL", 業者: "代理店B", 有害性: "引火性", KUCRS: "要る" });
  const reagent = (管理番号: string, 品目ID: string, 納品日: string, more: Cells = {}) => add("stock", "試薬", { 管理番号, 品目ID, 納品日, ...more });
  const spent = api.records("funds", "購入・支出").find((r) => r["品名"] === "脱イオンホルムアミド")!;
  change("funds", "購入・支出", (r) => r["ID"] === spent["ID"]!, { 品目ID: formamide });
  reagent("R26-0031", eco, "2026-09-10", { 開封日: "2026-09-12", 使い切り日: "2026-12-24", 終わり方: "使い切り" });
  reagent("R26-0042", kod, "2026-11-22", { 開封日: "2026-12-01" });
  reagent("R26-0043", kod, "2026-11-22", { 開封日: "2026-12-15" });
  reagent("R26-0048", ethanol, "2026-12-09", { "KUCRS 入庫の登録日": "2026-12-09" });
  reagent("R26-0049", formamide, "2026-12-23", { 注文日: "2026-12-16", 業者: "代理店B", 支出ID: String(spent["ID"]) });
  past("2026-11-20", "KOD One PCR Master Mix", "KMM-101", "代理店A", "学変A公募", 2, 43_600, kod);
  past("2026-08-06", "KOD One PCR Master Mix", "KMM-101", "代理店A", "基盤B", 2, 43_600, kod);
  past("2026-05-14", "KOD One PCR Master Mix", "KMM-101", "代理店A", "基盤B", 1, 21_800, kod);
  past("2026-09-08", "EcoRI-HF", "R3101S", "代理店A", "基盤B", 1, 9_900, eco);
  add("stock", "再発注の依頼", { 品目ID: eco, 数: 1, 依頼日時: "2026-12-24T10:05:00+09:00", 依頼者: "me@example.com", きっかけ: "使い切り", 管理番号: "R26-0031", 状態: "依頼中" });
  change("funds", "購入・支出", (r) => r["品名"] === "NEBNext Ultra II DNA Library Prep Kit", { 品目ID: neb, 型番: "E7645S" });

  // 消耗品
  const supply = (棚番号: string, 品名: string, 単位: string, 下限: number, count: number, more: Cells = {}) => {
    const id = item({ 種類: "消耗品", 品名, 単位, 棚番号, 下限, 業者: "通販サイト", ...more });
    add("stock", "消耗品の出入り", { 品目ID: id, 増減: count + 1, 日時: "2026-10-07T13:10:00+09:00", 理由: "届いた" });
    add("stock", "消耗品の出入り", { 品目ID: id, 増減: -1, 日時: "2026-12-11T14:05:00+09:00", 理由: "取り出した" });
    return id;
  };
  supply("C-0001", "ニトリル手袋 M", "箱", 2, 6);
  supply("C-0005", "ワイプ", "個", 4, 12);
  supply("C-0006", "15 mL チューブ", "袋", 2, 2);
  const tips = supply("C-0007", "フィルター付きチップ 200 µL", "箱", 3, 3, { 内容量: "1箱に 96本 × 10ラック", 単価: 4_950, いつもの数: 5, リンク: "https://shop.example.co.jp/tips200" });
  past("2026-10-02", "フィルター付きチップ 200 µL", "", "通販サイト", "校費", 5, 24_750, tips);

  // 候補
  const wish = (品名: string, 見積額: number, 費目: string, funds: string[], more: Cells = {}) => add("funds", "購入候補", { 品名, 見積額, 費目, 備品: "いいえ", 合う研究費: funds.map(fund).join(","), 状態: "候補", ...more });
  const [first] = vectors.研究費の提案.例;
  wish(first!.候補, 385_000, "物品費", first!.合う研究費, { 特別価格: 346_500, 時期: "2027-02", 時期の決まり: "まで", 備品: "はい", 機器の分類: 18, メーカー: "メーカーB", 型番: "TC-24R" });
  wish("英文校閲 論文1本", 60_000, "その他", ["校費"], { 時期: "2027-03", 時期の決まり: "まで" });
  wish("超低温フリーザー", 1_650_000, "物品費", ["基盤B", "校費"]);

  // 備品
  change("funds", "備品", () => true, { 区分: "少額資産", 取得日: "2026-11-28", 取得価額: 462_000, 研究費ID: fund("基盤B"), 場所: "実験室" });
  const asset = (資産番号: string, name: string, 区分: string, 取得日: string, 場所: string, 状態 = "使用中") => add("funds", "備品", { 資産番号, "名称／規格": name, 区分, 取得日, 場所, 状態 });
  asset("Z000031842", "27型モニター", "換金性物品", "2026-06-18", "居室");
  asset("E000061207", "解析用ワークステーション", "固定資産", "2025-06-03", "居室");
  asset("Z000028716", "サーマルサイクラー TC-96", "固定資産", "2024-07-12", "実験室");
  asset("E000057095", "冷却微量遠心機", "少額資産", "2024-04-25", "実験室", "修理中");
}
