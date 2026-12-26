// 箇条書きと番号付きリスト。記号や番号も、段落の文字の一部として持っている

// 行の頭の記号や番号
export const LIST_RE = /^([ 　]*)([・•●○■□◆◇▶►※＊*\-–—]|\d+[.)．、]|[(（]\d+[)）]|[①-⑳])([ 　]*)/;
const NUM_RE = /^([ 　]*)(\d+)([.)．、])([ 　]*)/;

export type ListKind = 'bullet' | 'num';

// 全部の行が箇条書き（番号付き）になっているか
export function listOf(text: string): ListKind | null {
  const lines = text.split('\n').filter((l) => l.trim());
  if (!lines.length) return null;
  if (lines.every((l) => NUM_RE.test(l))) return 'num';
  return lines.every((l) => LIST_RE.test(l) && !NUM_RE.test(l)) ? 'bullet' : null;
}

// 続いている番号付きの行を、1つめの番号から順に振り直す
function renumber(text: string) {
  let prev: { ind: string; sep: string; n: number } | null = null;
  return text.split('\n').map((line) => {
    const m = line.match(NUM_RE);
    if (!m) {
      if (!line.trim()) prev = null; // 空行で番号は区切る（番号を外した行はまたいで続ける）
      return line;
    }
    const [mark, ind, n, sep, space] = m;
    if (prev?.ind !== ind || prev.sep !== sep) {
      prev = { ind, sep, n: Number(n) };
      return line;
    }
    prev.n++;
    return `${ind}${prev.n}${sep}${space}${line.slice(mark.length)}`;
  }).join('\n');
}

// 箇条書き・番号付きにする。もうなっていれば外す
export function toggleList(text: string, kind: ListKind) {
  const off = listOf(text) === kind;
  let n = 0;
  return renumber(text.split('\n').map((line) => {
    if (!line.trim()) return line;
    const body = line.replace(LIST_RE, '');
    if (off) return body;
    n++;
    return kind === 'num' ? `${n}. ${body}` : `・${body}`;
  }).join('\n'));
}

// リストの行で Enter か Backspace を押したときの、文字とカーソルの位置。ふつうに打つところなら null。
// Enter は、次の項目の記号や番号を入れる。中身が空の項目の Enter と、中身の頭の Backspace は、記号を外す
export function typeInList(text: string, caret: number, key: string): { text: string; caret: number } | null {
  const start = text.lastIndexOf('\n', caret - 1) + 1;
  const end = text.indexOf('\n', caret);
  const line = text.slice(start, end < 0 ? text.length : end);
  const m = line.match(LIST_RE);
  if (!m) return null;
  const body = start + m[0].length;
  if (key === 'Enter' ? !line.slice(m[0].length).trim() : key === 'Backspace' && caret === body) {
    return { text: renumber(text.slice(0, start) + text.slice(body)), caret: start };
  }
  if (key !== 'Enter' || caret < body) return null;
  const num = line.match(NUM_RE);
  const mark = num ? `${num[1]}${Number(num[2]) + 1}${num[3]}${num[4] || ' '}` : m[0];
  return { text: renumber(`${text.slice(0, caret)}\n${mark}${text.slice(caret)}`), caret: caret + 1 + mark.length };
}
