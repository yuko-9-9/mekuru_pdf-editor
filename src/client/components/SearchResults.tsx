import { editor } from '../editorApi';
import { useUi } from '../ui';

// 検索で見つかったページ。押すとそのページへ
export function SearchResults() {
  const { hits } = useUi();
  return (
    <div id="searchResults">
      {hits.map((h) => (
        <button key={h.key} type="button" onClick={() => editor.goPageKey?.(h.key)}>{`${h.page}ページ（${h.count}件）`}</button>
      ))}
    </div>
  );
}
