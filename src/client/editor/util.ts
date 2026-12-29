export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
export const median = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)];
export const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function newCanvas(width: number, height: number) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}
export const loadImg = (src: string) => new Promise<HTMLImageElement>((ok, ng) => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => ng(new Error('画像を読み込めませんでした'));
  img.src = src;
});

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
