import { editor, type TableOp } from '../editorApi';

const ROWS: { name: string; ops: [string, TableOp][] }[] = [
  { name: '行', ops: [['上に追加', 'rowAbove'], ['下に追加', 'rowBelow'], ['削除', 'delRow']] },
  { name: '列', ops: [['左に追加', 'colLeft'], ['右に追加', 'colRight'], ['削除', 'delCol']] },
];

type Props = { id: string; cell: { row: number; col: number }; className: string; onDone: () => void };

// 表の、選んでいるマスの行と列を足したり消したりするパネル
export function TablePanel({ id, cell, className, onDone }: Props) {
  function run(op: TableOp) {
    onDone();
    editor.tableOp?.(op, id, cell.row, cell.col);
  }
  return (
    <div className={className}>
      {ROWS.map(({ name, ops }) => (
        <div key={name} className="fpop-row"><span>{name}</span>
          {ops.map(([label, op]) => <button key={op} type="button" className={op.startsWith('del') ? 'chip danger' : 'chip'} onClick={() => run(op)}>{label}</button>)}
        </div>
      ))}
      <p className="fpop-note">空のマスはダブルクリックで入力できます</p>
    </div>
  );
}
