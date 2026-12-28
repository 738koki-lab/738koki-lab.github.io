/** ひな形に、架空の3行を書いたファイル。broken なら、単位と資産番号の形を抜く */
import { templateTables, toXlsx } from "../../src/core/export";

export function importFile(broken: boolean): Buffer {
  const tables = templateTables();
  const write = (name: string, values: Record<string, string | number>) => {
    const t = tables.find((x) => x.name === name)!;
    t.rows = [t.columns.map((c) => values[c.name.replace(/ ?\*$/, "")] ?? null)];
  };
  write("1本ずつ管理", { 品名: "取り込みの試薬", 型番: "AB-1", ...(broken ? {} : { 単位: "本" }), 未開封の数: 2, 開封中の数: 1, 開封日: "2026-11-20", KUCRS: "要らない" });
  write("数だけ管理", { 品名: "取り込みのチューブ", 単位: "袋", いまの在庫: 4, 下限: 2 });
  write("備品", { 資産番号: "Z000099999", "名称／規格": "取り込みの遠心機", 区分: "少額資産" });
  return Buffer.from(toXlsx(tables));
}
