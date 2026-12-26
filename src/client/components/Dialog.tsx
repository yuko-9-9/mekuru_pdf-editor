import { useEffect, useRef, type ComponentProps } from 'react';

type Props = Omit<ComponentProps<'dialog'>, 'open' | 'onClose'> & { open: boolean; onClose: () => void };

// 画面の真ん中に出すダイアログ。Esc でも閉じる
export function Dialog({ open, ...props }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return <dialog ref={dialog} {...props} />;
}
