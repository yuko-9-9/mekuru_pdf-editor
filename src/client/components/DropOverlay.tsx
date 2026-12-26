import { useEffect, useState } from 'react';
import { editor } from '../editorApi';

// ファイルのドラッグ（ページの並べ替えのドラッグとは区別する）
const isFile = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

// PDFを画面の上に持ってきたときの目印。離すと開く
export function DropOverlay() {
  const [over, setOver] = useState(false);

  useEffect(() => {
    let depth = 0; // 中の部品を出入りするたびに enter と leave が来るので、数えておく
    const count = (n: number) => {
      depth = Math.max(0, n);
      setOver(depth > 0);
    };
    const enter = (e: DragEvent) => {
      if (isFile(e)) count(depth + 1);
    };
    const leave = (e: DragEvent) => {
      if (isFile(e)) count(depth - 1);
    };
    const move = (e: DragEvent) => {
      if (isFile(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!isFile(e)) return;
      e.preventDefault();
      count(0);
      editor.dropFiles?.(e.dataTransfer!);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', move);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return (
    <div className={over ? 'drop-overlay show' : 'drop-overlay'} aria-hidden="true">
      <div><svg><use href="#i-open"/></svg><p>ドロップして開く（開いているときは末尾に結合）</p></div>
    </div>
  );
}
