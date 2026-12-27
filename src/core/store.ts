/**
 * IndexedDB への保存（仕様 6.1）。台帳の写し、送信待ち、つながりだけを置く。トークンは置かない。
 * この3つは暗号化して置く。鍵は setKey で受け取り、それまでは読み書きできない。
 * 送信待ちは1件ずつ別に持つので、2つの画面で同時に足しても、片方が消えることはない。
 */
import { seal, unseal, type Box, type LockRecord, type PasskeyRecord, type Session } from "./lock";
import type { LedgerKind } from "./schema";
import type { Copy, Operation } from "./sync/model";

export interface Link {
  account: string;
  files: Record<LedgerKind, string>;
}
export interface StoredCopy {
  copy: Copy;
  /** 最後に台帳と同じ内容になった時刻 */
  syncedAt: number;
}
interface Values {
  link: Link;
  "copy/funds": StoredCopy;
  "copy/stock": StoredCopy;
}
/** 暗号化しないもの。どれも台帳の中身を含まない */
interface Plain {
  lock: LockRecord;
  passkey: PasskeyRecord;
  session: Session;
  halted: boolean;
  /** 学生の端末だけにある。受け口の ID と鍵、記録に残す名前 */
  student: StudentLink;
}
export interface StudentLink {
  id: string;
  key: string;
  name: string;
}
type SealedOp = { id: string; box: Box };
export class StorageError extends Error {}

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("lab-ledger", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("kv");
      req.result.createObjectStore("ops", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      const reset = () => (opening = null);
      db.onclose = reset;
      db.onversionchange = () => {
        db.close();
        reset();
      };
      resolve(db);
    };
    req.onerror = req.onblocked = () => {
      opening = null;
      reject(new StorageError());
    };
  });
  return opening;
}

type Stores = { kv: IDBObjectStore; ops: IDBObjectStore };
async function run<T>(mode: IDBTransactionMode, work: (s: Stores) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(["kv", "ops"], mode, { durability: "strict" });
    const req = work({ kv: tx.objectStore("kv"), ops: tx.objectStore("ops") });
    tx.oncomplete = () => resolve(req?.result as T);
    tx.onerror = tx.onabort = () => reject(new StorageError());
  });
}

let key: CryptoKey | null = null;
/** ロックを外したときの鍵を受け取る。 */
export const setKey = (next: CryptoKey): void => void (key = next);
function needKey(): CryptoKey {
  if (!key) throw new StorageError("ロックされている");
  return key;
}
const sealOps = (list: Operation[]) => Promise.all(list.map(async (o): Promise<SealedOp> => ({ id: o.id, box: await seal(needKey(), o) })));

export const store = {
  async get<K extends keyof Values>(name: K): Promise<Values[K] | undefined> {
    const box = await run<Box | undefined>("readonly", ({ kv }) => kv.get(name));
    return box && unseal<Values[K]>(needKey(), box);
  },
  async put<K extends keyof Values>(name: K, value: Values[K]): Promise<void> {
    const box = await seal(needKey(), value);
    await run<void>("readwrite", ({ kv }) => void kv.put(box, name));
  },
  async ops(): Promise<Operation[]> {
    const list = await run<SealedOp[]>("readonly", ({ ops }) => ops.getAll());
    return Promise.all(list.map((o) => unseal<Operation>(needKey(), o.box)));
  },
  async putOps(...list: Operation[]): Promise<void> {
    const sealed = await sealOps(list);
    await run<void>("readwrite", ({ ops }) => sealed.forEach((o) => ops.put(o)));
  },
  deleteOp: (id: string) => run<void>("readwrite", ({ ops }) => void ops.delete(id)),
  /** 書き終えた結果を、写しと送信待ちに1回で反映する。 */
  async settle(kind: LedgerKind, copy: StoredCopy, finished: string | null, changed: Operation[]): Promise<void> {
    const [box, sealed] = await Promise.all([seal(needKey(), copy), sealOps(changed)]);
    await run<void>("readwrite", ({ kv, ops }) => {
      kv.put(box, `copy/${kind}`);
      sealed.forEach((o) => ops.put(o));
      if (finished) ops.delete(finished);
    });
  },
  /** つながり、写し、送信待ちを消す。パスワードは残す。 */
  clear: () =>
    run<void>("readwrite", ({ kv, ops }) => {
      for (const name of ["link", "copy/funds", "copy/stock"]) kv.delete(name);
      ops.clear();
    }),
};

export const plain = {
  get: <K extends keyof Plain>(name: K) => run<Plain[K] | undefined>("readonly", ({ kv }) => kv.get(name)),
  put: <K extends keyof Plain>(name: K, value: Plain[K]) => run<void>("readwrite", ({ kv }) => void kv.put(value, name)),
  delete: (name: keyof Plain) => run<void>("readwrite", ({ kv }) => void kv.delete(name)),
  /**
   * はじめてパスワードを決めたとき。0.1.0 が暗号化せずに残したものがあれば、一緒に暗号化する。
   * ほかの画面が先に決めていたら、何もせず false を返す。
   */
  async setUp(record: LockRecord, k: CryptoKey): Promise<boolean> {
    const names = ["link", "copy/funds", "copy/stock"];
    const old = await Promise.all(names.map((n) => run<unknown>("readonly", ({ kv }) => kv.get(n))));
    const oldOps = await run<Operation[]>("readonly", ({ ops }) => ops.getAll());
    const boxes = await Promise.all(old.map((v) => (v === undefined ? null : seal(k, v))));
    const sealed = await Promise.all(oldOps.map(async (o) => ({ id: o.id, box: await seal(k, o) })));
    let won = true;
    await run<void>("readwrite", ({ kv, ops }) => {
      const now = kv.get("lock");
      now.onsuccess = () => {
        if (now.result) return void (won = false);
        kv.put(record, "lock");
        names.forEach((n, i) => boxes[i] && kv.put(boxes[i], n));
        sealed.forEach((o) => ops.put(o));
      };
    });
    return won;
  },
  /** 鍵が変わったとき。残っているものを新しい鍵で書き直す。前の鍵を包んだパスキーは使えなくなる。 */
  async rekey(record: LockRecord, k: CryptoKey): Promise<void> {
    const names = ["link", "copy/funds", "copy/stock"] as const;
    const [old, oldOps] = await Promise.all([Promise.all(names.map((n) => store.get(n))), store.ops()]);
    const boxes = await Promise.all(old.map((v) => (v === undefined ? null : seal(k, v))));
    const sealed = await Promise.all(oldOps.map(async (o) => ({ id: o.id, box: await seal(k, o) })));
    await run<void>("readwrite", ({ kv, ops }) => {
      kv.put(record, "lock");
      kv.delete("session");
      kv.delete("passkey");
      names.forEach((n, i) => boxes[i] && kv.put(boxes[i], n));
      sealed.forEach((o) => ops.put(o));
    });
  },
  /** パスワードを忘れたとき。この端末に残したものを全部消す。 */
  wipe: () =>
    run<void>("readwrite", ({ kv, ops }) => {
      kv.clear();
      ops.clear();
    }),
};
