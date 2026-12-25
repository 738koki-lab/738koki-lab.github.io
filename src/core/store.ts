/**
 * IndexedDB への保存（仕様 6.1）。台帳の写し、送信待ち、つながりだけを置く。トークンは置かない。
 * 送信待ちは1件ずつ別に持つので、2つの画面で同時に足しても、片方が消えることはない。
 */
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
  halted: boolean;
  "copy/funds": StoredCopy;
  "copy/stock": StoredCopy;
}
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

export const store = {
  get: <K extends keyof Values>(key: K) => run<Values[K] | undefined>("readonly", ({ kv }) => kv.get(key)),
  put: <K extends keyof Values>(key: K, value: Values[K]) => run<void>("readwrite", ({ kv }) => void kv.put(value, key)),
  ops: () => run<Operation[]>("readonly", ({ ops }) => ops.getAll()),
  putOps: (...list: Operation[]) => run<void>("readwrite", ({ ops }) => list.forEach((o) => ops.put(o))),
  deleteOp: (id: string) => run<void>("readwrite", ({ ops }) => void ops.delete(id)),
  /** 書き終えた結果を、写しと送信待ちに1回で反映する。 */
  settle: (kind: LedgerKind, copy: StoredCopy, finished: string | null, changed: Operation[]) =>
    run<void>("readwrite", ({ kv, ops }) => {
      kv.put(copy, `copy/${kind}`);
      changed.forEach((o) => ops.put(o));
      if (finished) ops.delete(finished);
    }),
  clear: () =>
    run<void>("readwrite", ({ kv, ops }) => {
      kv.clear();
      ops.clear();
    }),
};
