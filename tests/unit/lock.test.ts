import { expect, test } from "vitest";
import { changePassword, createLock, expired, openLock, seal, unseal } from "../../src/core/lock";
import { plain, setKey, store } from "../../src/core/store";

test("正しいパスワードだけで開き、変えたあとも中身を読める", async () => {
  const { record, key } = await createLock("ひみつの番号", 1000);
  const box = await seal(key, { 金額: 12400 });
  expect(await openLock(record, "ちがう番号")).toBeNull();
  expect(await unseal((await openLock(record, "ひみつの番号"))!, box)).toEqual({ 金額: 12400 });
  expect(await changePassword(record, "ちがう番号", "あたらしい番号")).toBeNull();
  const next = (await changePassword(record, "ひみつの番号", "あたらしい番号"))!;
  expect(await openLock(next, "ひみつの番号")).toBeNull();
  expect(await unseal((await openLock(next, "あたらしい番号"))!, box)).toEqual({ 金額: 12400 });
  expect(key.extractable).toBe(false);
});

test("決めた時間か、時計が大きく戻ったときにロックする", () => {
  const now = 1e12;
  expect(expired(now - 899_999, 15, now)).toBe(false);
  expect(expired(now - 900_000, 15, now)).toBe(true);
  expect(expired(now + 61_000, 15, now)).toBe(true);
});

/** IndexedDB の中身を、そのまま読む */
const raw = async () => {
  const db = await new Promise<IDBDatabase>((done) => (indexedDB.open("lab-ledger").onsuccess = (e) => done((e.target as IDBOpenDBRequest).result)));
  const all = (name: string) => new Promise<unknown[]>((done) => (db.transaction(name).objectStore(name).getAll().onsuccess = (e) => done((e.target as IDBRequest<unknown[]>).result)));
  const values = [...(await all("kv")), ...(await all("ops"))];
  return { db, text: values.map((v) => JSON.stringify(v, (_, x: unknown) => (x instanceof ArrayBuffer ? new TextDecoder("latin1").decode(x) : x))).join() };
};

test("暗号化せずに残っていたものを引き継ぎ、読める形では残さない", async () => {
  await expect(store.put("link", { account: "x", files: { funds: "", stock: "" } })).rejects.toThrow();
  await plain.get("halted"); // データベースを作らせる
  const link = { account: "me@example.com", files: { funds: "f1", stock: "s1" } };
  const op = { id: "01A", createdAt: 1, label: "名乗りを変える", parts: [] };
  const { db } = await raw();
  await new Promise((done) => {
    const tx = db.transaction(["kv", "ops"], "readwrite");
    tx.objectStore("kv").put(link, "link");
    tx.objectStore("ops").put(op);
    tx.oncomplete = done;
  });
  expect((await raw()).text).toContain("me@example.com");

  const { record, key } = await createLock("123456", 1000);
  expect(await plain.setUp(record, key)).toBe(true);
  expect(await plain.setUp(record, key)).toBe(false);
  setKey(key);
  expect(await store.get("link")).toEqual(link);
  expect(await store.ops()).toEqual([op]);
  const { text } = await raw();
  for (const word of ["example.com", "f1", "createdAt"]) expect(text).not.toContain(word);

  await store.clear();
  expect([await store.get("link"), await store.ops(), !!(await plain.get("lock"))]).toEqual([undefined, [], true]);
  await plain.wipe();
  expect(await plain.get("lock")).toBeUndefined();
});
