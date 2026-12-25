/**
 * 環境ごとの設定値。どれも秘密の値ではない。Client secret はこのアプリでは使わず、リポジトリにも入れない。
 * 配信元は、開いているアドレスから決める（D-01）。書き換えるのは googleClientId だけ。
 */
const { origin, hostname } = globalThis.location ?? { origin: "http://localhost", hostname: "localhost" };

export const config = {
  appOrigin: origin,
  googleClientId: "748004438867-1vvgoslp6752c5kceetft0uqk26t1fbh.apps.googleusercontent.com",
  googleRedirectUri: `${origin}/`,
  driveScope: "https://www.googleapis.com/auth/drive.file",
  folderName: "ラボ台帳",
  masterName: "アプリのパスワード（消すと決め直しになります）",
  ledgers: {
    funds: "ラボ台帳 研究費と備品",
    stock: "ラボ台帳 試薬と消耗品",
  },
  guideUrl: `https://github.com/${hostname.replace(/\.github\.io$/, "")}/${hostname}/blob/main/docs/guide.md`,
} as const;

/** 模擬のサーバーで試すビルドだけ、環境変数でクライアント ID を渡せる */
export const clientId: string = import.meta.env?.VITE_TEST_CLIENT_ID || config.googleClientId;
export const isConfigured = (): boolean => /^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId);
