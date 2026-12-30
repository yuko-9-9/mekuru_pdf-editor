import type { Tool } from '../tools';
import type { BandBlock, Doc, Flow, FlowSheet, Page, Snapshot, Text, TextBlock } from './model';
import { clamp } from './util';

// いま開いているものと、選んでいるもの。画面に出すときは、bars.ts と screen.ts が ui.ts に写す
export const S = {
  uid: 1, // 次につける番号
  docs: [] as Doc[],
  file: null as FileSystemFileHandle | null, // 上書きするファイル
  pages: [] as Page[],
  cur: 0, // いま見ているページ
  zoom: 1.2,
  pageNo: false, // ページ番号を入れるか
  selected: new Set<string>(), // チェックしたページ
  tool: 'select' as Tool,
  color: '#e5484d',
  // 道具ごとに、最後に使った色を覚える
  colors: { text: '#1c2024', note: '#ffdd33', pen: '#e5484d', hi: '#ffdd33', rect: '#e5484d', ellipse: '#e5484d', arrow: '#e5484d', white: '#ffffff' } as Partial<Record<Tool, string>>,
  width: 3, // 線の太さ（pt）
  size: 16, // 文字の大きさ（pt）
  selAnn: null as string | null, // 選んでいる書き込み

  // 編集モード
  flows: {} as Record<string, Flow>,
  assets: {} as Record<string, string>, // ブロックの画像。元に戻す記録に何度も入らないように、分けて持つ
  looks: {} as Record<string, number>, // 文書ごとの、中身の版。左の一覧の小さい絵を描き直すときに進める
  start: null as Record<string, string> | null, // 編集モードに入ったときの中身。「終わる」で、直したかどうかを見る
  stack: null as { id: string; sheets: HTMLCanvasElement[]; tops: number[] } | null, // 縦につなげて表示している文書と、そのページの絵・上の端（px）
  selBlock: null as string | null, // 選んでいるブロック
  selRange: null as [string, string] | null, // まとめて選んでいる並びの、始まりと終わり
  selText: null as string | null, // 帯の中で、最後に押した文字
  selCell: null as { bid: string; ri: number; ci: number } | null, // 選んでいる空のマス
  // 直している文字（b）と、それが入っているブロック。orig は直す前の文字で、足したばかりなら null
  editing: null as { b: Text; blk: TextBlock | BandBlock; f: Flow; before: Snapshot; orig: string | null } | null,
};
export const hist = { undo: [] as Snapshot[], redo: [] as Snapshot[] };
export const view = { W: 0, H: 0 }; // 表示しているページの大きさ（px）

export const newId = (head: string) => `${head}${S.uid++}`;
export const baseName = () => (S.docs[0]?.name || 'document.pdf').replace(/\.pdf$/i, '');
// いま見ているページ。PDFを開いていなければ undefined
export const curItem = (): Page | undefined => S.pages[S.cur];
export const findAnn = (id: string | null) => curItem()?.anns.find((x) => x.id === id);

// 編集モードの文書。curFlow は、いま見ているページのもの
export const flowOf = (item: Page | undefined): Flow | null => (item?.flowOf ? S.flows[item.flowOf] ?? null : null);
export const curFlow = () => flowOf(curItem());
// その文書の、part 枚目のページ
type FlowId = { id: string };
export const isSheet = (p: Page, f: FlowId): p is FlowSheet => p.flowOf === f.id;
export const sheetIndex = (f: FlowId, part: number) => S.pages.findIndex((p) => isSheet(p, f) && p.part === part);
export const sheetAt = (f: FlowId, part: number): Page | undefined => S.pages[sheetIndex(f, part)];

// ページが増えたり減ったりしても、page を見る（なくなっていたら、同じ番号のあたりを見る）
export function stayAt(page: Page | undefined) {
  const at = page ? S.pages.indexOf(page) : -1;
  S.cur = clamp(at < 0 ? S.cur : at, 0, S.pages.length - 1);
}
// ページを一覧から外す。見ているページは変えない
export function removePages(out: (p: Page) => boolean) {
  const cur = curItem();
  for (const p of S.pages) if (out(p)) S.selected.delete(p.key);
  S.pages = S.pages.filter((p) => !out(p));
  stayAt(cur);
}
