/** Drive API v3。自分が作ったフォルダと台帳を、appProperties の目印で見分ける（仕様 4.3）。 */
import type { LedgerKind } from "../schema";
import type { MasterProps } from "../lock";
import type { Request } from "./http";

const FILES = "https://www.googleapis.com/drive/v3/files";
const MIME = { folder: "application/vnd.google-apps.folder", sheet: "application/vnd.google-apps.spreadsheet" };
export type Mark = "folder" | LedgerKind;
export interface FoundFile {
  id: string;
  name: string;
  modifiedTime: string;
  /** ほかの人から共有されたものなら false */
  ownedByMe?: boolean;
  /** 研究費と備品の台帳だけ。共有された試薬の台帳を使っているときの、その ID */
  appProperties?: { stock?: string };
}
export interface Person {
  id: string;
  emailAddress?: string;
  role: string;
}
export interface Sharing {
  mine: boolean;
  owner: string;
  /** 持ち主を除く、開ける人 */
  people: Person[];
}

export class Drive {
  constructor(private readonly request: Request) {}

  async account(): Promise<string> {
    const { user } = await this.request<{ user?: { emailAddress?: string } }>(
      "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
    );
    return user?.emailAddress ?? "";
  }

  async find(mark: Mark): Promise<FoundFile[]> {
    const q = `appProperties has { key='labLedger' and value='${mark}' } and trashed=false`;
    const params = new URLSearchParams({ q, fields: "files(id,name,modifiedTime,ownedByMe,appProperties)", orderBy: "modifiedTime desc", pageSize: "50" });
    return (await this.request<{ files?: FoundFile[] }>(`${FILES}?${params}`)).files ?? [];
  }

  async create(mark: Mark, name: string, folder?: string): Promise<string> {
    const body = {
      name,
      mimeType: mark === "folder" ? MIME.folder : MIME.sheet,
      appProperties: { labLedger: mark },
      ...(folder ? { parents: [folder] } : {}),
    };
    return (await this.request<{ id: string }>(`${FILES}?fields=id`, { method: "POST", body })).id;
  }

  /** マスターパスワードで包んだ鍵。2つ以上あれば、先に作られたほうを使う（仕様 6.7）。 */
  async findMaster(): Promise<{ file: string; props: Partial<MasterProps> } | null> {
    const q = "appProperties has { key='labLedger' and value='lock' } and trashed=false";
    const params = new URLSearchParams({ q, fields: "files(id,appProperties)", orderBy: "createdTime", pageSize: "10" });
    const file = (await this.request<{ files?: { id: string; appProperties?: Partial<MasterProps> }[] }>(`${FILES}?${params}`)).files?.[0];
    return file ? { file: file.id, props: file.appProperties ?? {} } : null;
  }
  /** 中身は空のファイルで、値は appProperties に入れる。本人が消せば、決め直せる。 */
  async createMaster(name: string, folderName: string, props: MasterProps): Promise<void> {
    const folder = (await this.find("folder"))[0]?.id ?? (await this.create("folder", folderName));
    const body = { name, mimeType: "application/octet-stream", parents: [folder], appProperties: { labLedger: "lock", ...props } };
    await this.request(`${FILES}?fields=id`, { method: "POST", body });
  }
  async updateMaster(file: string, props: MasterProps): Promise<void> {
    await this.request(`${FILES}/${encodeURIComponent(file)}?fields=id`, { method: "PATCH", body: { appProperties: props } });
  }

  /** 使っている試薬の台帳を、自分の研究費と備品の台帳に控える。ほかの端末も同じものを使えるように */
  async rememberStock(funds: string, stock: string): Promise<void> {
    await this.request(`${FILES}/${encodeURIComponent(funds)}?fields=id`, { method: "PATCH", body: { appProperties: { stock } } });
  }
  async sharing(id: string): Promise<Sharing> {
    const f = await this.request<{ ownedByMe?: boolean; owners?: { emailAddress?: string }[]; permissions?: (Person & { type?: string })[] }>(
      `${FILES}/${encodeURIComponent(id)}?fields=ownedByMe,owners(emailAddress),permissions(id,type,role,emailAddress)`,
    );
    return { mine: f.ownedByMe !== false, owner: f.owners?.[0]?.emailAddress ?? "", people: (f.permissions ?? []).filter((p) => p.role !== "owner") };
  }
  /** このファイルだけを、編集できる人として共有する。Google から相手にメールが届く */
  async share(id: string, emailAddress: string, message: string): Promise<void> {
    const params = new URLSearchParams({ sendNotificationEmail: "true", emailMessage: message, fields: "id" });
    await this.request(`${FILES}/${encodeURIComponent(id)}/permissions?${params}`, { method: "POST", body: { type: "user", role: "writer", emailAddress } });
  }
  async unshare(id: string, person: string): Promise<void> {
    await this.request(`${FILES}/${encodeURIComponent(id)}/permissions/${encodeURIComponent(person)}`, { method: "DELETE" });
  }

  async isTrashed(id: string): Promise<boolean> {
    return !!(await this.request<{ trashed?: boolean }>(`${FILES}/${encodeURIComponent(id)}?fields=trashed`)).trashed;
  }
}
