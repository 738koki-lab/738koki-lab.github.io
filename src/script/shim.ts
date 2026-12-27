/** Google Apps Script には Web Crypto がない。行の ID を作るためだけに使うので、推測されにくさは要らない。 */
const scope = globalThis as unknown as { crypto?: { getRandomValues(a: Uint8Array): Uint8Array } };
scope.crypto ??= {
  getRandomValues(a) {
    for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return a;
  },
};
export {};
