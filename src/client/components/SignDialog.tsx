import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { editor } from '../editorApi';
import { setUi, useUi } from '../ui';
import { Dialog } from './Dialog';
import { IconButton } from './IconButton';

type Sign = { src: string; w: number; h: number };

const SAVED = 'mekuru.signatures';
function savedSigns(): Sign[] {
  try {
    return JSON.parse(localStorage.getItem(SAVED)!) || [];
  } catch {
    return [];
  }
}

// 書いた所だけを切り取って画像にする。何も書いていなければ null
function trim(pad: HTMLCanvasElement): Sign | null {
  const { width: w, height: h } = pad;
  const { data } = pad.getContext('2d')!.getImageData(0, 0, w, h);
  let x1 = w, y1 = h, x2 = 0, y2 = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] <= 8) continue;
      x1 = Math.min(x1, x);
      y1 = Math.min(y1, y);
      x2 = Math.max(x2, x);
      y2 = Math.max(y2, y);
    }
  }
  if (x2 <= x1 || y2 <= y1) return null;
  const space = 6;
  x1 = Math.max(0, x1 - space);
  y1 = Math.max(0, y1 - space);
  x2 = Math.min(w, x2 + space);
  y2 = Math.min(h, y2 + space);
  const c = document.createElement('canvas');
  c.width = x2 - x1;
  c.height = y2 - y1;
  c.getContext('2d')!.drawImage(pad, x1, y1, c.width, c.height, 0, 0, c.width, c.height);
  return { src: c.toDataURL('image/png'), w: c.width, h: c.height };
}

const close = () => setUi({ sign: false });
function insert({ src, w, h }: Sign) {
  close();
  editor.insertImage?.(src, w, h, 160);
}

// 署名を書く
export function SignDialog() {
  const { sign: open } = useUi();
  const pad = useRef<HTMLCanvasElement>(null);
  const pen = useRef<[number, number] | null>(null); // 書いている線の、いまの場所
  const [drawn, setDrawn] = useState(false);
  const [color, setColor] = useState('#1c2024');
  const [keep, setKeep] = useState(true);
  const [signs, setSigns] = useState<Sign[]>([]);

  // 大きさを決め直すと、前に書いたものも消える
  function clear() {
    const box = pad.current!.getBoundingClientRect();
    pad.current!.width = Math.round(box.width * window.devicePixelRatio);
    pad.current!.height = Math.round(box.height * window.devicePixelRatio);
    setDrawn(false);
  }
  useEffect(() => {
    if (!open) return;
    clear();
    setSigns(savedSigns());
  }, [open]);

  const at = (e: PointerEvent): [number, number] => {
    const box = pad.current!.getBoundingClientRect();
    return [((e.clientX - box.left) / box.width) * pad.current!.width, ((e.clientY - box.top) / box.height) * pad.current!.height];
  };
  function onPointerDown(e: PointerEvent) {
    pad.current!.setPointerCapture(e.pointerId);
    pen.current = at(e);
  }
  function onPointerMove(e: PointerEvent) {
    if (!pen.current) return;
    const to = at(e);
    const ctx = pad.current!.getContext('2d')!;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3 * window.devicePixelRatio;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(...pen.current);
    ctx.lineTo(...to);
    ctx.stroke();
    pen.current = to;
    setDrawn(true);
  }
  const penUp = () => {
    pen.current = null;
  };

  function save(next: Sign[]) {
    setSigns(next);
    try {
      localStorage.setItem(SAVED, JSON.stringify(next));
    } catch { /* 入りきらないときは、保存しないだけ */ }
  }
  function use() {
    const sign = trim(pad.current!);
    if (!sign) return;
    if (keep) save([sign, ...signs].slice(0, 5));
    insert(sign);
  }

  return (
    <Dialog open={open} onClose={close} id="signDialog" className="dialog">
      <h2>署名を書く</h2>
      <p className="dialog-sub">枠の中にマウスや指で書いてください。余白は自動で切り取ります。</p>
      <div className="sign-wrap">
        <canvas ref={pad} id="signPad" className={drawn ? 'sign-pad dirty' : 'sign-pad'} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={penUp} onPointerCancel={penUp}></canvas>
        <span className="sign-ph" aria-hidden="true">ここに署名</span>
        <button id="signClearBtn" type="button" className="link-btn sign-clear" onClick={clear}>書き直す</button>
      </div>
      <div className="sign-tools">
        <label className="sign-color">色 <input id="signColor" type="color" value={color} onChange={(e) => setColor(e.target.value)} /></label>
        <label><input id="signSave" type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> この署名を保存して次も使う</label>
      </div>
      <div id="savedSignsWrap" hidden={!signs.length}>
        <p className="dialog-label">保存した署名</p>
        <div id="savedSigns" className="saved-signs">
          {signs.map((s, i) => (
            <div key={s.src} className="saved-sign">
              <button type="button" title="この署名を使う" onClick={() => insert(s)}><img alt={`保存した署名${i + 1}`} src={s.src} /></button>
              <IconButton icon="close" label="この署名を消す" onClick={() => save(signs.filter((x) => x !== s))} />
            </div>
          ))}
        </div>
      </div>
      <div className="dialog-actions">
        <button id="signCancelBtn" type="button" className="btn" onClick={close}>キャンセル</button>
        <button id="signUseBtn" type="button" className="btn primary" disabled={!drawn} onClick={use}>ページに入れる</button>
      </div>
    </Dialog>
  );
}
