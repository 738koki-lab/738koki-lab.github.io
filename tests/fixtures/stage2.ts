/** デザインと同じ架空の記録（2026-12-24 の時点）。docs/test-vectors.json の「使える額」と同じ額になる。 */
import vectors from "../../docs/test-vectors.json" with { type: "json" };
import type { FakeGoogle } from "../fake-google";

export const NOW = new Date("2026-12-24T18:42:00+09:00");
type Cells = Record<string, string | number | null>;

/** 設定のシートなどができたあとの台帳に、記録を足す */
export function seed(api: FakeGoogle): void {
  let n = 0;
  const add = (sheet: string, cells: Cells, id = `T${String(++n).padStart(5, "0")}`) => {
    api.push("funds", sheet, { ID: id, 版: 1, 更新日時: "2026-12-24T09:00:00+09:00", 更新者: "me@example.com", ...cells });
    return id;
  };
  const funds = vectors.使える額.研究費;
  const colors: Record<string, string> = {};
  const totals: Record<string, Record<string, { 使用済み: number; 発注中: number }>> = {};
  funds.forEach((f, i) => {
    const kaken = f.種類 !== "科研費以外";
    colors[f.研究費] = add("研究費", { 名前: f.研究費, 種類: f.種類, 立場: f.立場, 研究分担者: f.立場 === "代表" ? "いいえ" : null, 開始日: f.開始日, 終了日: f.終了日, 年度末の残り: f.年度末の残り, 直接経費の総額: f.研究費 === "基盤B" ? 14_000_000 : null, 流用の決まり: kaken ? "科研費の決まり" : "制限なし", 次の報告: f.研究費 === "基盤B" ? "実施状況報告書" : null, 次の報告の期限: f.研究費 === "基盤B" ? "2027-05-31" : null, 色: i + 1, 並び順: i + 1, 状態: "使用中" });
    totals[f.研究費] = structuredClone(f.費目) as never;
  });
  const plans = vectors.研究費の提案.研究費の条件.基盤B.年度ごとの計画額;
  for (const [year, items] of Object.entries(plans)) for (const [item, plan] of Object.entries(items)) add("配分", { 研究費ID: colors["基盤B"]!, 年度: Number(year), 費目: item, 計画額: plan });
  for (const f of funds.slice(1)) for (const [item, v] of Object.entries(f.費目)) add("配分", { 研究費ID: colors[f.研究費]!, 年度: 2026, 費目: item, 計画額: v!.配分 });

  const spend = (日付: string, 品名: string, 業者: string | null, fund: string, 費目: string, 支払い方法: string, 金額: number, more: Cells = {}) => {
    const goods = 費目 === "物品費" && more["品物"] !== "いいえ";
    const arrived: Cells = goods && !("待ち" in more) ? { 納品日: 日付, 検収日: 日付 } : {};
    const { 待ち: waiting, ...rest } = more;
    const own = totals[fund]![費目]!;
    own[waiting === undefined ? "使用済み" : "発注中"] -= 金額;
    return add("購入・支出", { 日付, 年度: 2026, 品名, 業者, 研究費ID: colors[fund]!, 費目, 数: 1, 金額, 支払い方法, 品物: goods ? "はい" : "いいえ", ...arrived, ...rest });
  };
  const wait = { 待ち: 1 };
  for (const [name, mail] of [["代理店A", "order@example.co.jp"], ["代理店B", "info@example.co.jp"]]) add("業者", { 名前: name!, 注文のしかた: "メール", メールアドレス: mail!, 請求書も要る: "いいえ" });
  add("業者", { 名前: "通販サイト", 注文のしかた: "サイト", サイト: "https://shop.example.co.jp", 請求書も要る: "いいえ" });
  const [K, G] = ["公費払い", "立替払い"];
  const asset = spend("2026-11-28", "微量分光光度計", "代理店B", "基盤B", "物品費", K, 462_000);
  add("備品", { "名称／規格": "微量分光光度計", 状態: "使用中", 支出ID: asset });
  spend("2026-11-30", "統計解析の書籍 2冊", "書店", "校費", "物品費", G, 9_460, { 立替の申請日: "2026-12-03" });
  spend("2026-12-02", "Qubit dsDNA HS Assay Kit", "代理店A", "財団助成", "物品費", K, 47_300);
  spend("2026-12-04", "現地調査 2泊3日", null, "基盤B", "旅費", G, 48_260, { 立替の申請日: "2026-12-07", 立替の入金日: "2026-12-18" });
  spend("2026-12-10", "受託シーケンス 12検体", "受託会社", "基盤B", "その他", K, 184_000);
  spend("2026-12-12", "USB ハブ・ケーブル類", "通販サイト", "校費", "物品費", G, 6_820);
  spend("2026-12-15", "実験補助の謝金（12月分）", null, "基盤B", "人件費・謝金", K, 81_000);
  spend("2026-12-16", "脱イオンホルムアミド", "代理店B", "財団助成", "物品費", K, 8_400);
  spend("2026-12-18", "学会参加費（3月の大会）", "学会事務局", "学変A公募", "その他", G, 14_000);
  spend("2026-12-19", "DNeasy Plant Mini Kit", "代理店B", "学変A公募", "物品費", K, 58_300, wait);
  spend("2026-12-21", "AMPure XP 5 mL", "代理店A", "基盤B", "物品費", K, 38_400, { ...wait, 型番: "A63880", 単価: 38_400 });
  spend("2026-12-21", "NEBNext Ultra II DNA Library Prep Kit", "代理店A", "基盤B", "物品費", K, 148_000, wait);
  spend("2026-12-22", "プリンタートナー", "Amazon", "校費", "物品費", "法人カード", 12_400, wait);
  // 残りは、使い始める前の分として入れる。基盤B の 2025年度は、繰越が 247,600円 になる額
  for (const [fund, items] of Object.entries(totals)) for (const [item, v] of Object.entries(items)) if (v.使用済み) add("購入・支出", { 日付: "2026-04-01", 年度: 2026, 品名: "アプリを始める前の使用分", 研究費ID: colors[fund]!, 費目: item, 数: 1, 金額: v.使用済み, 支払い方法: K, 品物: "いいえ" });
  const past = vectors.繰越.前の年度 as Record<string, { 使用済み: number }>;
  const auto = vectors.繰越.自動の繰越額 as Record<string, number>;
  const plan25 = plans["2025"] as Record<string, number>;
  const manual = vectors.繰越.手で入れた例 as Record<string, number>;
  for (const [item, v] of Object.entries(past)) if (plan25[item]! - auto[item]! === v.使用済み) add("購入・支出", { 日付: "2025-04-01", 年度: 2025, 品名: "アプリを始める前の使用分", 研究費ID: colors["基盤B"]!, 費目: item, 数: 1, 金額: v.使用済み, 支払い方法: K, 品物: "いいえ" });
  const sheet = api.sheet("funds", "配分").rows;
  const at = (c: string) => sheet[0]!.indexOf(c);
  for (const r of sheet) if (r[at("研究費ID")] === colors["基盤B"] && r[at("年度")] === 2026) r[at("繰越額")] = manual[String(r[at("費目")])]!;
}
