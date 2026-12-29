import type { Size } from './model';

// pdf.js のページのうち、ここで使うところ。白紙と編集モードのページも同じ形にして、同じように描く
export type View = { width: number; height: number };
export type PageView = {
  rotate: number;
  getViewport(o: { scale: number; rotation: number }): View;
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: View }): { promise: Promise<void>; cancel(): void };
  getTextContent(): Promise<{ items: ({ str: string } | { type: string })[] }>;
};

export function blankPage({ w, h }: Size): PageView {
  return {
    rotate: 0,
    getViewport: ({ scale, rotation }) => (rotation % 180 ? { width: h * scale, height: w * scale } : { width: w * scale, height: h * scale }),
    render({ canvasContext: ctx, viewport }) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, viewport.width, viewport.height);
      return { promise: Promise.resolve(), cancel() {} };
    },
    getTextContent: async () => ({ items: [] }),
  };
}
