import { useSyncExternalStore } from 'react';

// 画面の状態。React の部品と editor.mjs の両方から読み書きできるように、React の外に置く
type Ui = { guide: boolean; guideStep: number; help: boolean };

const GUIDE_SEEN = 'mekuru.guideSeen';
let ui: Ui = { guide: false, guideStep: 0, help: false };
const listeners = new Set<() => void>();

function set(next: Partial<Ui>) {
  ui = { ...ui, ...next };
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export const useUi = () => useSyncExternalStore(subscribe, () => ui);

export const guideSeen = () => !!localStorage.getItem(GUIDE_SEEN);
// 番号を渡さなければ、前に見ていたステップから開く
export function openGuide(step = ui.guideStep) {
  localStorage.setItem(GUIDE_SEEN, '1');
  set({ guide: true, guideStep: step });
}
export const showGuideStep = (guideStep: number) => set({ guideStep });
export const closeGuide = () => set({ guide: false });
export const openHelp = () => set({ help: true });
export const closeHelp = () => set({ help: false });
