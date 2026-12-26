import { editor } from '../editorApi';
import { useUi } from '../ui';

// 検索で見つかったページ。押すとそのページへ
export function SearchResults() {
  const { hits } = useUi();
  return (
    <div id="searchResults">
      {hits.map((h) => (
        <button key={h.id} type="button" onClick={() => editor.goPageId?.(h.id)}>{`${h.page}ページ（${h.count}件）`}</button>
      ))}
    </div>
  );
}
