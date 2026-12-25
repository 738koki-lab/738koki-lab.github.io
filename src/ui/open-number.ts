import { TEST_NUMBER } from "../core/numbers";
import { say } from "./dialog";
import { nav } from "./nav";

/** 番号の試薬か消耗品を開く。段階1では、読み取れたことだけを知らせる。 */
export function openNumber(number: string): void {
  if (nav.current().page === "scan") void nav.back();
  if (number === TEST_NUMBER) return say("試しのラベルを読み取りました");
  say(`${number} を読み取りました。中身は、${number.startsWith("C") ? "段階5" : "段階3"}で開けるようになります`);
}
