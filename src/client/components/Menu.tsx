import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

type Props = {
  id?: string;
  className?: string;
  button: ReactNode; // 押すと開くボタンの中身
  buttonClass: string;
  tip: string;
  label?: string; // ボタンに文字がないときの読み上げ
  role?: string;
  listClass?: string;
  fixed?: boolean; // 横にスクロールする所の中でも切れないように、画面に固定して出す
  children: ReactNode;
};

// 押すと開くメニュー（開閉は details に任せる）。項目を選ぶ・外側を押す・Esc で閉じる
export function Menu({ id, className = '', button, buttonClass, tip, label, role, listClass = '', fixed, children }: Props) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const m = menu.current!;
    const outside = (e: globalThis.MouseEvent) => {
      if (!m.contains(e.target as Node)) m.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || !m.open) return;
      e.stopPropagation(); // メニューを閉じるだけにして、選んだ書き込みなどはそのままにする
      m.open = false;
      summary.current!.focus();
    };
    document.addEventListener('click', outside);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('click', outside);
      window.removeEventListener('keydown', esc, true);
    };
  }, []);

  function place() {
    if (!fixed || !menu.current!.open) return;
    const r = summary.current!.getBoundingClientRect();
    list.current!.style.top = `${r.bottom + 6}px`;
    list.current!.style.left = `${Math.min(r.left, window.innerWidth - 260)}px`;
  }
  // 項目を選んだら閉じる（文字を入れる欄のボタンは、その欄に任せる）
  function onClick(e: MouseEvent) {
    const item = (e.target as Element).closest('button');
    if (item && !item.closest('form')) menu.current!.open = false;
  }

  return (
    <details ref={menu} id={id} className={`menu ${className}`.trim()} onToggle={place} onClick={onClick}>
      <summary ref={summary} className={buttonClass} data-tip={tip} aria-label={label}>{button}</summary>
      <div ref={list} className={`menu-list ${listClass}`.trim()} role={role}>{children}</div>
    </details>
  );
}
