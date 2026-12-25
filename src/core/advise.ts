/** どの研究費で買えるか（仕様 7.10）。 */
import { balance, deadlineOf, shiftOf, yearEnd, yen, type Book, type Fund, type Spend } from "./book";
import { fiscalYear } from "./time";

export interface Wish {
  amount: number;
  item: string;
  funds: string[];
  /** 例 2027-02。決めていなければ null */
  month: string | null;
  /** その月に動かせない */
  fixed: boolean;
}
export interface Advice {
  ok: { fund: Fund; left: number; after: number; deadline: string; over: number; reason: string }[];
  short: { fund: Fund; left: number; lack: number }[];
  out: { fund: Fund; reason: string }[];
}
const slash = (date: string) => date.split("-").map(Number).join("/");
const day = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;
const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

export function advise(book: Book, wish: Wish, today: string): Advice {
  const now = fiscalYear(today);
  const end = wish.fixed && wish.month ? monthEnd(wish.month) : null;
  const year = end ? Math.max(now, fiscalYear(end)) : now;
  const out: Advice = { ok: [], short: [], out: [] };
  const why = new Map<Fund, string>();
  for (const fund of book.funds.filter((f) => f.active && wish.funds.includes(f.id))) {
    const drop = (reason: string) => void out.out.push({ fund, reason });
    if (deadlineOf(fund, today) < today) drop("期限を過ぎました");
    else if (end && fund.end < end) drop("期限より後");
    else {
      const plans = book.allocs.filter((a) => a.fund === fund.id && a.year > now && a.year <= year);
      if (year > now && !fund.carries && !plans.some((a) => a.year === year && a.plan > 0)) {
        drop(`${year}年度の配分がまだ入っていません`);
        continue;
      }
      const base = balance(book, fund, year > now && !fund.carries ? year : now);
      const added = fund.carries ? plans : [];
      const sum = (list: typeof plans) => list.reduce((a, p) => a + p.plan - p.give, 0);
      const left = base.left + sum(added);
      const itemLeft = (base.items.find((i) => i.item === wish.item)?.left ?? 0) + sum(added.filter((a) => a.item === wish.item));
      if (wish.amount > left) {
        out.short.push({ fund, left, lack: wish.amount - left });
        continue;
      }
      const over = Math.max(0, wish.amount - itemLeft);
      const bought = { fund: fund.id, year, item: wish.item, amount: wish.amount, goods: false } as Spend;
      const shift = shiftOf({ ...book, spends: [...book.spends, bought] }, fund, year);
      if (shift.kind === "ok" && shift.shift.judge === "承認が要る") {
        drop("流用の上限を超える");
        continue;
      }
      if (over && fund.kind === "科研費以外" && fund.shift === "できない") {
        drop("費目の残りが足りない");
        continue;
      }
      const deadline = year === now ? deadlineOf(fund, today) : fund.carries || fund.end < yearEnd(year) ? fund.end : yearEnd(year);
      if (over) {
        const span = year === now ? "今年度の" : fund.carries ? `${year}年度までの` : `${year}年度の`;
        const head = `${span}${wish.item}の計画を ${yen(over)} 超えます`;
        why.set(
          fund,
          fund.kind !== "科研費以外" && !fund.lead
            ? `${head}。費目の変更は、代表者に確かめてください。`
            : shift.kind === "ok"
              ? `${head}が、承認なしで流用できる範囲です。`
              : shift.kind === "incomplete"
                ? `${head}。流用の範囲に収まるかは、全期間の計画額を入れると分かります。`
                : `${head}が、費目の変更に制限はありません。`,
        );
      }
      out.ok.push({ fund, left, after: left - wish.amount, deadline, over, reason: "" });
    }
  }
  out.ok.sort((a, b) => a.deadline.localeCompare(b.deadline) || b.left - a.left);
  out.ok.forEach((r, i) => {
    const kind = r.fund.kind === "科研費（補助金）" ? "補助金" : r.fund.kind === "科研費（基金）" ? "基金" : "研究費";
    const first = i === 0;
    r.reason =
      why.get(r.fund) ??
      (first && r.deadline <= yearEnd(now)
        ? `${day(r.deadline)}までに使う${kind}なので、先に使う候補にしました。`
        : first && out.ok.length > 1
          ? `期限がいちばん近い（${slash(r.deadline)}）ので、先に使う候補にしました。`
          : r.fund.carries && r.deadline > yearEnd(now)
            ? "買えます。翌年度も使えるので、残しておくこともできます。"
            : "買えます。");
  });
  return out;
}
/** 再発注で使う研究費の候補（仕様 8.3 ホーム）。 */
export function suggestFund(book: Book, last: string | null, amount: number, today: string): Fund | null {
  const active = book.funds.filter((f) => f.active);
  const before = active.find((f) => f.id === last);
  if (before && deadlineOf(before, today) >= today && balance(book, before, fiscalYear(today)).left >= amount) return before;
  return advise(book, { amount, item: "物品費", funds: active.map((f) => f.id), month: null, fixed: false }, today).ok[0]?.fund ?? null;
}
