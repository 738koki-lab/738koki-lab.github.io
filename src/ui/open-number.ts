import { keepOpened } from "../core/google/oauth";
import { TEST_NUMBER } from "../core/numbers";
import { say } from "./dialog";
import { nav } from "./nav";
import { context } from "./parts";
import { engine, hasToken, isDeparting } from "./services";

const find = (number: string) => {
  const { stock } = context();
  return number.startsWith("C") ? [...stock.items.values()].find((i) => i.shelf === number)?.id : stock.reagents.find((r) => r.number === number)?.id;
};
/** 番号の試薬か消耗品を開く。この端末の写しになければ、ほかの端末で作ったばかりかもしれないので、読み直してから探す */
export async function openNumber(number: string): Promise<void> {
  const scanning = nav.current().page === "scan";
  const show = (text: string) => {
    if (scanning) void nav.back();
    say(text);
  };
  if (number === TEST_NUMBER) return show("試しのラベルを読み取りました");
  let id = find(number);
  if (!id && hasToken() && navigator.onLine) {
    say("台帳を読み直しています");
    await engine.sync(["stock"]);
    id = find(number);
    // 待つ間に別の画面へ移っていたら、割り込まない
    if (scanning && nav.current().page !== "scan") return;
    if (id) say("");
  }
  if (!id && isDeparting()) return keepOpened(number);
  if (!id) return show(`${number} は、台帳に見つかりません${hasToken() ? "" : "。Google につながったあとに、もう一度読んでください"}`);
  const view = { page: number.startsWith("C") ? ("supplies" as const) : ("reagents" as const), id };
  void (scanning ? nav.replace(view) : nav.push(view));
}
