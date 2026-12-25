import { expect, test } from "vitest";
import { changePassword, createLock, expired, fromProps, openLock, openWithPasskey, seal, toProps, unseal, wrapWithPasskey } from "../../src/core/lock";
import { plain, setKey, store } from "../../src/core/store";

test("正しいパスワードだけで開き、変えたあとも中身を読める", async () => {
  const { record, opened } = await createLock("ひみつの番号", 1000);
  const { key, raw: secret } = opened;
  const box = await seal(key, { 金額: 12400 });
  expect(await openLock(record, "ちがう番号")).toBeNull();
  expect(await unseal((await openLock(record, "ひみつの番号"))!.key, box)).toEqual({ 金額: 12400 });
  expect(await changePassword(record, "ちがう番号", "あたらしい番号")).toBeNull();
  const next = (await changePassword(record, "ひみつの番号", "あたらしい番号"))!;
  expect(await openLock(next, "ひみつの番号")).toBeNull();
  expect(await unseal((await openLock(next, "あたらしい番号"))!.key, box)).toEqual({ 金額: 12400 });
  expect(key.extractable).toBe(false);

  // ドライブに置いて、ほかの端末で開く
  const props = toProps(next);
  for (const [k, v] of Object.entries(props)) expect(new TextEncoder().encode(k + v).length).toBeLessThanOrEqual(124);
  const there = fromProps(props, 60)!;
  expect(there).toEqual({ ...next, minutes: 60 });
  expect(await unseal((await openLock(there, "あたらしい番号"))!.key, box)).toEqual({ 金額: 12400 });
  expect(fromProps({ ...props, salt: "%" }, 15)).toBeNull();
  expect(fromProps({}, 15)).toBeNull();

  // パスキーの値が違えば開かない
  const [good, bad] = [new Uint8Array(32).fill(7), new Uint8Array(32).fill(8)];
  const wrapped = await wrapWithPasskey(secret, good);
  expect(await unseal((await openWithPasskey(wrapped, good))!, box)).toEqual({ 金額: 12400 });
  expect(await openWithPasskey(wrapped, bad)).toBeNull();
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

  const {
    record,
    opened: { key },
  } = await createLock("123456", 1000);
  expect(await plain.setUp(record, key)).toBe(true);
  expect(await plain.setUp(record, key)).toBe(false);
  setKey(key);
  expect(await store.get("link")).toEqual(link);
  expect(await store.ops()).toEqual([op]);
  const { text } = await raw();
  for (const word of ["example.com", "f1", "createdAt"]) expect(text).not.toContain(word);

  // 鍵を替えても、中身と送信待ちは残り、前のパスキーは消える
  await plain.put("passkey", {} as never);
  const other = await createLock("654321", 1000);
  await plain.rekey(other.record, other.opened.key);
  await expect(store.get("link")).rejects.toThrow();
  setKey(other.opened.key);
  expect([await store.get("link"), await store.ops(), await plain.get("passkey")]).toEqual([link, [op], undefined]);

  await store.clear();
  expect([await store.get("link"), await store.ops(), !!(await plain.get("lock"))]).toEqual([undefined, [], true]);
  await plain.wipe();
  expect(await plain.get("lock")).toBeUndefined();
});
