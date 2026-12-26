/** Drive API と Sheets API の模型。使っている範囲だけを、本物と同じ URL・応答で再現する。 */
type Cell = string | number | boolean | null;
interface FakeSheet {
  sheetId: number;
  title: string;
  rows: Cell[][];
  columnCount: number;
}
interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  modified: number;
  trashed: boolean;
  appProperties: Record<string, string>;
  parents: string[];
  sheets: FakeSheet[];
  owner?: string;
  people?: { id: string; type: string; role: string; emailAddress: string }[];
}
interface Reply {
  status: number;
  body: string;
}
type Req = Record<string, any>;

export class FakeGoogle {
  files = new Map<string, FakeFile>();
  account = "me@example.com";
  tokens = new Set(["token-1"]);
  log: string[] = [];
  mails: { to: string; text: string }[] = [];
  /** 次の応答を失敗させる。0 は通信の失敗 */
  failures: { match: RegExp; status: number; body?: string; afterWrite?: boolean }[] = [];
  /** 応答の直前に割り込む。別の端末の動きを差し込む */
  before: ((line: string) => void) | null = null;
  private clock = 1;
  private prefix = "file";
  /** 共有した側。ここにあるファイルは、共有されて、本人が選んだものだけが開ける */
  private host: FakeGoogle | null = null;

  /** 別の Google アカウント */
  guest(account: string): FakeGoogle {
    const g = new FakeGoogle();
    Object.assign(g, { account, prefix: account.split("@")[0], host: this });
    return g;
  }
  /** Google の選択画面で選ぶ。共有されていなければ出てこない */
  pick(id: string): string[] {
    const file = this.host?.files.get(id);
    if (!file?.people?.some((p) => p.emailAddress === this.account)) return [];
    this.files.set(id, file);
    return [id];
  }
  private visible(id: string): FakeFile | undefined {
    const file = this.files.get(id);
    return file && ((file.owner ?? this.account) === this.account || file.people?.some((p) => p.emailAddress === this.account)) ? file : undefined;
  }

  sheet(mark: string, title: string): FakeSheet {
    const file = [...this.files.values()].find((f) => f.appProperties["labLedger"] === mark && !f.trashed)!;
    return file.sheets.find((s) => s.title === title)!;
  }
  /** 見出しの名前で読む */
  records(mark: string, title: string): Record<string, Cell>[] {
    const { rows } = this.sheet(mark, title);
    const header = rows[0]!.map(String);
    return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? null])));
  }
  edit(mark: string, title: string, row: number, values: Record<string, Cell>): void {
    const { rows } = this.sheet(mark, title);
    for (const [k, v] of Object.entries(values)) rows[row]![rows[0]!.indexOf(k)] = v;
  }
  push(mark: string, title: string, values: Record<string, Cell>): void {
    const { rows } = this.sheet(mark, title);
    rows.push(rows[0]!.map((h) => values[String(h)] ?? null));
  }
  addFile(mark: string, name = mark): string {
    const id = `${this.prefix}-${this.files.size + 1}`;
    const spread = mark !== "folder" && mark !== "lock";
    this.files.set(id, {
      id,
      name,
      mimeType: spread ? "sheet" : "folder",
      modified: 1_790_000_000_000 + this.clock++ * 1000,
      trashed: false,
      appProperties: { labLedger: mark },
      parents: [],
      owner: this.account,
      people: [],
      sheets: spread ? [{ sheetId: 0, title: "シート1", rows: [], columnCount: 26 }] : [],
    });
    return id;
  }

  handle(method: string, href: string, auth: string | null, body: string): Reply {
    const url = new URL(href);
    const line = `${method} ${decodeURIComponent(url.pathname)}`;
    this.log.push(line);
    this.before?.(line);
    const at = this.failures.findIndex((f) => f.match.test(line));
    const failure = at < 0 ? null : this.failures.splice(at, 1)[0]!;
    const fail = (): Reply => {
      if (failure!.status === 0) throw new TypeError("network");
      return { status: failure!.status, body: failure!.body ?? "{}" };
    };
    if (failure && !failure.afterWrite) return fail();
    if (!this.tokens.has(auth?.replace("Bearer ", "") ?? "")) return { status: 401, body: "{}" };
    const reply = url.hostname === "sheets.googleapis.com" ? this.sheets(method, url, body) : this.drive(method, url, body);
    return failure ? fail() : reply;
  }

  private drive(method: string, url: URL, body: string): Reply {
    if (url.pathname === "/drive/v3/about") return ok({ user: { emailAddress: this.account } });
    const id = /\/files\/([^/]+)$/.exec(url.pathname)?.[1];
    const access = /\/files\/([^/]+)\/permissions(?:\/([^/]+))?$/.exec(url.pathname);
    if (access) {
      const file = this.visible(access[1]!);
      if (!file) return error(404);
      if (method === "DELETE") file.people = file.people!.filter((p) => p.id !== access[2]);
      else {
        const given = JSON.parse(body) as { type: string; role: string; emailAddress: string };
        this.mails.push({ to: given.emailAddress, text: url.searchParams.get("emailMessage") ?? "" });
        file.people!.push({ id: `p${file.people!.length + 1}`, ...given });
      }
      return { status: method === "DELETE" ? 204 : 200, body: method === "DELETE" ? "" : JSON.stringify({ id: "p" }) };
    }
    if (id) {
      const file = this.visible(id);
      if (file && method === "PATCH") Object.assign(file.appProperties, (JSON.parse(body) as { appProperties: object }).appProperties);
      return file
        ? ok({ trashed: file.trashed, ownedByMe: file.owner === this.account, owners: [{ emailAddress: file.owner }], permissions: [{ id: "o", type: "user", role: "owner", emailAddress: file.owner }, ...file.people!] })
        : error(404);
    }
    if (method === "POST") {
      const given = JSON.parse(body) as { name: string; mimeType: string; appProperties: Record<string, string>; parents?: string[] };
      if (given.parents?.some((p) => !this.files.has(p))) return error(404);
      const created = this.addFile(given.appProperties["labLedger"]!, given.name);
      if (Object.entries(given.appProperties).some(([k, v]) => new TextEncoder().encode(k + v).length > 124)) return error(400); // 本物の上限
      Object.assign(this.files.get(created)!, { mimeType: given.mimeType, parents: given.parents ?? [], appProperties: given.appProperties });
      return ok({ id: created });
    }
    const mark = /^appProperties has \{ key='labLedger' and value='(\w+)' \} and trashed=false$/.exec(url.searchParams.get("q") ?? "")?.[1];
    if (!mark) return error(400);
    const files = [...this.files.values()].filter((f) => this.visible(f.id) && !f.trashed && f.appProperties["labLedger"] === mark).sort((a, b) => (url.searchParams.get("orderBy") === "createdTime" ? a.modified - b.modified : b.modified - a.modified));
    return ok({ files: files.map((f) => ({ id: f.id, name: f.name, modifiedTime: new Date(f.modified).toISOString(), appProperties: f.appProperties, ownedByMe: f.owner === this.account })) });
  }

  private sheets(method: string, url: URL, body: string): Reply {
    const [, id, rest] = /^\/v4\/spreadsheets\/([^/:]+)(.*)$/.exec(url.pathname) ?? [];
    const file = this.visible(id ?? "");
    if (!file) return error(404);
    if (method === "GET" && !rest)
      return ok({ sheets: file.sheets.map((s) => ({ properties: { title: s.title, ...(s.sheetId ? { sheetId: s.sheetId } : {}), gridProperties: { columnCount: s.columnCount } } })) });
    if (method === "GET" && rest === "/values:batchGet") {
      const valueRanges = [];
      for (const range of url.searchParams.getAll("ranges")) {
        const sheet = file.sheets.find((s) => `'${s.title}'` === range);
        if (!sheet) return { status: 400, body: JSON.stringify({ error: { message: `Unable to parse range: ${range}` } }) };
        // 本物と同じく、右端と下端の空のセルを省く
        const rows = sheet.rows.map((r) => {
          const row = r.map((c) => c ?? "");
          while (row.length && row.at(-1) === "") row.pop();
          return row;
        });
        while (rows.length && !rows.at(-1)!.length) rows.pop();
        valueRanges.push(rows.length ? { values: rows } : {});
      }
      return ok({ valueRanges });
    }
    if (method === "POST" && rest === ":batchUpdate") {
      // 全部が入るか、何も入らないか
      const copy = structuredClone(file.sheets);
      try {
        for (const r of (JSON.parse(body) as { requests: Req[] }).requests) apply(copy, r);
      } catch (e) {
        return { status: 400, body: JSON.stringify({ error: { message: String(e) } }) };
      }
      file.sheets = copy;
      return ok({});
    }
    return error(400);
  }

  fetch = async (url: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const reply = this.handle(init.method ?? "GET", String(url), new Headers(init.headers).get("Authorization"), String(init.body ?? ""));
    return new Response(reply.body, { status: reply.status });
  };
}

function apply(sheets: FakeSheet[], request: Req): void {
  const [kind, r] = Object.entries(request)[0]! as [string, Req];
  const of = (id: number) => {
    const found = sheets.find((s) => s.sheetId === id);
    if (!found) throw new Error(`No grid with id: ${id}`);
    return found;
  };
  const write = (sheet: FakeSheet, row: number, column: number, cells: Req[]) => {
    if (column + cells.length > sheet.columnCount) throw new Error("exceeds grid limits");
    while (sheet.rows.length <= row) sheet.rows.push([]);
    cells.forEach((c, i) => {
      const v = c["userEnteredValue"] as { stringValue?: string; numberValue?: number } | undefined;
      const line = sheet.rows[row]!;
      while (line.length <= column + i) line.push(null);
      line[column + i] = v?.stringValue ?? v?.numberValue ?? null;
    });
  };
  if (kind === "addSheet") {
    const p = r["properties"] as Req;
    if (sheets.some((s) => s.sheetId === p["sheetId"] || s.title === p["title"])) throw new Error("already exists");
    sheets.push({ sheetId: p["sheetId"], title: p["title"], rows: [], columnCount: p["gridProperties"].columnCount });
  } else if (kind === "updateSheetProperties") {
    const p = r["properties"] as Req;
    Object.assign(of(p["sheetId"]), { title: p["title"], columnCount: p["gridProperties"].columnCount });
  } else if (kind === "appendDimension") {
    of(r["sheetId"]).columnCount += r["length"];
  } else if (kind === "updateCells") {
    const start = r["range"] ?? { sheetId: r["start"].sheetId, startRowIndex: r["start"].rowIndex, startColumnIndex: r["start"].columnIndex };
    (r["rows"] as Req[]).forEach((row, i) => write(of(start.sheetId), start.startRowIndex + i, start.startColumnIndex, row["values"]));
  } else if (kind === "appendCells") {
    const sheet = of(r["sheetId"]);
    let last = sheet.rows.length;
    while (last && sheet.rows[last - 1]!.every((c) => c === null || c === "")) last--;
    (r["rows"] as Req[]).forEach((row, i) => write(sheet, last + i, 0, row["values"]));
  } else if (!["repeatCell", "addProtectedRange", "updateSpreadsheetProperties"].includes(kind)) throw new Error(`Unknown: ${kind}`);
}
const ok = (value: unknown): Reply => ({ status: 200, body: JSON.stringify(value) });
const error = (status: number): Reply => ({ status, body: "{}" });
