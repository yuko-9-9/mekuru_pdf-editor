import type { Font } from './fonts';

// ページへの書き込み。
// 位置は、画面で見ている向きのページの左上を原点にした 0〜1 の割合。線と文字の大きさは pt
export type Point = [number, number];
type Base = { id: string; color?: string };
type Box = { x: number; y: number; w: number; h: number };
// マーカー・四角・丸・白で隠す・画像（署名とはんこも）
export type BoxAnn = Base & Box & { type: 'hi' | 'rect' | 'ellipse' | 'white' | 'image'; width?: number; src?: string };
export type ArrowAnn = Base & { type: 'arrow'; x1: number; y1: number; x2: number; y2: number; width?: number };
export type InkAnn = Base & { type: 'ink'; points: Point[]; width?: number }; // ペン
export type TextAnn = Base & { type: 'text' | 'note'; x: number; y: number; text: string; size?: number; font?: Font };
export type Ann = BoxAnn | ArrowAnn | InkAnn | TextAnn;

const BOXES = ['hi', 'rect', 'ellipse', 'white', 'image'];
export const isBox = (a: Ann): a is BoxAnn => BOXES.includes(a.type);
export const isText = (a: Ann): a is TextAnn => a.type === 'text' || a.type === 'note';

// PDFにもともとある文字の1行
export type TextLine = { u: number; v: number; w: number; h: number; str: string };
export function lineAt<L extends TextLine>(lines: L[], [u, v]: Point) {
  const space = 0.004;
  return lines.find((l) => u >= l.u - space && u <= l.u + l.w + space && v >= l.v - space && v <= l.v + l.h + space);
}

// 描き始めの形。書き込みの道具でなければ null
export function newShape(tool: string, [u, v]: Point, color: string, width: number): Ann | null {
  if (tool === 'pen') return { id: '', type: 'ink', points: [[u, v]], color, width };
  if (tool === 'arrow') return { id: '', type: 'arrow', x1: u, y1: v, x2: u, y2: v, color, width };
  return BOXES.includes(tool) ? { id: '', type: tool as BoxAnn['type'], x: u, y: v, w: 0, h: 0, color, width } : null;
}
// 描いている途中の形を、いまの場所まで伸ばす
export function drawShape(a: Ann, [u0, v0]: Point, [u, v]: Point): Ann {
  if (a.type === 'ink') return { ...a, points: [...a.points, [u, v]] };
  if (a.type === 'arrow') return { ...a, x2: u, y2: v };
  return { ...a, x: Math.min(u, u0), y: Math.min(v, v0), w: Math.abs(u - u0), h: Math.abs(v - v0) } as BoxAnn;
}
// 押しただけで動かさなかったものは残さない
export function isDrawn(a: Ann) {
  if (a.type === 'ink') return a.points.length > 2;
  if (a.type === 'arrow') return Math.hypot(a.x2 - a.x1, a.y2 - a.y1) > 0.01;
  return isBox(a) && a.w > 0.004 && a.h > 0.004;
}

export function moveAnn(a: Ann, du: number, dv: number): Ann {
  if (a.type === 'ink') return { ...a, points: a.points.map(([u, v]) => [u + du, v + dv]) };
  if (a.type === 'arrow') return { ...a, x1: a.x1 + du, y1: a.y1 + dv, x2: a.x2 + du, y2: a.y2 + dv };
  return { ...a, x: a.x + du, y: a.y + dv };
}

// 大きさを変える丸。四角いものは四隅、矢印は両端
export function handlesOf(a: Ann): { name: string; at: Point }[] {
  if (a.type === 'arrow') return [{ name: 'p1', at: [a.x1, a.y1] }, { name: 'p2', at: [a.x2, a.y2] }];
  if (!isBox(a)) return [];
  return [{ name: 'tl', at: [a.x, a.y] }, { name: 'tr', at: [a.x + a.w, a.y] }, { name: 'bl', at: [a.x, a.y + a.h] }, { name: 'br', at: [a.x + a.w, a.y + a.h] }];
}
// 丸を (u, v) まで動かしたときの形。a はつかんだときの形、W・H はページの大きさ
export function resizeAnn(a: Ann, handle: string, [u, v]: Point, W: number, H: number): Ann {
  if (a.type === 'arrow') return handle === 'p1' ? { ...a, x1: u, y1: v } : { ...a, x2: u, y2: v };
  if (!isBox(a)) return a;
  // 動かす角の反対側を固定する
  const fx = handle.includes('l') ? a.x + a.w : a.x, fy = handle.includes('t') ? a.y + a.h : a.y;
  let w = u - fx, h = v - fy;
  const ratio = a.type === 'image' ? (a.w * W) / (a.h * H) : 0;
  if (ratio) {
    // 画像は縦横比を保つ（大きいほうの動きに合わせる）
    const wp = Math.abs(w) * W, hp = Math.abs(h) * H;
    if (wp / ratio > hp) h = (Math.sign(h || 1) * (wp / ratio)) / H;
    else w = (Math.sign(w || 1) * (hp * ratio)) / W;
  }
  // 小さくなりすぎず、ページからはみ出さないようにする
  const minW = 12 / W, minH = 12 / H;
  if (Math.abs(w) < minW) w = Math.sign(w || 1) * minW;
  if (Math.abs(h) < minH) h = Math.sign(h || 1) * minH;
  const maxW = w > 0 ? 1 - fx : fx, maxH = h > 0 ? 1 - fy : fy;
  if (ratio) {
    const k = Math.min(1, maxW / Math.abs(w), maxH / Math.abs(h));
    w *= k;
    h *= k;
  } else {
    w = Math.sign(w) * Math.min(Math.abs(w), maxW);
    h = Math.sign(h) * Math.min(Math.abs(h), maxH);
  }
  return { ...a, x: Math.min(fx, fx + w), y: Math.min(fy, fy + h), w: Math.abs(w), h: Math.abs(h) };
}

// ページを右に90度回したとき、書き込みも中身に合わせて一緒に回す。W×H のページが H×W になる
export function rotateAnn(a: Ann, W: number, H: number): Ann {
  const turn = ([u, v]: Point): Point => [1 - v, u];
  if (a.type === 'ink') return { ...a, points: a.points.map(turn) };
  if (a.type === 'arrow') {
    const [x1, y1] = turn([a.x1, a.y1]), [x2, y2] = turn([a.x2, a.y2]);
    return { ...a, x1, y1, x2, y2 };
  }
  if (a.type === 'image') {
    // 画像は向きを変えず、中心だけ動かす（見た目の大きさはそのまま）
    const [cx, cy] = turn([a.x + a.w / 2, a.y + a.h / 2]);
    const w = (a.w * W) / H, h = (a.h * H) / W;
    const k = Math.min(1, 1 / w, 1 / h);
    return { ...a, x: Math.max(0, Math.min(1 - w * k, cx - (w * k) / 2)), y: Math.max(0, Math.min(1 - h * k, cy - (h * k) / 2)), w: w * k, h: h * k };
  }
  if (isBox(a)) return { ...a, x: 1 - (a.y + a.h), y: a.x, w: a.h, h: a.w };
  const [x, y] = turn([a.x, a.y]);
  return { ...a, x, y };
}

// 矢じりの2つの端
export function arrowHead(x1: number, y1: number, x2: number, y2: number, len: number): [Point, Point] {
  const dir = Math.atan2(y2 - y1, x2 - x1);
  const end = (turn: number): Point => [x2 + Math.cos(dir + turn) * len, y2 + Math.sin(dir + turn) * len];
  return [end(Math.PI * 0.82), end(-Math.PI * 0.82)];
}
