import { TEXT_FONT } from '../fonts';
import { say } from '../ui';
import { endTyping } from './anns';
import { floatChanged } from './flow/floats';
import { offY } from './flow/view';
import { commit } from './history';
import { setTool } from './mode';
import { scheduleSave } from './saving';
import { drawOverlay } from './screen';
import { curItem, flowOf, newId, S, view } from './state';
import { clamp, loadImg, messageOf, newCanvas } from './util';
import { middle } from './zoom';

// 画像・署名・はんこを入れる

// 見えている所の真ん中あたりに置く。w と h は画像の px、widthPt はページの上での幅
export function insertImage(src: string, w: number, h: number, widthPt: number) {
  const item = curItem();
  if (!item) return say('先にPDFを開いてください');
  endTyping();
  commit();
  const f = S.tool === 'block' ? flowOf(item) : null;
  const top = f && item.flowOf ? offY(f, item.part) : 0;
  // ページの8割までの大きさにする。W と H は、画像の大きさ（ページの中での割合）
  const wide = (widthPt * S.zoom) / view.W, tall = (widthPt * S.zoom * h) / w / view.H;
  const k = Math.min(1, 0.8 / wide, 0.8 / tall), W = wide * k, H = tall * k;
  // 続けて入れたときに、同じ場所に重ならないように少しずらす
  const shift = (item.anns.filter((a) => a.type === 'image').length % 5) * 16;
  const at = (mid: number, page: number, size: number) => clamp(clamp(mid / page, 0.1, 0.9) + shift / page - size / 2, 0, 1 - size);
  const { x, y } = middle(), id = newId('a');
  item.anns.push({ id, type: 'image', src, x: at(x, view.W, W), y: at(y - top, view.H, H), w: W, h: H });
  if (!f) setTool('select');
  S.selAnn = id;
  if (f) {
    S.selBlock = S.selRange = null;
    floatChanged(f);
    say('ページの上に重ねました。ドラッグで好きな位置へ、右下の丸で大きさを変えられます');
    return;
  }
  drawOverlay();
  scheduleSave();
}

// PDFに書き出せる形（PNG か JPEG）にそろえて、大きすぎる画像は縮める
async function readImage(file: File) {
  const src = await new Promise<string>((ok, ng) => {
    const reader = new FileReader();
    reader.onload = () => ok(reader.result as string);
    reader.onerror = () => ng(new Error('画像を読み込めませんでした'));
    reader.readAsDataURL(file);
  });
  const img = await loadImg(src);
  const { naturalWidth: w, naturalHeight: h } = img;
  const k = Math.min(1, 2000 / Math.max(w, h)), jpeg = /^data:image\/jpe?g/.test(src);
  if (k === 1 && (jpeg || src.startsWith('data:image/png'))) return { src, w, h };
  const c = newCanvas(Math.round(w * k), Math.round(h * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { src: jpeg ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL(), w: c.width, h: c.height };
}
export async function imageFile(file: File) {
  try {
    const { src, w, h } = await readImage(file);
    insertImage(src, w, h, 240);
  } catch (err) {
    say(messageOf(err));
  }
}

// はんこ：赤い枠と文字を画像にする。dated なら、今日の日付も入れる
export function stamp(text: string, dated: boolean) {
  const k = 4; // 何倍の細かさで描くか
  const ruler = newCanvas(1, 1).getContext('2d')!;
  ruler.font = `700 ${22 * k}px ${TEXT_FONT}`;
  const W = Math.ceil(Math.max(ruler.measureText(text).width / k, dated ? 84 : 0) + 28), H = dated ? 64 : 42;
  const c = newCanvas(W * k, H * k), ctx = c.getContext('2d')!;
  ctx.scale(k, k);
  ctx.strokeStyle = ctx.fillStyle = '#d4383e';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(2, 2, W - 4, H - 4, 7);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 22px ${TEXT_FONT}`;
  ctx.fillText(text, W / 2, dated ? 22 : H / 2 + 1);
  if (dated) {
    ctx.beginPath();
    ctx.moveTo(8, 38);
    ctx.lineTo(W - 8, 38);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = `500 13px ${TEXT_FONT}`;
    const now = new Date();
    ctx.fillText([now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('.'), W / 2, 50);
  }
  insertImage(c.toDataURL(), c.width, c.height, W * 0.9);
}
