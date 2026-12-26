import { editor } from '../editorApi';
import { LEVELS, type Level, type ToolsView } from '../flow';
import { BarButton } from './BarButton';
import { FormatPanel } from './FormatPanel';
import { Grip } from './Grip';
import { TablePanel } from './TablePanel';

// ボタンの列から開く小さなパネル。id は、開いたブロック
export type Panel = { id: string; kind: 'format' | 'table' };
type Props = { tools: ToolsView; panel: Panel['kind'] | null; onPanel: (panel: Panel | null) => void };

const Line = () => <i className="fsep"></i>;

// 選んでいる文字の、見出し・太字・リスト
function TextTools({ id, text, heading }: { id: string; text: NonNullable<ToolsView['text']>; heading: boolean }) {
  const { level, bold, list } = text;
  return (
    <>
      <BarButton icon="text" tip="文字を直す（Enter）" onClick={() => editor.editText?.(text.id)} />
      <select className="fstyle" data-tip="見出し・本文" aria-label="見出し・本文" value={level} onChange={(e) => {
        e.target.blur(); // 続けて、キーでブロックを動かせるように
        editor.setTextStyle?.({ level: e.target.value as Level });
      }}>
        {Object.entries(LEVELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
      <BarButton icon="bold" tip="太字（⌘B）" on={bold} onClick={() => editor.setTextStyle?.({ bold: !bold })} />
      <BarButton icon="list" tip="箇条書き（Enterで次の項目、空のままEnterで終わり）" on={list === 'bullet'} onClick={() => editor.setTextStyle?.({ list: 'bullet' })} />
      <BarButton icon="list-num" tip="番号付きリスト（番号は自動で振り直し）" on={list === 'num'} onClick={() => editor.setTextStyle?.({ list: 'num' })} />
      {heading && <BarButton icon="section" tip="見出しの下までまとめて選ぶ（まとめてコピー・複製・移動）" onClick={() => editor.selectSection?.(id)} />}
    </>
  );
}

// 選んでいるブロックのボタンの列と、そこから開く小さなパネル
export function BlockBar({ tools, panel, onPanel }: Props) {
  const { id, count, type, text, heading, cell, below } = tools;
  const many = count > 1;
  const all = many ? 'まとめて' : '';
  const toggle = (kind: Panel['kind']) => onPanel(panel === kind ? null : { id, kind });
  const place = `fpop${below ? ' above' : ''}`;
  return (
    <>
      <div className={`fbar${below ? ' below' : ''}`}>
        <Grip />{/* 細い画面では、横のつまみがこの列に隠れるので、列の先頭のつまみを使う */}
        {many ? <span className="fcount">{`${count}個`}</span> : (
          <>
            {type === 'img' && <BarButton icon="float" tip="本文から外して、好きな位置に重ねる" onClick={() => editor.blockToFloat?.(id)} />}
            {text && <TextTools id={id} text={text} heading={heading} />}
            {cell && <BarButton icon="table" tip="表：行・列の追加と削除" on={panel === 'table'} onClick={() => toggle('table')} />}
            <BarButton icon="format" tip="書式・間隔・改ページ" on={panel === 'format'} onClick={() => toggle('format')} />
          </>
        )}
        <Line />
        <BarButton icon="up" tip={`${all}前へ（Alt+↑）`} onClick={() => editor.moveBlockBy?.(id, -1)} />
        <BarButton icon="down" tip={`${all}後ろへ（Alt+↓）`} onClick={() => editor.moveBlockBy?.(id, 1)} />
        <BarButton icon="page-up" tip={`${all}前のページへ移す`} onClick={() => editor.moveToPage?.(id, -1)} />
        <BarButton icon="page-down" tip={`${all}次のページへ移す`} onClick={() => editor.moveToPage?.(id, 1)} />
        <Line />
        {!many && <BarButton icon="page-plus" tip="この下に段落を足す" onClick={() => editor.addBlockAfter?.(id)} />}
        <BarButton icon="copy" tip={`${all}複製（⌘D）`} onClick={() => editor.duplicateBlock?.(id)} />
        <BarButton icon="clipboard" tip={`${all}コピー（⌘C）。貼りたい所を選んで ⌘V`} onClick={() => editor.copyBlock?.(id)} />
        <BarButton icon="trash" tip={`${all}削除（Delete）`} onClick={() => editor.deleteBlock?.(id)} />
      </div>
      {!many && panel === 'format' && <FormatPanel tools={tools} className={place} />}
      {!many && panel === 'table' && cell && <TablePanel id={id} cell={cell} className={place} onDone={() => onPanel(null)} />}
    </>
  );
}
