import type { ReactNode } from 'react';

export type GuideStep = {
  title: string;
  art: ReactNode;
  text: ReactNode;
};

// 使い方ガイドの中身。1つが1ステップ
export const guideSteps = (openShortcuts: () => void): GuideStep[] => [
  {
    title: 'はじめに',
    art: (
      <>
        <svg className="ga-big"><use href="#i-logo"/></svg>
        <div className="ga-chips"><span><svg><use href="#i-lock"/></svg>送信しない</span><span><svg><use href="#i-check"/></svg>自動保存</span></div>
      </>
    ),
    text: (
      <>
        <h2>PDFを開いて、直して、そのまま保存</h2>
        <p>mekuru はブラウザーだけで動くPDFエディターです。インストールもログインも要りません。</p>
        <ul>
          <li>開いたファイルは<b>どこにも送られません</b>（AIで添削するときだけ、選んだ文字を送ります）</li>
          <li>作業は<b>自動で保存</b>されます。閉じても、次に開いたときに続きから</li>
          <li>直した結果は、右上の <b>「保存」</b>（⌘S）で開いたPDFにそのまま上書き保存</li>
        </ul>
      </>
    ),
  },
  {
    title: '開く',
    art: (
      <>
        <svg className="ga-big"><use href="#i-open"/></svg>
        <div className="ga-chips"><span>ドラッグ＆ドロップ</span><span><kbd>⌘</kbd><kbd>O</kbd></span></div>
      </>
    ),
    text: (
      <>
        <h2>1. PDFを開く</h2>
        <ul>
          <li>PDFを画面に<b>ドラッグ＆ドロップ</b>するか、右上の <b>「開く」</b> から選びます</li>
          <li>もう1つ開くと、今のPDFの<b>後ろにつなげます</b>（「結合」ボタンでも同じ）</li>
          <li>左の一覧でページを選び、下のバーで拡大・縮小やページ全体表示ができます</li>
        </ul>
      </>
    ),
  },
  {
    title: '書き込む',
    art: (
      <>
        <div className="ga-tools"><span><svg><use href="#i-text"/></svg>文字</span><span><svg><use href="#i-pen"/></svg>ペン</span><span><svg><use href="#i-marker"/></svg>マーカー</span><span><svg><use href="#i-rect"/></svg>四角</span><span><svg><use href="#i-arrow"/></svg>矢印</span><span><svg><use href="#i-sign"/></svg>署名</span><span><svg><use href="#i-stamp"/></svg>はんこ</span><span><svg><use href="#i-image"/></svg>画像</span></div>
      </>
    ),
    text: (
      <>
        <h2>2. 書き込む</h2>
        <ul>
          <li>上のツールバーで道具を選んで、ページの上をクリック・ドラッグ</li>
          <li><b>文字</b>はクリックした場所に入力。<kbd>Enter</kbd> で確定、<kbd>Shift</kbd>+<kbd>Enter</kbd> で改行</li>
          <li><b>選択</b>（<kbd>V</kbd>）で動かす・角で大きさを変える。<b>ダブルクリック</b>で文字を直す</li>
          <li>色・太さ・文字の大きさはツールバーの右側で。署名は一度書けば保存して使い回せます</li>
        </ul>
      </>
    ),
  },
  {
    title: '元の文字を直す',
    art: (
      <>
        <div className="ga-demo"><span className="ga-old">2026年<s>3月</s></span><span className="ga-arrow">→</span><span className="ga-new">2026年4月</span></div>
        <div className="ga-chips"><span><svg><use href="#i-retext"/></svg>文字を直す <kbd>E</kbd></span></div>
      </>
    ),
    text: (
      <>
        <h2>3. PDFにもともとある文字を直す</h2>
        <ul>
          <li>ツールバーの <b>「文字を直す」</b> を選び、直したい<b>行をクリック</b></li>
          <li>その行が同じ位置・大きさの入力欄に変わるので、そのまま書き直せます</li>
          <li>ちょっとした数字や名前の修正に向いています。段落ごと書き直すなら次の「編集モード」へ</li>
        </ul>
      </>
    ),
  },
  {
    title: '編集',
    art: (
      <>
        <div className="ga-blocks"><div className="gb gb-sel"><i></i><i></i><i className="short"></i><span className="gb-grip">⋮⋮</span></div><div className="gb gb-img"></div><div className="gb"><i></i><i className="short"></i></div></div>
        <div className="ga-chips"><span><svg><use href="#i-edit"/></svg>編集 <kbd>B</kbd></span></div>
      </>
    ),
    text: (
      <>
        <h2>4. 編集（Wordのように直す）</h2>
        <ul>
          <li><b>「編集」</b> を選ぶと、全ページがそのまま<b>ブロック</b>（段落・表・画像）に分かれます。編集中は背景がうっすら水色になり、上の「終わる」で抜けられます</li>
          <li>段落を<b>ダブルクリック</b>してそのまま書き直し。文字が増えると<b>枠が伸び</b>、入りきらない分だけ<b>次のページへ送ります</b></li>
          <li>左の <b>⋮⋮</b> をドラッグ、または <kbd>Alt</kbd>+<kbd>↑</kbd><kbd>↓</kbd> で<b>並べ替え</b>。<b>別のページへ</b>も動かせて、ほかのページの中身はずれません。上に出るボタンで追加・複製・削除</li>
          <li>表や見出しの線・背景も元のまま。マスの中の文字も直せて、増えると枠ごと伸びます。見出し・太字はバーから、遠いページへは左のページ一覧にドラッグ、⌘C / ⌘V でコピー＆貼り付けできます。見出しとその下をまとめて選ぶには、バーの「見出しの下までまとめて選ぶ」か Shift+クリック。「…」メニューからいつでも元に戻せます</li>
          <li><b>表</b>：マスを選んでバーの表ボタンから行・列の追加と削除。空のマスはダブルクリックで入力。<b>画像・署名・はんこ</b>は本文とは別にページの上に重なるので、ドラッグで好きな位置へ（右下の丸で大きさ、バーで本文の流れに入れることも）</li>
          <li><b>箇条書き・番号付き</b>はバーのボタンで切り替え。リストの中で <kbd>Enter</kbd> を押すと次の項目（番号は自動で振り直し）、空のまま <kbd>Enter</kbd> か記号の後ろで <kbd>Backspace</kbd> で外れます。<b>書式</b>ボタンで配置・行間・明朝／ゴシック・下線・上の間隔・<b>改ページ</b></li>
        </ul>
      </>
    ),
  },
  {
    title: 'AI添削',
    art: (
      <>
        <div className="ga-pop"><div className="ga-line">会議の内容を<mark>ご説明します</mark>。</div><div className="ga-card"><del>説明します</del> → <ins>ご説明します</ins><small>ていねいな言い方に</small></div></div>
        <div className="ga-chips"><span className="ai"><svg><use href="#i-sparkle"/></svg>AI添削</span></div>
      </>
    ),
    text: (
      <>
        <h2>5. Claude で添削する</h2>
        <ul>
          <li>ツールバーの <b>「AI添削」</b> を開き、<b>誤字・表現 / 構成の見直し / 簡潔に / ていねいに</b> から選ぶ</li>
          <li>直った所に<b>色</b>がつきます。押すと<b>変更前 → 変更後</b>と理由が出て、1か所ずつ<b>元に戻す</b>ことも</li>
          <li>何回か添削すると<b>版ごとに色が変わり</b>、右の「版の履歴」から原文や前の版に戻せます</li>
          <li>APIキーが無くても大丈夫：<b>「APIキーなしで使う」</b>で頼む文をコピー → claude.ai に貼る → 返事を貼り戻す</li>
        </ul>
      </>
    ),
  },
  {
    title: 'ページの整理',
    art: (
      <>
        <div className="ga-pages"><span>1</span><span className="drag">3</span><span>2</span></div>
        <div className="ga-chips"><span><svg><use href="#i-rotate"/></svg>回転</span><span><svg><use href="#i-copy"/></svg>複製</span><span><svg><use href="#i-trash"/></svg>削除</span><span><svg><use href="#i-extract"/></svg>抽出</span></div>
      </>
    ),
    text: (
      <>
        <h2>6. ページを並べ替える・まとめる</h2>
        <ul>
          <li>一覧のページを<b>ドラッグして並べ替え</b>。スマホやタブレットでは、<b>長く押して</b>つかみます</li>
          <li>各ページの下のボタン（スマホやタブレットでは「…」）で、移動・<b>回転</b>・複製・<b>削除</b></li>
          <li>チェックを入れたページだけを<b>抽出</b>して、別のPDFにできます</li>
          <li>白紙のページの追加、<b>ページ番号</b>、<b>文字数</b>、<b>文字の置き換え</b>、<b>印刷</b>は右上の「…」メニューから</li>
        </ul>
      </>
    ),
  },
  {
    title: '保存する',
    art: (
      <>
        <svg className="ga-big"><use href="#i-download"/></svg>
        <div className="ga-chips"><span><kbd>⌘</kbd><kbd>S</kbd> 保存</span><span><kbd>⌘</kbd><kbd>Z</kbd> 元に戻す</span></div>
      </>
    ),
    text: (
      <>
        <h2>7. 保存する・最初に戻る</h2>
        <ul>
          <li>右上の <b>「保存」</b>（<kbd>⌘</kbd><kbd>S</kbd> / <kbd>Ctrl</kbd>+<kbd>S</kbd>）で、開いたPDFにそのまま上書き保存（Chrome・Edge。はじめの1回だけ確認します）。別のファイルにするなら「…」メニューの「名前を付けて保存」。ほかのブラウザーではダウンロードになります</li>
          <li>間違えたら <kbd>⌘</kbd><kbd>Z</kbd> で元に戻せます</li>
          <li>左上のロゴを押すと、<b>保存するか確認</b>してから最初の画面に戻ります</li>
          <li>キーボードの近道は <button type="button" className="link-btn" onClick={openShortcuts}>ショートカット一覧</button> へ</li>
        </ul>
      </>
    ),
  },
];
