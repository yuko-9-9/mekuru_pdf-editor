import { useUi } from '../ui';

// ページ番号（「…」メニューで入れたとき）
export function PageNumbers() {
  const { pageNos, view } = useUi();
  return (
    <div id="pageNos" aria-hidden="true">
      {pageNos.map(({ text, top }) => <span key={text} style={{ top, fontSize: 10 * view.zoom }}>{text}</span>)}
    </div>
  );
}
