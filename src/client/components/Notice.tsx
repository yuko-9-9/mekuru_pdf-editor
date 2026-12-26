import { useUi } from '../ui';

// 下に少しのあいだ出るお知らせ
export function Notice() {
  const { notice, showNotice } = useUi();
  return <p id="notice" role="status" aria-live="polite" className={showNotice ? 'show' : undefined}>{notice}</p>;
}
