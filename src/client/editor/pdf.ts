import { flowPage, type DrawOptions } from './flow/draw';
import type { Page, SourcePage } from './model';
import { blankPage, type PageView } from './pdfPage';
import { S } from './state';

export const byDoc = (id: string) => S.docs.find((d) => d.id === id);
export const sourcePage = (item: SourcePage) => byDoc(item.docId)!.pdf.getPage(item.num);

// opts は、編集モードのページを描くときだけ使う
export async function getPage(item: Page, opts?: DrawOptions): Promise<PageView> {
  if (item.flowOf && S.flows[item.flowOf]) return flowPage(S.flows[item.flowOf], item.part, opts);
  return item.blank ? blankPage(item.blank) : sourcePage(item);
}

// 見ている向きでの、ページの大きさ
type Sized<V> = { rotate: number; getViewport(o: { scale: number; rotation: number }): V };
export const viewportOf = <V>(page: Sized<V>, item: Page, scale: number) => page.getViewport({ scale, rotation: (page.rotate + item.rot) % 360 });
export const pageSize = async (item: Page) => viewportOf(await getPage(item), item, 1);

export async function pageText(item: Page) {
  const { items } = await (await getPage(item)).getTextContent();
  return items.map((it) => ('str' in it ? it.str : '')).join('');
}
