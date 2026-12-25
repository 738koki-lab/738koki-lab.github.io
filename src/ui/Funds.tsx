import { useState } from "react";
import { addRow, balance, deadlineOf, deadlineText, editRow, isOrdered, monthDay, PRIOR, shiftRule, shiftText, statusOf, trashFund, yen, type Book, type Fund } from "../core/book";
import { parseYen } from "../core/money";
import { fiscalYear, isoJst } from "../core/time";
import { ulid } from "../core/ulid";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { Icon } from "./icons";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { comma, Modal, Money, save, StatusTags, TextField, todayJst, useBook } from "./parts";
import { engine, useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const longDate = (date: string) => date.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日");

export function Funds() {
  const { phase } = useEngine();
  const book = useBook();
  const { id } = useView();
  const wide = useWide();
  const [ended, setEnded] = useState(false);
  const active = book.funds.filter((f) => f.active);
  const closed = book.funds.filter((f) => !f.active);
  const fund = book.funds.find((f) => f.id === id) ?? active[0] ?? closed[0];
  const add = (
    <button className={s.line} onClick={() => void nav.push({ page: "fund-edit" })}>
      研究費を追加
    </button>
  );
  if (phase !== "ready" || !fund)
    return (
      <>
        <PageHead title="研究費" back={!wide} />
        {phase !== "ready" ? (
          <ConnectPanel />
        ) : (
          <section className={s.card}>
            <p>まだ研究費がありません。はじめに研究費を追加します。</p>
            {add}
          </section>
        )}
      </>
    );
  const shown = ended || !fund.active ? book.funds : active;
  return (
    <>
      {!wide && <PageHead title="研究費" back />}
      <div className={l.switcher}>
        <nav aria-label="研究費を選ぶ">
          {shown.map((f) => (
            <button key={f.id} className={l.pill} aria-current={f === fund ? "true" : undefined} onClick={() => void nav.replace({ page: "funds", id: f.id })}>
              <span className={l.swatch} data-color={f.color} />
              {f.name}
            </button>
          ))}
          {closed.length > 0 && shown !== book.funds && (
            <button className={s.text} onClick={() => setEnded(true)}>
              終了した研究費 {closed.length}件
            </button>
          )}
        </nav>
        {add}
      </div>
      <FundView key={fund.id} fund={fund} book={book} />
    </>
  );
}

function FundView({ fund, book }: { fund: Fund; book: Book }) {
  const today = todayJst();
  const now = fiscalYear(today);
  const first = fiscalYear(fund.start);
  const last = Math.max(first, Math.min(fiscalYear(fund.end), now));
  const [year, setYear] = useState(Math.min(Math.max(now, first), last));
  const [closing, setClosing] = useState(false);
  const years = Array.from({ length: last - first + 1 }, (_, i) => last - i);
  const b = balance(book, fund, year);
  const shift = shiftText(book, fund, year);
  const span = fiscalYear(fund.end) - first + 1;
  const spends = book.spends.filter((x) => x.fund === fund.id && x.year === year);
  const planned = book.allocs.filter((a) => a.fund === fund.id && (fund.kind !== "科研費（補助金）" || a.year === year)).reduce((a, x) => a + x.plan, 0);
  const total = fund.kind === "科研費（補助金）" ? planned : (fund.total ?? planned);
  const deadline = deadlineOf(fund, today);
  const report = fund.row.cells["次の報告の期限"] as string | null;
  const facts: [string, string][] = [
    ["使える期間", `${longDate(fund.start)}〜${longDate(fund.end)}`],
    ["期限", `${longDate(deadline)}（${deadlineText(deadline, today).text}）`],
    ["年度末の残り", fund.carries ? "翌年度に続けて使える" : "使えなくなる"],
    ["費目間の流用", shiftRule(fund, total)],
    ...(report ? [["次の報告", `${longDate(report)}まで（${fund.row.cells["次の報告"] ?? "報告書"}）`] as [string, string]] : []),
    ...(fund.row.cells["課題番号"] ? [["課題番号", String(fund.row.cells["課題番号"])] as [string, string]] : []),
    ...(fund.row.cells["使いみち"] ? [["使いみち", String(fund.row.cells["使いみち"])] as [string, string]] : []),
  ];
  const whole = Math.max(b.alloc, b.used + b.ordered, 1);
  const width = (n: number) => ({ width: `${(Math.max(0, n) / whole) * 100}%` });
  return (
    <>
      <header className={l.fundHead}>
        <div>
          <h1>{fund.name}</h1>
          <p className={s.sub}>
            {fund.kind}
            {fund.kind === "科研費以外" ? "" : `の${fund.lead ? "代表" : "分担"}課題`}
            {fund.active ? "" : "（終了）"}。{span > 1 ? `${year}年度は${span}年間の${year - first + 1}年目です。` : `${year}年度の1年間です。`}
          </p>
        </div>
        <div className={s.actions}>
          {years.length > 1 && (
            <select className={l.select} aria-label="年度" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}年度
                </option>
              ))}
            </select>
          )}
          <button className={s.quiet} onClick={() => void nav.push({ page: "fund-edit", id: fund.id })}>
            編集
          </button>
          <button className={s.quiet} onClick={() => setClosing(true)}>
            終了・削除
          </button>
        </div>
      </header>
      <section aria-label="使える額">
        <div className={l.equation}>
          <div>
            <span className={l.label}>
              {year}年度に使える配分{b.carry ? `（繰越 ${comma(b.carry)} を含む）` : ""}
            </span>
            <Money n={b.alloc} />
          </div>
          <i aria-hidden="true">−</i>
          <div>
            <span className={l.label}>使用済み</span>
            <Money n={b.used} />
          </div>
          <i aria-hidden="true">−</i>
          <div>
            <span className={l.label}>発注中</span>
            <Money n={b.ordered} />
          </div>
          <i aria-hidden="true">＝</i>
          <div className={l.answer}>
            <span className={l.label}>使える額</span>
            <Money n={b.left} />
          </div>
        </div>
        <span className={l.bar} data-fat data-color={fund.color}>
          {b.items.map((i, n) => i.used > 0 && <span key={i.item} className={l.shade} data-shade={Math.min(n, 4)} style={width(i.used)} />)}
          {b.ordered > 0 && <span className={l.ordered} style={width(b.ordered)} />}
        </span>
      </section>
      {b.carryGap ? (
        <p className={s.warn}>
          入れた繰越額は、前の年度の残りより {yen(Math.abs(b.carryGap))} {b.carryGap > 0 ? "多く" : "少なく"}なっています。
          {b.orderedBefore ? `前の年度に、発注中の支出が ${yen(b.orderedBefore)} 残っています。` : ""}
        </p>
      ) : null}
      <div className={l.fundBody} data-color={fund.color}>
        <div className={l.mainColumn}>
          <section>
            <h2 className={l.heading}>費目ごとの残り</h2>
            <div className={l.scroll}>
              <table className={l.table}>
                <thead>
                  <tr>
                    <th scope="col">費目</th>
                    {["計画", "使用済み", "発注中", "残り"].map((h) => (
                      <th key={h} scope="col" className={l.right}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.items.map((i, n) => (
                    <tr key={i.item}>
                      <th scope="row">
                        <span className={l.fund}>
                          <span className={`${l.swatch} ${l.shade}`} data-shade={Math.min(n, 4)} />
                          {i.item}
                        </span>
                      </th>
                      <td className={l.right}>{comma(i.alloc)}</td>
                      <td className={l.right}>{comma(i.used)}</td>
                      <td className={l.right}>{comma(i.ordered)}</td>
                      <td className={`${l.right} ${l.strong}`}>
                        <Money n={i.left} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">合計</th>
                    {[b.alloc, b.used, b.ordered, b.left].map((x, i) => (
                      <td key={i} className={l.right}>
                        {comma(x)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
            {shift && (
              <p className={shift.warn ? s.warn : l.fine}>
                {!shift.warn && <Icon name="check" size={18} />}
                {shift.text}
              </p>
            )}
          </section>
          <section>
            <div className={l.sectionHead}>
              <h2>購入・支出</h2>
              {spends.length > 0 && (
                <button className={s.text} onClick={() => void nav.push({ page: "spend", filter: { fund: fund.id, year } })}>
                  {year}年度の{spends.length}件を見る
                </button>
              )}
            </div>
            {spends.length ? (
              <ul className={l.brief}>
                {spends.slice(0, 5).map((x) => (
                  <li key={x.id}>
                    <button onClick={() => void nav.push({ page: "spend", id: x.id })}>
                      <span>{monthDay(x.date)}</span>
                      <strong>{x.name}</strong>
                      <span className={l.briefItem}>{x.item}</span>
                      <StatusTags list={statusOf(x, book).slice(0, 1)} />
                      <Money n={x.amount} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={l.none}>{year}年度の支出は、まだありません。</p>
            )}
          </section>
        </div>
        <div className={l.sideColumn}>
          <section>
            <h2 className={l.heading}>この研究費の決まり</h2>
            <dl className={l.facts}>
              {facts.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </section>
          <University book={book} fund={fund} />
          <Months book={book} fund={fund} year={year} />
        </div>
      </div>
      {closing && <Closing fund={fund} onClose={() => setClosing(false)} />}
    </>
  );
}

function Months({ book, fund, year }: { book: Book; fund: Fund; year: number }) {
  const spends = book.spends.filter((x) => x.fund === fund.id && x.year === year && !isOrdered(x));
  const prior = spends.filter((x) => x.name === PRIOR).reduce((a, x) => a + x.amount, 0);
  const others = spends.filter((x) => x.name !== PRIOR);
  const outside = others.filter((x) => fiscalYear(x.date) !== year).reduce((a, x) => a + x.amount, 0);
  const months = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((m) => ({ m, n: others.filter((x) => fiscalYear(x.date) === year && Number(x.date.slice(5, 7)) === m).reduce((a, x) => a + x.amount, 0) }));
  const top = Math.max(1, ...months.map((x) => x.n));
  return (
    <section>
      <h2 className={l.heading}>
        月ごとの使用額 <small>万円</small>
      </h2>
      <ul className={l.months}>
        {months.map(({ m, n }) => (
          <li key={m}>
            <span>{n ? (n / 10_000).toFixed(1) : ""}</span>
            <i style={{ height: `${(Math.max(0, n) / top) * 112}px` }} />
            <span aria-label={`${m}月`}>{m}</span>
          </li>
        ))}
      </ul>
      {prior !== 0 && <p className={s.sub}>このほかに、アプリを始める前の使用分が {yen(prior)} あります。</p>}
      {outside !== 0 && <p className={s.sub}>このほかに、日付が{year}年度の外の使用分が {yen(outside)} あります。</p>}
    </section>
  );
}

function Closing({ fund, onClose }: { fund: Fund; onClose: () => void }) {
  const { copies } = useEngine();
  const count = trashFund(copies.funds, fund.row, "x").filter((c) => c.type === "edit" && c.sheet === "購入・支出").length;
  const finish = async () => {
    await save(`${fund.name}を${fund.active ? "終了" : "使用中"}にする`, [editRow("研究費", fund.row, { 状態: fund.active ? "終了" : "使用中" })]);
    onClose();
  };
  const trash = async () => {
    await save(`${fund.name}をごみ箱に入れる`, trashFund(engine.getSnapshot().copies.funds, fund.row, isoJst(Date.now())), "ごみ箱に入れました");
    onClose();
    void nav.replace({ page: "funds" });
  };
  return (
    <Modal title={`${fund.name}を終了・削除`} onClose={onClose}>
      <div className={l.modalBody}>
        <section>
          <h3>{fund.active ? "終了にする" : "使用中に戻す"}</h3>
          <p>{fund.active ? "ホームと、支出の記録の選択から外します。記録は残り、あとで使用中に戻せます。" : "ホームと、支出の記録の選択に、また出します。"}</p>
          <button className={s.solid} onClick={() => void finish()}>
            {fund.active ? "終了にする" : "使用中に戻す"}
          </button>
        </section>
        <section>
          <h3>ごみ箱に入れる</h3>
          <p>計画額と、支出 {count}件も一緒に入ります。「設定」のごみ箱から、まとめて戻せます。</p>
          <button className={s.line} onClick={() => void trash()}>
            ごみ箱に入れる
          </button>
        </section>
      </div>
    </Modal>
  );
}

/** 大学の財務会計の残高との差（仕様 7.12） */
function University({ book, fund }: { book: Book; fund: Fund }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState(todayJst());
  const [error, setError] = useState("");
  const last = book.balances.find((r) => r.cells["研究費ID"] === fund.id);
  const b = balance(book, fund, fiscalYear(todayJst()));
  const gap = last ? Number(last.cells["残高"]) - (b.alloc - b.used) : 0;
  const submit = async () => {
    const n = parseYen(amount);
    if (n === null || !day) return setError("残高を数字で入れてください。");
    await save(`${fund.name}の大学の残高`, [addRow("大学の残高", ulid(Date.now()), { 研究費ID: fund.id, 確かめた日: day, 残高: n })]);
    setOpen(false);
    setAmount("");
    setError("");
  };
  return (
    <section>
      <h2 className={l.heading}>大学の残高との差</h2>
      {last ? (
        <p className={gap ? s.warn : l.fine}>
          {!gap && <Icon name="check" size={18} />}
          {gap ? `大学の残高のほうが ${yen(Math.abs(gap))} ${gap > 0 ? "多い" : "少ない"}` : "合っています"}
          （{longDate(String(last.cells["確かめた日"]))}に {yen(Number(last.cells["残高"]))}）
        </p>
      ) : (
        <p className={l.none}>大学の財務会計の残高を入れると、アプリとの差を出します。</p>
      )}
      {open ? (
        <form
          className={l.form}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className={l.fields}>
            <TextField label="大学の残高" money value={amount} onChange={setAmount} error={error || undefined} />
            <TextField label="確かめた日" type="date" value={day} onChange={setDay} />
          </div>
          <p className={s.sub}>配分から、使用済みを引いた額と比べます。発注中の分は引きません。</p>
          <div className={s.actions}>
            <button className={s.solid}>記録する</button>
            <button type="button" className={s.quiet} onClick={() => setOpen(false)}>
              やめる
            </button>
          </div>
        </form>
      ) : (
        <button className={s.line} onClick={() => setOpen(true)}>
          大学の残高を入れる
        </button>
      )}
    </section>
  );
}
