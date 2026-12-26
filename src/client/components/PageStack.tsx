import { useLayoutEffect, useRef } from 'react';
import { PAGE_GAP } from '../flow';
import { useUi } from '../ui';

// 編集モードで、縦につなげたページの絵。ちらつかないように、描き終わったものを入れ替える
export function PageStack() {
  const { sheets } = useUi();
  const stack = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => stack.current!.replaceChildren(...sheets), [sheets]);
  return <div ref={stack} id="flowStack" hidden={!sheets.length} style={{ gap: PAGE_GAP }}></div>;
}
