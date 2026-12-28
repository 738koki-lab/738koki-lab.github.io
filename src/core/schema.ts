/** 2つの台帳のシートと列（仕様5章）。列の名前を変えたり、消したりはしない。 */
export type LedgerKind = "funds" | "stock";
export const LEDGER_KINDS = ["stock", "funds"] as const; // 2つにまたがる操作は、この順に書く（6.5）
/** 試薬と消耗品の台帳は、版2でだれが記録したかの列（D-28）、版3で中身の数と保管場所（D-35）を足した */
export const LEDGER_VERSION: Record<LedgerKind, number> = { funds: 1, stock: 3 };
export const SETTINGS = "設定";
export const CAMPAIGNS = "キャンペーン";

export type ColumnType = "text" | "date" | "datetime" | "int" | "yen" | "bool" | readonly string[];
export interface Column {
  name: string;
  type: ColumnType;
  required: boolean;
}
export interface Sheet {
  name: string;
  columns: Column[];
}

/** 空白で区切る。名前の後に ! を付けると必須。_ は空白に直す */
const cols = (type: ColumnType, names: string): Column[] =>
  names.split(/\s+/).filter(Boolean).map((n) => ({ name: n.replace(/!$/, "").replace(/_/g, " "), type, required: n.endsWith("!") }));
const t = (names: string) => cols("text", names);
const d = (names: string) => cols("date", names);
const i = (names: string) => cols("int", names);
const y = (names: string) => cols("yen", names);
const b = (names: string) => cols("bool", names);
const pick = (name: string, options: string) => cols(options.split("／"), name);

export const COMMON: Column[] = [
  ...t("ID!"),
  ...i("版!"),
  ...cols("datetime", "更新日時"),
  ...t("更新者 操作"),
  ...cols("datetime", "削除日時"),
];
const record = (name: string, ...columns: Column[][]): Sheet => ({ name, columns: [...columns.flat(), ...COMMON] });
/** 版を上げたときに足した列。前からある台帳では右端に足すので、新しく作る台帳でも最後に置く */
export const ADDED: Record<LedgerKind, Record<string, Column[]>> = {
  funds: {},
  stock: {
    品目: [...i("中身の数"), ...t("中身の単位 場所ID")],
    試薬: [...t("買った人 開封した人 使い切った人"), ...i("中身の数"), ...t("場所ID")],
    消耗品の出入り: t("記録した人 試薬ID"),
    再発注の依頼: [...t("発注した人"), ...cols("datetime", "発注日時")],
  },
};
const settings: Sheet = { name: SETTINGS, columns: [...t("キー! 値"), ...cols("datetime", "更新日時"), ...t("更新者")] };

export const SCHEMA: Record<LedgerKind, Sheet[]> = {
  funds: [
    record(
      "研究費",
      t("名前! 課題番号"),
      pick("種類!", "科研費（基金）／科研費（補助金）／科研費以外"),
      pick("立場", "代表／分担"),
      b("研究分担者"),
      d("開始日! 終了日!"),
      pick("年度末の残り!", "続けて使える／使えなくなる"),
      y("直接経費の総額"),
      pick("流用の決まり!", "科研費の決まり／上限額／制限なし／できない"),
      y("流用の上限額"),
      d("学内の締切"),
      t("次の報告"),
      d("次の報告の期限"),
      t("使いみち"),
      i("色! 並び順!"),
      pick("状態!", "使用中／終了"),
    ),
    record("配分", t("研究費ID!"), i("年度!"), t("費目!"), y("計画額! 繰越額 分担者へ渡す額 分担者が使った額")),
    record(
      "購入・支出",
      d("日付!"),
      i("年度!"),
      t("品名! 型番 メーカー 業者 研究費ID! 費目!"),
      i("数!"),
      t("単位"),
      y("単価 金額!"),
      pick("支払い方法!", "公費払い／立替払い／法人カード"),
      b("品物!"),
      d("納品日 検収日 立替の申請日 立替の入金日 領収書の提出日 請求書の提出日"),
      t("品目ID 依頼ID 候補ID キャンペーンID メモ"),
    ),
    record(
      "購入候補",
      t("品名! メーカー 型番"),
      i("機器の分類"),
      y("見積額!"),
      t("費目!"),
      b("備品!"),
      t("合う研究費 時期"),
      pick("時期の決まり", "まで／その月"),
      t("リンク メモ"),
      y("特別価格"),
      t("特別価格のキャンペーンID"),
      pick("状態!", "候補／発注した／やめた"),
      t("支出ID"),
    ),
    record(
      CAMPAIGNS,
      t("番号!"),
      pick("出どころ!", "和研薬／PDF／手入力"),
      pick("種別", "機材／試薬／消耗品／受託／細胞"),
      t("分類 メーカー 題名!"),
      d("開始日 終了日"),
      t("案内"),
      pick("案内の種類", "PDF／ページ"),
      t("本文 注文の条件"),
      pick("読み取り!", "未／済／失敗／しない"),
      d("見つけた日! 最後に見た日!"),
    ),
    record(
      "備品",
      t("資産番号 管理部局 保有部署 名称／規格! プロジェクト 購入財源"),
      d("取得日"),
      t("勘定科目"),
      i("耐用月数"),
      pick("区分", "固定資産／少額資産／換金性物品／その他"),
      y("取得価額"),
      t("研究費ID 支出ID 場所"),
      pick("状態!", "使用中／貸出中／修理中／廃棄済み"),
      t("メモ"),
    ),
    record("業者", t("名前!"), pick("注文のしかた!", "メール／電話／サイト／店頭"), t("メールアドレス 担当者 電話 サイト"), b("請求書も要る!"), t("メモ")),
    record("大学の残高", t("研究費ID!"), d("確かめた日!"), y("残高!"), t("メモ")),
    settings,
  ],
  stock: [
    record(
      "品目",
      pick("種類!", "試薬／消耗品"),
      t("品名! メーカー 型番 内容量 単位! 業者 リンク"),
      y("単価"),
      t("有害性 SDS"),
      pick("KUCRS!", "要る／要らない"),
      t("棚番号"),
      i("下限 いつもの数"),
      t("メモ"),
    ),
    record(
      "試薬",
      t("管理番号! 品目ID!"),
      d("注文日"),
      t("業者"),
      d("納品日 開封日 使い切り日"),
      pick("終わり方", "使い切り／廃棄"),
      d("KUCRS_入庫の登録日 KUCRS_使い切りの登録日"),
      t("支出ID メモ"),
    ),
    record("消耗品の出入り", t("品目ID!"), i("増減!"), cols("datetime", "日時!"), pick("理由!", "取り出した／届いた／数え直した／使った"), t("支出ID")),
    record(
      "再発注の依頼",
      t("品目ID!"),
      i("数!"),
      t("メモ"),
      cols("datetime", "依頼日時!"),
      t("依頼者!"),
      pick("きっかけ!", "使い切り／下限／手で"),
      t("管理番号"),
      pick("状態!", "依頼中／発注済み／見送り"),
      d("発注日"),
      t("支出ID"),
    ),
    record("保管場所", t("名前!"), i("並び順")),
    settings,
  ],
};

for (const s of SCHEMA.stock) s.columns.push(...(ADDED.stock[s.name] ?? []));

export const sheetOf = (kind: LedgerKind, name: string): Sheet => {
  const found = SCHEMA[kind].find((s) => s.name === name);
  if (!found) throw new Error(`シートがない: ${name}`);
  return found;
};
/** 番号の列。書き込む直前に決める（5.5） */
export const NUMBER_COLUMNS = { reagent: { sheet: "試薬", column: "管理番号" }, shelf: { sheet: "品目", column: "棚番号" } } as const;

export const INITIAL_SETTINGS: Record<LedgerKind, [string, string][]> = {
  funds: [
    ["台帳の版", String(LEDGER_VERSION.funds)],
    ["立替_期限日数", "14"],
    ["立替_事前承認の額", "500000"],
    ["カード_使えない月", "2,3"],
    ["カード_書類の期限日数", "14"],
    ["追う分類", ""],
    ["メール_名乗り", ""],
    ["メール_署名", ""],
    ["メール_納品先", ""],
    ["収集_日時", ""],
    ["収集_件数", ""],
    ["収集_結果", ""],
  ],
  stock: [["台帳の版", String(LEDGER_VERSION.stock)]],
};
export const INITIAL_VENDORS: Record<string, string>[] = [
  { 名前: "和研薬", 注文のしかた: "メール", 請求書も要る: "いいえ" },
  { 名前: "Amazon", 注文のしかた: "サイト", サイト: "https://www.amazon.co.jp/", 請求書も要る: "はい" },
];
