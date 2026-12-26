type Props = { icon: string; label: string; onClick: () => void };

// 絵だけの小さいボタン。押しても、下にある部品には伝えない
export const IconButton = ({ icon, label, onClick }: Props) => (
  <button type="button" className="icon-btn small" title={label} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }}>
    <svg><use href={`#i-${icon}`}/></svg>
  </button>
);
