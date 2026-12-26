import { arrowHead, isText, type Ann, type TextAnn } from '../annotations';
import { FONTS, LINE_H } from '../fonts';

type Props = { a: Ann; W: number; H: number; z: number };

function Text({ a, x, y, z }: { a: TextAnn; x: number; y: number; z: number }) {
  const note = a.type === 'note';
  const size = (note ? 12 : a.size || 12) * z;
  // 付箋メモは、下の文字と重なっても読めるように白くふちどる
  const halo = { paintOrder: 'stroke', stroke: '#fff', strokeWidth: `${size * 0.2}px`, strokeLinejoin: 'round' } as const;
  return (
    <text x={x} y={y} fontSize={size} fill={note ? '#111' : a.color} fontFamily={FONTS[a.font ?? 'sans']} style={note ? halo : undefined}>
      {a.text.split('\n').map((line, i) => <tspan key={i} x={x} y={y + (i + 0.5) * LINE_H * size} dominantBaseline="central">{line || ' '}</tspan>)}
    </text>
  );
}

// 形。W・H はページの大きさ（px）、z は倍率。書き出すPDFと同じ比率で描く
function Shape({ a, W, H, z }: Props) {
  if (isText(a)) {
    if (a.type === 'text') return <Text a={a} x={a.x * W} y={a.y * H} z={z} />;
    return (
      <>
        <circle cx={a.x * W} cy={a.y * H} r={9 * z} fill={a.color} stroke="#333" strokeWidth={z} />
        <Text a={a} x={a.x * W + 14 * z} y={a.y * H - 0.5 * LINE_H * 12 * z} z={z} />
      </>
    );
  }
  const width = (a.width || 3) * z;
  if (a.type === 'arrow' || a.type === 'ink') {
    let d: string;
    if (a.type === 'ink') d = a.points.map(([u, v], i) => `${i ? 'L' : 'M'}${u * W} ${v * H}`).join(' ');
    else {
      const [x1, y1, x2, y2] = [a.x1 * W, a.y1 * H, a.x2 * W, a.y2 * H];
      const [p, q] = arrowHead(x1, y1, x2, y2, 6 * z + width * 2);
      d = `M${x1} ${y1}L${x2} ${y2}M${p[0]} ${p[1]}L${x2} ${y2}L${q[0]} ${q[1]}`;
    }
    // 細い線でも掴みやすいように、透明の太い線を下に敷く
    return (
      <>
        <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(14, width)} />
        <path d={d} fill="none" stroke={a.color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      </>
    );
  }
  const box = { x: a.x * W, y: a.y * H, width: a.w * W, height: a.h * H };
  if (a.type === 'hi') return <rect {...box} fill={a.color} fillOpacity={0.45} style={{ mixBlendMode: 'multiply' }} />;
  if (a.type === 'image') return <image {...box} href={a.src} preserveAspectRatio="none" />;
  if (a.type === 'white') return <rect {...box} fill="#fff" />;
  if (a.type === 'rect') return <rect {...box} fill="transparent" stroke={a.color} strokeWidth={width} />;
  return <ellipse cx={box.x + box.width / 2} cy={box.y + box.height / 2} rx={box.width / 2} ry={box.height / 2} fill="transparent" stroke={a.color} strokeWidth={width} />;
}

// 1つの書き込み
export const Annotation = (props: Props) => (
  <g className={`ann ${props.a.type}`} data-id={props.a.id}><Shape {...props} /></g>
);
