import { expect, test } from "vitest";
import vectors from "../../docs/test-vectors.json";
import { BAD, readCell, writeCell } from "../../src/core/cells";
import { parseYen } from "../../src/core/money";
import { nextNumber, parseScanned, parseTyped } from "../../src/core/numbers";
import { ADDED, COMMON, SCHEMA } from "../../src/core/schema";
import { shouldReconnect, type ReconnectConditions } from "../../src/core/google/reconnect";
import { clockJst, dateFromSerial, dateJst, fiscalYear, isoJst, parseDate } from "../../src/core/time";
import { ulid } from "../../src/core/ulid";

test.each(vectors.年度)("年度 $日付", ({ 日付, 年度 }) => expect(fiscalYear(日付)).toBe(年度));
test.each(vectors.日付の通し番号)("通し番号 $値", ({ 値, 日付 }) => expect(dateFromSerial(値)).toBe(日付));
test.each(vectors.金額の読み取り)("金額 $入力", ({ 入力, 金額 }) => expect(parseYen(入力)).toBe(金額));
test.each(vectors.次の管理番号)("次の番号 $次", ({ いまある番号, 年度, 次 }) =>
  expect(nextNumber("reagent", 年度, いまある番号)).toBe(次),
);
test.each(vectors.読み取った文字)("読み取り $文字", ({ 文字, 番号 }) => expect(parseScanned(文字, "https://example.com")).toBe(番号));

test("棚番号は年度によらず続ける", () => expect(nextNumber("shelf", 2027, ["C-0007", "R26-0100"])).toBe("C-0008"));
test.each([
  ["51", "R26-0051"],
  ["５１", "R26-0051"],
  ["r25-0312", "R25-0312"],
  ["R25 312", "R25-0312"],
  ["c7", "C-0007"],
  ["C-0007", "C-0007"],
  ["0", null],
  ["abc", null],
])("手で入れた番号 %s", (typed, number) => expect(parseTyped(typed, 2026)).toBe(number));

test("日本時間の日付は、時差で1日ずれない", () => {
  const ms = Date.parse("2026-12-24T15:30:00Z");
  expect([dateJst(ms), clockJst(ms), isoJst(ms)]).toEqual(["2026-12-25", "00:30", "2026-12-25T00:30:00+09:00"]);
  expect([parseDate("2026/2/3"), parseDate("2026-02-30"), parseDate("12/24")]).toEqual(["2026-02-03", null, null]);
});

test("セルは、本人が直した値も読む", () => {
  const c = (type: Parameters<typeof readCell>[1]["type"], required = false) => ({ name: "x", type, required });
  expect(readCell(46380, c("date"))).toBe("2026-12-24");
  expect(readCell("12,400円", c("yen"))).toBe(12400);
  expect(readCell("たくさん", c("yen"))).toBe(BAD);
  expect(readCell(true, c("bool"))).toBe("はい");
  expect(readCell("使用中", c(["使用中", "終了"]))).toBe("使用中");
  expect(readCell("使用", c(["使用中", "終了"]))).toBe(BAD);
  expect([readCell("", c("text")), readCell("", c("text", true))]).toEqual([null, BAD]);
  expect(readCell(123, c("text"))).toBe("123");
  expect(writeCell("=1+1")).toEqual({ userEnteredValue: { stringValue: "=1+1" } });
  expect([writeCell(0), writeCell(null)]).toEqual([{ userEnteredValue: { numberValue: 0 } }, {}]);
});

test("ULID は作った順に並ぶ", () => {
  const list = [ulid(5000), ulid(5000), ulid(4000), ulid(6000)];
  expect(list).toEqual([...list].sort());
  expect(new Set(list).size).toBe(4);
  expect(list[0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test("どのシートも見出しが重ならず、記録には共通の6列がある", () => {
  for (const sheet of [...SCHEMA.funds, ...SCHEMA.stock]) {
    const names = sheet.columns.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    const added = (ADDED.stock[sheet.name] ?? []).length;
    if (sheet.name !== "設定") expect(names.slice(-6 - added, added ? -added : undefined)).toEqual(COMMON.map((c) => c.name));
  }
});

test("自動のつなぎ直しは、条件がすべてそろったときだけ", () => {
  const now = 10_000_000;
  const good: ReconnectConditions = { linked: true, hasToken: false, halted: false, online: true, visible: true, held: false, justShown: false, lastTriedAt: 0, lastTouchedAt: now - 30_000, now };
  expect(shouldReconnect(good)).toBe(true);
  for (const change of [{ linked: false }, { hasToken: true }, { halted: true }, { online: false }, { visible: false }, { held: true }, { lastTriedAt: now - 299_999 }, { lastTouchedAt: now - 29_999 }])
    expect(shouldReconnect({ ...good, ...change }), JSON.stringify(change)).toBe(false);
  expect(shouldReconnect({ ...good, lastTouchedAt: now, justShown: true })).toBe(true);
  expect(shouldReconnect({ ...good, lastTriedAt: now + 5000 })).toBe(true);
});
