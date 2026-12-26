// 書き込みと編集モードの文字に使う書体
export type Font = 'sans' | 'serif' | 'mono';
export const LINE_H = 1.3; // 書き込みの行の高さ（文字の大きさの何倍か）
export const TEXT_FONT = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';
export const FONTS: Record<Font, string> = {
  sans: TEXT_FONT,
  serif: '"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", "Noto Serif JP", "Times New Roman", serif',
  mono: 'ui-monospace, Menlo, Consolas, "Noto Sans Mono", monospace',
};
