type Props = { icon: string; tip: string; on?: boolean; onClick: () => void };

// ブロックに出すボタン。ブラウザー標準の説明は出るまで遅いので、カーソルを合わせたらすぐ出る吹き出しにする
export const BarButton = ({ icon, tip, on, onClick }: Props) => (
  <button type="button" className="icon-btn small" data-tip={tip} aria-label={tip} aria-pressed={on} onClick={onClick}><svg><use href={`#i-${icon}`}/></svg></button>
);
