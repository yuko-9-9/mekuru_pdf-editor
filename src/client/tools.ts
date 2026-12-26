// ツールバーの道具。key はショートカットの文字、short はボタンの下に出す名前
export const TOOLS = {
  select: { key: 'v', icon: 'select', label: '選択・移動', short: '選択' },
  block: { key: 'b', icon: 'edit', label: '編集（段落・表・画像を直す・並べ替える）', short: '編集' },
  text: { key: 't', icon: 'text', label: '文字', short: '文字' },
  retext: { key: 'e', icon: 'retext', label: 'PDFの文字を書き換える（行をクリック）', short: '文字を直す' },
  note: { key: 'n', icon: 'note', label: '付箋メモ', short: 'メモ' },
  pen: { key: 'p', icon: 'pen', label: 'ペン', short: 'ペン' },
  hi: { key: 'h', icon: 'marker', label: 'マーカー', short: 'マーカー' },
  rect: { key: 'r', icon: 'rect', label: '四角', short: '四角' },
  ellipse: { key: 'o', icon: 'ellipse', label: '丸', short: '丸' },
  arrow: { key: 'a', icon: 'arrow', label: '矢印', short: '矢印' },
  white: { key: 'w', icon: 'white', label: '白で隠す（下の文字データは残ります）', short: '白で隠す' },
};
export type Tool = keyof typeof TOOLS;
