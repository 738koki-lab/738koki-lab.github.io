import { useEffect } from "react";
import { takeOpened } from "../core/google/oauth";
import { useWide } from "./device";
import { dialogOpen, DialogHost, Toast } from "./dialog";
import { Icon, Logo, type IconName } from "./icons";
import { isShared } from "./lock";
import { nav, useView, type Page, type View } from "./nav";
import { openNumber } from "./open-number";
import { Entry } from "./Entry";
import { FundEdit } from "./FundEdit";
import { Funds } from "./Funds";
import { Home } from "./Home";
import { Import } from "./Import";
import { ItemPage, OwnReagent } from "./ItemForm";
import { Labels } from "./Labels";
import { PageHead } from "./PageHead";
import { useStock } from "./parts";
import { Reagents } from "./Reagents";
import { Receive } from "./Receive";
import { Reorder } from "./Reorder";
import { AssetEdit, Assets } from "./Assets";
import { SharedApp } from "./Shared";
import { useNotices } from "./Notices";
import { Supplies } from "./Supplies";
import { Wish, WishEdit } from "./Wish";
import { SpendPage } from "./Spend";
import { Trash } from "./Trash";
import { Vendor } from "./Vendor";
import { Scan } from "./Scan";
import { engine, useEngine } from "./services";
import { Settings } from "./Settings";
import { SyncPage, SyncStatus, useSyncState } from "./SyncStatus";
import { TestLabel } from "./TestLabel";
import s from "./ui.module.css";
import { applyUpdate, useUpdateReady } from "./update";

const MENU: { page: Page; name: string; icon: IconName}[] = [
  { page: "home", name: "ホーム", icon: "home" },
  { page: "funds", name: "研究費", icon: "funds" },
  { page: "spend", name: "購入・支出", icon: "spend" },
  { page: "wish", name: "購入候補", icon: "wish" },
  { page: "reorder", name: "再発注", icon: "reorder" },
  { page: "reagents", name: "試薬", icon: "reagents" },
  { page: "supplies", name: "消耗品", icon: "supplies" },
  { page: "assets", name: "備品", icon: "assets" },
];
const TABS: { page: Page; name: string; icon: IconName }[] = [
  { page: "home", name: "ホーム", icon: "home" },
  { page: "spend", name: "支出", icon: "spend" },
  { page: "stock", name: "在庫", icon: "reagents" },
  { page: "assets", name: "備品", icon: "assets" },
];
/** 詳しい画面を開いている間も、メニューでは元の項目を選んだ状態にする */
function parentOf({ page, tab }: View, wide: boolean): Page {
  const stock = (p: Page): Page => (wide ? p : "stock");
  switch (page) {
    case "fund-edit":
      return "funds";
    case "entry":
      return "spend";
    case "vendor":
    case "trash":
    case "test-label":
    case "import":
      return "settings";
    case "wish-edit":
      return "wish";
    case "asset-edit":
      return "assets";
    case "reagents":
    case "own":
    case "receive":
      return stock("reagents");
    case "supplies":
      return stock("supplies");
    case "item":
    case "labels":
      return stock(tab ? "supplies" : "reagents");
    default:
      return page;
  }
}

/** 共用の端末では、記録だけの画面にする */
export function App() {
  return isShared() ? <SharedRoot /> : <FullApp />;
}
function SharedRoot() {
  const { page } = useView();
  useOpened();
  const ready = useUpdateReady();
  useEffect(() => void (ready && page === "home" && applyUpdate()), [ready, page]);
  return (
    <>
      {page === "scan" ? <Scan /> : <SharedApp />}
      <Toast />
      <DialogHost />
    </>
  );
}
/** QR コードから開いたとき */
function useOpened() {
  useEffect(() => {
    const opened = takeOpened();
    if (opened) void openNumber(opened);
  }, []);
}
function FullApp() {
  const view = useView();
  const { page, id } = view;
  const wide = useWide();
  useOpened();
  // PC では、一覧の上に詳しい内容を重ねるので、位置を動かさない
  const place = wide && ["spend", "reagents", "supplies", "assets", "wish"].includes(page) ? page : `${page}/${id ?? ""}`;
  useEffect(() => void window.scrollTo(0, 0), [place]);
  useEffect(() => {
    if (!wide) return;
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || dialogOpen() || document.querySelector("dialog[open]")) return;
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "/") {
        e.preventDefault();
        void (nav.current().page === "home" ? Promise.resolve() : nav.push({ page: "home" })).then(() => setTimeout(() => document.getElementById("search")?.focus()));
      } else if (e.key === "n" && engine.getSnapshot().phase === "ready" && nav.current().page !== "entry") {
        e.preventDefault();
        void nav.push({ page: "entry" });
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [wide]);
  return (
    <>
      {page === "scan" ? <Scan /> : null}
      <div className={s.app} inert={page === "scan"}>
        {wide && <Side current={parentOf(view, true)} />}
        <main className={s.main}>
          <div className={s.wrap}>
            <Bars wide={wide} />
            <Content page={page} />
          </div>
        </main>
        {!wide && <Tabs current={parentOf(view, false)} />}
      </div>
      <Toast />
      <DialogHost />
    </>
  );
}

function Side({ current }: { current: Page }) {
  const wanted = useStock().requests.filter((r) => r.state === "依頼中").length;
  const notices = useNotices().length;
  const item = (p: Page, name: string, icon: IconName) => (
    <button key={p} className={s.item} aria-current={current === p ? "page" : undefined} onClick={() => void nav.push({ page: p })}>
      <Icon name={icon} size={18} />
      {name}
      {p === "home" && notices > 0 && <b className={s.badge}>{notices}</b>}
      {p === "reorder" && wanted > 0 && <b className={s.badge}>{wanted}</b>}
    </button>
  );
  return (
    <nav aria-label="メイン" className={s.side}>
      <div className={s.brand}>
        <Logo />
        ラボ台帳
      </div>
      {MENU.map((m) => item(m.page, m.name, m.icon))}
      <div className={s.spring} />
      {item("settings", "設定", "settings")}
      <SyncStatus />
    </nav>
  );
}
function Tabs({ current }: { current: Page }) {
  const tab = ({ page: p, name, icon }: (typeof TABS)[number]) => (
    <button key={p} className={s.tab} aria-current={current === p ? "page" : undefined} onClick={() => void nav.push({ page: p })}>
      <Icon name={icon} size={24} />
      {name}
    </button>
  );
  return (
    <nav aria-label="メイン" className={s.tabs}>
      {TABS.slice(0, 2).map(tab)}
      <button className={s.scanTab} onClick={() => void nav.push({ page: "scan" })}>
        <Icon name="scan" size={32} />
        読み取る
      </button>
      {TABS.slice(2).map(tab)}
    </nav>
  );
}

/** 画面の上に出す帯。 */
function Bars({ wide }: { wide: boolean }) {
  const ready = useUpdateReady();
  const { ops, readOnly, phase } = useEngine();
  const { page } = useView();
  const { tone } = useSyncState();
  const old = ops.some((o) => Date.now() - o.createdAt >= 86_400_000);
  return (
    <>
      {ready && (
        <div className={s.bar} data-tone="good">
          新しい版があります。
          <button className={s.text} onClick={applyUpdate}>
            更新する
          </button>
        </div>
      )}
      {readOnly && <div className={s.bar}>台帳のほうが新しい版です。アプリを更新してください。それまでは、記録を送りません。</div>}
      {old && <div className={s.bar}>24時間以上、送れていない記録があります。つなぎ直してください。</div>}
      {!wide && tone !== "good" && phase !== "unlinked" && page !== "sync" && <SyncStatus />}
    </>
  );
}

function Content({ page }: { page: Page }) {
  const wide = useWide();
  const { tab } = useView();
  switch (page) {
    case "home":
      return <Home />;
    case "funds":
      return <Funds />;
    case "fund-edit":
      return <FundEdit />;
    case "spend":
      return <SpendPage />;
    case "entry":
      return <Entry />;
    case "vendor":
      return <Vendor />;
    case "trash":
      return <Trash />;
    case "settings":
      return (
        <>
          <PageHead title="設定" back={!wide} />
          <Settings />
        </>
      );
    case "test-label":
      return <TestLabel />;
    case "sync":
      return <SyncPage />;
    case "menu":
      return <Menu />;
    case "scan":
      return null;
    case "stock":
    case "reagents":
      return <Reagents key={tab ?? ""} />;
    case "supplies":
      return <Supplies />;
    case "own":
      return <OwnReagent />;
    case "item":
      return <ItemPage />;
    case "receive":
      return <Receive />;
    case "labels":
      return <Labels />;
    case "reorder":
      return <Reorder />;
    case "wish":
      return <Wish />;
    case "wish-edit":
      return <WishEdit />;
    case "assets":
      return <Assets />;
    case "asset-edit":
      return <AssetEdit />;
    case "import":
      return <Import />;
  }
}

const Menu = () => (
  <>
    <PageHead title="メニュー" back />
    <ul>
      {[...MENU.filter((m) => ["funds", "wish", "reorder"].includes(m.page)), { page: "settings" as const, name: "設定", icon: "settings" as const }].map((m) => (
        <li key={m.page} className={s.section}>
          <button className={s.item} onClick={() => void nav.push({ page: m.page })}>
            <Icon name={m.icon} />
            {m.name}
          </button>
        </li>
      ))}
    </ul>
  </>
);

