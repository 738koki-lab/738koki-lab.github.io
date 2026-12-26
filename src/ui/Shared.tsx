/** 共用の端末の画面。名前を選び、読んだラベルの開封、使い切り、取り出し、再発注の依頼だけを記録する。 */
import { useState, type ReactNode } from "react";
import { onHand, openOrder, openRequest, reagentState, unopenedOf, type Item, type Reagent } from "../core/stock";
import { ConnectPanel } from "./ConnectPanel";
import { say } from "./dialog";
import { Icon, Logo } from "./icons";
import { checkPassword, setShared } from "./lock";
import { nav, useView } from "./nav";
import { cancel, commit, context, itemSub, matches, missingItem, Modal, SearchBox, students, TextField, todayJst, useStock } from "./parts";
import { AskRequest, Danger, edit, orderText, StateMark } from "./Reagents";
import { useEngine } from "./services";
import { addStudent } from "./Share";
import { chooseName, chosenName, useChosenName } from "./shared-name";
import { recordMove } from "./Supplies";
import { SyncPage, SyncStatus, useSyncState } from "./SyncStatus";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export function SharedApp() {
  const { phase } = useEngine();
  const { page, id } = useView();
  const stock = useStock();
  const { tone } = useSyncState();
  const reagent = page === "reagents" && stock.reagents.find((r) => r.id === id);
  const supply = page === "supplies" && stock.items.get(id ?? "");
  return (
    <main className={`${s.main} ${l.shared}`}>
      <div className={s.wrap}>
        {page === "sync" ? (
          <SyncPage />
        ) : (
          <>
            {tone !== "good" && phase !== "unlinked" && <SyncStatus />}
            {phase !== "ready" ? <ConnectPanel /> : reagent ? <ReagentCard key={reagent.id} r={reagent} /> : supply ? <SupplyCard key={supply.id} item={supply} /> : <Start />}
          </>
        )}
      </div>
    </main>
  );
}

function Start() {
  const stock = useStock();
  const [query, setQuery] = useState("");
  const [leaving, setLeaving] = useState(false);
  const reagents = stock.reagents.filter((r) => !r.finished && matches(query, r.number, stock.items.get(r.item)?.name, stock.items.get(r.item)?.model));
  const supplies = [...stock.items.values()].filter((i) => i.kind === "消耗品" && matches(query, i.shelf, i.name, i.model));
  return (
    <>
      <h1 className={l.sharedBrand}>
        <Logo />
        試薬と消耗品の記録
      </h1>
      <button className={`${s.solid} ${l.sharedScan}`} onClick={() => void nav.push({ page: "scan" })}>
        <Icon name="scan" size={32} />
        ラベルを読み取る
      </button>
      <SearchBox label="品名で探す" placeholder="読み取れないときは、品名か番号で探す" value={query} onChange={setQuery} />
      {query.trim() && (
        <ul className={l.phoneSpends}>
          {reagents.slice(0, 30).map((r) => (
            <li key={r.id}>
              <button onClick={() => void nav.push({ page: "reagents", id: r.id })}>
                <strong>{stock.items.get(r.item)?.name ?? missingItem}</strong>
                <StateMark r={r} />
                <span className={l.mono}>{r.number}</span>
              </button>
            </li>
          ))}
          {supplies.slice(0, 30).map((i) => (
            <li key={i.id}>
              <button onClick={() => void nav.push({ page: "supplies", id: i.id })}>
                <strong>{i.name}</strong>
                <span>
                  残り{onHand(stock, i.id)}
                  {i.unit}
                </span>
                <span className={l.mono}>{i.shelf}</span>
              </button>
            </li>
          ))}
          {!reagents.length && !supplies.length && <li className={l.none}>当てはまるものはありません。</li>}
        </ul>
      )}
      <button className={s.text} onClick={() => setLeaving(true)}>
        共用をやめる
      </button>
      {leaving && <Leave onClose={() => setLeaving(false)} />}
    </>
  );
}
function Leave({ onClose }: { onClose: () => void }) {
  const [wrong, setWrong] = useState(false);
  return (
    <Modal title="共用をやめる" onClose={onClose}>
      <form
        className={`${l.modalBody} ${s.edit}`}
        onSubmit={async (e) => {
          e.preventDefault();
          if (await checkPassword(String(new FormData(e.currentTarget).get("password")))) await setShared(false);
          else setWrong(true);
        }}
      >
        <label>
          この端末のアカウントのマスターパスワード
          <input name="password" type="password" className={s.input} autoComplete="current-password" required />
        </label>
        {wrong && (
          <p role="alert" className={s.warn}>
            パスワードが違います。
          </p>
        )}
        <button className={s.solid}>やめる</button>
      </form>
    </Modal>
  );
}

function Names() {
  useEngine();
  const chosen = useChosenName();
  const [typing, setTyping] = useState<string | null>(null);
  const names = [...new Set([...students(), ...(chosen ? [chosen] : [])])];
  return (
    <div>
      <fieldset className={l.choice}>
        <legend>だれが記録しますか</legend>
        <div>
          {names.map((n) => (
            <label key={n} className={l.chip}>
              <input type="radio" name="who" checked={chosen === n} onChange={() => chooseName(n)} />
              <span>{n}</span>
            </label>
          ))}
          {typing === null && (
            <button className={s.text} onClick={() => setTyping("")}>
              名前を足す
            </button>
          )}
        </div>
      </fieldset>
      {typing !== null && (
        <form
          className={l.addName}
          onSubmit={(e) => {
            e.preventDefault();
            void addStudent(typing).then((n) => n && chooseName(n));
            setTyping(null);
          }}
        >
          <TextField label="名前" value={typing} onChange={setTyping} />
          <button className={s.line}>足す</button>
        </form>
      )}
    </div>
  );
}
/** 名前を選んでいるときだけ進む */
function named(work: () => void): void {
  if (!chosenName()) return say("先に、名前を選んでください");
  chooseName(chosenName()); // 続けて記録している間は、選び直さなくてよい
  work();
}
function Card({ number, name, sub, children }: { number: string; name: string; sub: string; children: ReactNode }) {
  return (
    <>
      <header className={l.cardHead}>
        <button className={s.round} aria-label="はじめの画面に戻る" onClick={() => void nav.back()}>
          <Icon name="back" />
        </button>
        <span className={l.mono}>{number}</span>
      </header>
      <article className={l.detail}>
        <header>
          <h2 className={l.itemName}>{name}</h2>
          <span className={s.sub}>{sub}</span>
        </header>
        {children}
        <button className={s.quiet} onClick={() => void nav.replace({ page: "scan" })}>
          ほかのラベルを読み取る
        </button>
      </article>
    </>
  );
}

function ReagentCard({ r }: { r: Reagent }) {
  const stock = useStock();
  const item = stock.items.get(r.item);
  const chosen = useChosenName();
  const [asking, setAsking] = useState(false);
  const [finished, setFinished] = useState<string | null>(null);
  const state = reagentState(r);
  const requested = item && openRequest(stock, item.id);
  const ordered = item && openOrder(context(), item.id);
  const name = `${item?.name ?? "試薬"}（${r.number}）`;
  const left = unopenedOf(stock, r.item);
  const lead = left ? `未開封の在庫が ${left}${item?.unit ?? ""}あります。` : "未開封の在庫はありません。";
  const open = () => void commit(`${name}の開封`, edit(r.id, { 開封日: todayJst(), 開封した人: chosenName() }), "開封を記録しました", () => edit(r.id, { 開封日: null, 開封した人: null }));
  const finish = async () => setFinished(await commit(`${name}の使い切り`, edit(r.id, { 使い切り日: todayJst(), 終わり方: "使い切り", 使い切った人: chosenName() })));
  return (
    <Card number={r.number || "番号待ち"} name={item?.name ?? missingItem} sub={item ? [item.maker, itemSub(item)].filter(Boolean).join("　") : ""}>
      {item && item.hazards.length > 0 && <Danger item={item} />}
      <StateMark r={r} />
      <Names />
      {state !== "使い切り" && (
        <button className={`${s.solid} ${s.big}`} disabled={!chosen} onClick={() => named(() => (state === "未開封" ? open() : void finish()))}>
          {state === "未開封" ? "開封を記録する" : "使い切りを記録する"}
        </button>
      )}
      {item &&
        (requested || ordered ? (
          <p className={s.sub}>{orderText(item, requested, ordered)}</p>
        ) : (
          <button className={`${s.line} ${s.big}`} disabled={!chosen} onClick={() => named(() => setAsking(true))}>
            再発注を依頼する
          </button>
        ))}
      {finished !== null && item && (
        <AskRequest
          item={item}
          title="使い切りを記録しました"
          lead={lead}
          cause="使い切り"
          number={r.number}
          requested={requested}
          ordered={ordered}
          onUndo={() => {
            const op = finished;
            setFinished(null);
            void cancel(op, `${name}の使い切り`, () => edit(r.id, { 使い切り日: null, 終わり方: null, 使い切った人: null }));
          }}
          onClose={() => setFinished(null)}
        />
      )}
      {asking && item && <AskRequest item={item} title="再発注を依頼する" lead={lead} cause="手で" number="" onClose={() => setAsking(false)} />}
    </Card>
  );
}

function SupplyCard({ item }: { item: Item }) {
  const stock = useStock();
  const chosen = useChosenName();
  const [asking, setAsking] = useState(false);
  const n = onHand(stock, item.id);
  const requested = openRequest(stock, item.id);
  const ordered = openOrder(context(), item.id);
  return (
    <Card number={item.shelf || "番号待ち"} name={item.name} sub={item.size}>
      <p className={l.large}>
        残り {n}
        {item.unit}
      </p>
      <Names />
      <button className={`${s.solid} ${s.big}`} disabled={!chosen || n <= 0} onClick={() => named(() => void recordMove(item, -1, "取り出した", `1${item.unit}取り出しました。残り${n - 1}${item.unit}。`))}>
        1つ取り出した
      </button>
      {requested || ordered ? (
        <p className={s.sub}>{orderText(item, requested, ordered)}</p>
      ) : (
        <button className={`${s.line} ${s.big}`} disabled={!chosen} onClick={() => named(() => setAsking(true))}>
          再発注を依頼する
        </button>
      )}
      {asking && <AskRequest item={item} title="再発注を依頼する" lead={`残りは ${n}${item.unit}です。`} cause="手で" number="" onClose={() => setAsking(false)} />}
    </Card>
  );
}
