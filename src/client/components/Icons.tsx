// 自作アイコン（24×24・線で描く）。<svg><use href="#i-名前" /></svg> で使う
export function Icons() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <symbol id="i-logo" viewBox="0 0 64 64">
          <path d="M14 6h36a4 4 0 0 1 4 4v30L36 58H14a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z" fill="currentColor"/>
          <path d="M54 40 36 58V46a6 6 0 0 1 6-6z" fill="#81d8d0"/>
          <path d="M20 19h24M20 27h24M20 35h12" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round"/>
        </symbol>
        <symbol id="i-open" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1"/><path d="M3 7v11a2 2 0 0 0 2 2h13.2a2 2 0 0 0 1.9-1.4L22 12H7.5a2 2 0 0 0-1.9 1.4L3 20"/></symbol>
        <symbol id="i-merge" viewBox="0 0 24 24"><rect x="3" y="3" width="11" height="14" rx="2"/><path d="M10 21h9a2 2 0 0 0 2-2V9"/><path d="M8.5 7.5v5M6 10h5"/></symbol>
        <symbol id="i-download" viewBox="0 0 24 24"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></symbol>
        <symbol id="i-more" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/></symbol>
        <symbol id="i-undo" viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></symbol>
        <symbol id="i-redo" viewBox="0 0 24 24"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></symbol>
        <symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></symbol>
        <symbol id="i-select" viewBox="0 0 24 24"><path d="M5 3.5 18.5 10l-5.8 1.9L10 18z"/><path d="m13 12 5 5"/></symbol>
        <symbol id="i-text" viewBox="0 0 24 24"><path d="M5 6V4.5h14V6"/><path d="M12 4.5v15"/><path d="M9 19.5h6"/></symbol>
        <symbol id="i-note" viewBox="0 0 24 24"><path d="M5 4h14a1 1 0 0 1 1 1v10l-5 5H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M14 20v-4a1 1 0 0 1 1-1h5"/><path d="M8 9h8M8 12.5h5"/></symbol>
        <symbol id="i-pen" viewBox="0 0 24 24"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/><path d="m14.5 5.5 3 3"/></symbol>
        <symbol id="i-marker" viewBox="0 0 24 24"><path d="m9 15 7.6-9.9a2 2 0 0 1 2.9-.3l.7.7a2 2 0 0 1-.3 2.9L10 16"/><path d="M8 13.5 11.5 17 9.5 19H6v-3.5z"/><path d="M4 21h16" strokeWidth="3" strokeOpacity=".45"/></symbol>
        <symbol id="i-rect" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="1.5"/></symbol>
        <symbol id="i-ellipse" viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="8.5" ry="7"/></symbol>
        <symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 19 19 5"/><path d="M10 5h9v9"/></symbol>
        <symbol id="i-white" viewBox="0 0 24 24"><path d="M4 8h9M4 12h6M4 16h9" strokeOpacity=".45"/><rect x="8" y="6.5" width="12" height="11" rx="1.5" fill="#fff" strokeDasharray="2.6 2"/></symbol>
        <symbol id="i-retext" viewBox="0 0 24 24"><path d="M3 6h9M3 10h6M3 14h4" strokeOpacity=".45"/><path d="M16.5 4.5a2 2 0 0 1 2.8 2.8L11 15.6l-3.6.8.8-3.6z"/><path d="M4 20h16"/></symbol>
        <symbol id="i-image" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m4 18 5-5 3.5 3.5L15 14l5 5"/></symbol>
        <symbol id="i-sign" viewBox="0 0 24 24"><path d="M3 17c2.5 0 3.5-9 6-9s-1 9 2 9 3-5 5-5 1 4 3 4"/><path d="M3 21h18"/></symbol>
        <symbol id="i-stamp" viewBox="0 0 24 24"><path d="M9.5 12.5 9 8.5a3 3 0 1 1 6 0l-.5 4"/><rect x="4" y="12.5" width="16" height="4" rx="1.5"/><path d="M6 20h12"/></symbol>
        <symbol id="i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></symbol>
        <symbol id="i-page-plus" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11v6M9 14h6"/></symbol>
        <symbol id="i-help" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/></symbol>
        <symbol id="i-fit-page" viewBox="0 0 24 24"><rect x="6" y="4" width="12" height="16" rx="1.5"/><path d="M3 8V4h3M21 8V4h-3M3 16v4h3M21 16v4h-3"/></symbol>
        <symbol id="i-sweep" viewBox="0 0 24 24"><path d="M4 18c3-1 5-4 6-7"/><path d="M14 4l6 6-7 7-6-6z"/><path d="M4 21h9"/></symbol>
        <symbol id="i-trash" viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.5h6.4a1.5 1.5 0 0 0 1.5-1.5l.8-12"/><path d="M10 11v6M14 11v6"/></symbol>
        <symbol id="i-prev" viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></symbol>
        <symbol id="i-next" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></symbol>
        <symbol id="i-minus" viewBox="0 0 24 24"><path d="M6 12h12"/></symbol>
        <symbol id="i-plus" viewBox="0 0 24 24"><path d="M6 12h12M12 6v12"/></symbol>
        <symbol id="i-fit" viewBox="0 0 24 24"><path d="M4 12h16"/><path d="m7 9-3 3 3 3M17 9l3 3-3 3"/><path d="M4 5v-1M20 5v-1M4 20v-1M20 20v-1"/></symbol>
        <symbol id="i-rotate" viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/></symbol>
        <symbol id="i-up" viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"/></symbol>
        <symbol id="i-down" viewBox="0 0 24 24"><path d="m6 10 6 6 6-6"/></symbol>
        <symbol id="i-close" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></symbol>
        <symbol id="i-extract" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4"/><path d="M14 3l5 5v3"/><path d="M15 15h6m-3-3 3 3-3 3"/></symbol>
        <symbol id="i-save" viewBox="0 0 24 24"><path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8 4v5h7V4"/><path d="M8 20v-6h8v6"/></symbol>
        <symbol id="i-load" viewBox="0 0 24 24"><path d="M12 15V4"/><path d="m8 8 4-4 4 4"/><path d="M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></symbol>
        <symbol id="i-check" viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></symbol>
        <symbol id="i-blocks" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/><path d="M7.5 7h6M7.5 17h9"/></symbol>
        <symbol id="i-gap-less" viewBox="0 0 24 24"><path d="M5 4h14M5 20h14M12 7v3.5M12 17v-3.5M9.5 9l2.5 2.5L14.5 9M9.5 15l2.5-2.5 2.5 2.5"/></symbol>
        <symbol id="i-gap-more" viewBox="0 0 24 24"><path d="M5 11h14M5 13h14M12 9V3.5M12 15v5.5M9.5 6L12 3.5 14.5 6M9.5 18l2.5 2.5 2.5-2.5"/></symbol>
        <symbol id="i-bold" viewBox="0 0 24 24"><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" strokeWidth="2.4"/></symbol>
        <symbol id="i-page-up" viewBox="0 0 24 24"><rect x="5" y="9" width="14" height="12" rx="1.5"/><path d="m8.5 6 3.5-3 3.5 3M12 3v9"/></symbol>
        <symbol id="i-page-down" viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="12" rx="1.5"/><path d="m8.5 18 3.5 3 3.5-3M12 21v-9"/></symbol>
        <symbol id="i-clipboard" viewBox="0 0 24 24"><rect x="5" y="4.5" width="14" height="16.5" rx="2"/><rect x="9" y="3" width="6" height="3.5" rx="1"/><path d="M9 12h6M9 16h4"/></symbol>
        <symbol id="i-section" viewBox="0 0 24 24"><path d="M4 5h11M7 10h13M7 14.5h13M7 19h9"/><path d="M4 9v11" strokeDasharray="1.5 2"/></symbol>
        <symbol id="i-list" viewBox="0 0 24 24"><path d="M10 6h10M10 12h10M10 18h10"/><circle cx="5" cy="6" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="18" r="1.2" fill="currentColor"/></symbol>
        <symbol id="i-list-num" viewBox="0 0 24 24"><path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 4.5 5.5 4v4M3.8 10.5a1.3 1.3 0 0 1 2.4.6c0 .9-2.4 1.6-2.4 2.9h2.6M3.8 16.3h2.3l-1.2 1.4a1.3 1.3 0 1 1-1.1 2" strokeWidth="1.3"/></symbol>
        <symbol id="i-format" viewBox="0 0 24 24"><path d="M4 6h16M4 10h10M4 14h16M4 18h10"/><circle cx="18" cy="18" r="2.4"/></symbol>
        <symbol id="i-print" viewBox="0 0 24 24"><path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/></symbol>
        <symbol id="i-replace" viewBox="0 0 24 24"><circle cx="9" cy="9" r="5"/><path d="m13 13 3 3"/><path d="M14 20h7m-2.5-2.5L21 20l-2.5 2.5" strokeWidth="1.5"/></symbol>
        <symbol id="i-float" viewBox="0 0 24 24"><path d="M4 6h16M4 10h6M4 14h6M4 18h16" strokeOpacity=".45"/><rect x="12" y="8.5" width="9" height="7.5" rx="1.2"/><path d="m14 4 2-2 2 2" strokeWidth="1.5"/></symbol>
        <symbol id="i-table" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 9.5h17M3.5 14.5h17M10 4.5v15"/></symbol>
        <symbol id="i-edit" viewBox="0 0 24 24"><path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M18.4 3.6a2 2 0 0 1 2.9 2.9L12.5 15.3l-3.8.9.9-3.8z"/></symbol>
        <symbol id="i-grip" viewBox="0 0 24 24"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="3.2" strokeLinecap="round"/></symbol>
        <symbol id="i-sparkle" viewBox="0 0 24 24"><path d="M15.5 3.5a2.1 2.1 0 0 1 3 3L9 16l-3.8 1 1-3.8z"/><path d="m13.5 5.5 3 3"/><path d="M4 20.5c1.6-1.3 3-1.3 4.2 0s2.6 1.3 4.2 0 3-1.3 4.2 0 2.4 1 3.4.4"/></symbol>
        <symbol id="i-lock" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></symbol>
      </defs>
    </svg>
  );
}
