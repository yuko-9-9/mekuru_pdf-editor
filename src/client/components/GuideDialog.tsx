import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { closeGuide, openHelp, showGuideStep, useUi } from '../ui';
import { guideSteps } from './guideSteps';

const steps = guideSteps(() => {
  closeGuide();
  openHelp();
});

// 使い方ガイド（ステップごとに見る）
export function GuideDialog() {
  const { guide: open, guideStep } = useUi();
  const at = Math.max(0, Math.min(steps.length - 1, guideStep));
  const last = at === steps.length - 1;
  const dialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const d = dialog.current!;
    if (open && !d.open) {
      d.showModal();
      next.current!.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => {
    if (open) tabs.current!.children[at]?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [open, at]);

  const go = (i: number) => showGuideStep(Math.max(0, Math.min(steps.length - 1, i)));

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    go(at + (e.key === 'ArrowRight' ? 1 : -1));
  }
  // 外側（暗い部分）を押したら閉じる
  function onClick(e: MouseEvent) {
    if (e.target === dialog.current) closeGuide();
  }

  return (
    <dialog ref={dialog} id="guideDialog" className="dialog guide" aria-label="使い方ガイド" onClose={closeGuide} onKeyDown={onKeyDown} onClick={onClick}>
      <div className="guide-top">
        <span className="guide-kicker">使い方ガイド</span>
        <span id="guideCount" className="guide-count">{`${at + 1} / ${steps.length}`}</span>
        <button id="guideClose" type="button" className="icon-btn small" aria-label="閉じる" title="閉じる" onClick={closeGuide}><svg><use href="#i-close"/></svg></button>
      </div>
      <nav ref={tabs} className="guide-tabs" aria-label="ガイドの項目">
        {steps.map((s, i) => (
          <button key={s.title} type="button" aria-current={i === at} onClick={() => go(i)}>{s.title}</button>
        ))}
      </nav>
      <div className="guide-steps">
        {steps.map((s, i) => (
          <section key={s.title} className="guide-step" hidden={i !== at}>
            <div className="guide-art">{s.art}</div>
            <div className="guide-text">{s.text}</div>
          </section>
        ))}
      </div>
      <div className="guide-nav">
        <button id="guidePrev" type="button" className="btn" disabled={at === 0} onClick={() => go(at - 1)}><svg><use href="#i-prev"/></svg><span>前へ</span></button>
        <div className="guide-dots">
          {steps.map((s, i) => (
            <button key={s.title} type="button" aria-label={`${i + 1}. ${s.title}`} aria-current={i === at} onClick={() => go(i)} />
          ))}
        </div>
        <button ref={next} id="guideNext" type="button" className="btn primary" onClick={() => (last ? closeGuide() : go(at + 1))}><span>{last ? 'はじめる' : '次へ'}</span><svg><use href="#i-next"/></svg></button>
      </div>
    </dialog>
  );
}
