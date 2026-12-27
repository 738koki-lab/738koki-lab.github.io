# ラボ台帳

研究費、購入、消耗品（試薬を含む）、備品を管理する、個人用の PWA。いまは段階5まで。

- 使い方：[docs/guide.md](docs/guide.md)
- 仕様：[docs/spec.md](docs/spec.md)、決めたこと：[docs/decisions.md](docs/decisions.md)

```sh
npm ci --ignore-scripts
npm test                 # 計算と同期
VITE_TEST_CLIENT_ID=test.apps.googleusercontent.com npm run build
npm run test:e2e         # 画面。模擬の Google だけにつなぐ
```

`src/config.ts` の `googleClientId` に、Google Cloud で作ったクライアント ID を入れる。Client secret は使わない。
