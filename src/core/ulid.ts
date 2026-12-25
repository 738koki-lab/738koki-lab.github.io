/** ULID。時刻が先頭に来るので、文字の順が作った順になる。 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
let lastTime = 0;
let tail: number[] = [];

export function ulid(now: number = Date.now()): string {
  if (now > lastTime) {
    lastTime = now;
    tail = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b % 32);
  } else {
    // 同じミリ秒の中（時計が戻ったときも）では、1つ進めて順を保つ
    let i = tail.length - 1;
    while (i >= 0 && tail[i] === 31) tail[i--] = 0;
    if (i >= 0) tail[i]! += 1;
  }
  let head = "";
  for (let t = lastTime, i = 0; i < 10; i++, t = Math.floor(t / 32)) head = ALPHABET[t % 32]! + head;
  return head + tail.map((n) => ALPHABET[n]).join("");
}
