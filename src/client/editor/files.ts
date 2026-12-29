import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import { say, setUi, showHint } from '../ui';
import { endTyping } from './anns';
import { dropHits } from './bars';
import { pinPages, textUnits } from './flow/layout';
import { closeMarkPop } from './flow/marks';
import { endText } from './flow/text';
import { commit } from './history';
import { setTool } from './mode';
import type { Doc, Flow, Page } from './model';
import { byDoc } from './pdf';
import { isAbort, PDF_TYPES, setFile } from './save';
import { scheduleSave, type Session, setSaved } from './saving';
import { render, renderAll } from './screen';
import { hist, newId, S } from './state';
import { store } from './store';
import { $, clamp, messageOf } from './util';
import { fit } from './zoom';

// PDFを開く・つなげる・閉じる

type Bytes = Uint8Array<ArrayBuffer>;
async function readPdf(name: string, bytes: Bytes, id = newId('d')): Promise<Doc> {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const lib = await PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
  return { id, name, bytes, pdf, lib };
}
const pagesOf = ({ id, pdf }: Doc) => Array.from({ length: pdf.numPages }, (_, i): Page => ({ key: `${id}-p${i + 1}`, docId: id, num: i + 1, rot: 0, anns: [] }));
// PDFの中身も自動保存しておく（ほかは saving.ts）
const keep = (doc: Doc) => store.set(`doc:${doc.id}`, doc.bytes).catch(() => {});

// いま開いているものを片づけて、doc だけを開く。なければ、何も開いていない状態にする
async function replaceAll(doc?: Doc) {
  endTyping();
  await endText(false);
  closeMarkPop();
  await store.clear().catch(() => {});
  if (doc) await keep(doc);
  Object.assign(S, {
    docs: doc ? [doc] : [], pages: doc ? pagesOf(doc) : [], cur: 0, selected: new Set(), selAnn: null,
    flows: {}, assets: {}, start: S.start && {}, selBlock: null,
  });
  Object.assign(hist, { undo: [], redo: [] });
  setUi({ convertError: null });
}
async function openFresh(file: File, handle: FileSystemFileHandle | null = null) {
  const doc = await readPdf(file.name, new Uint8Array(await file.arrayBuffer())); // 壊れたファイルなら、いまの作業を残す
  await replaceAll(doc);
  setFile(handle);
  await fit('page');
  say('');
  showHint();
}
async function merge(file: File) {
  const doc = await readPdf(file.name, new Uint8Array(await file.arrayBuffer()));
  await keep(doc);
  commit();
  S.docs.push(doc);
  S.pages.push(...pagesOf(doc));
  say(`${file.name} を末尾に結合（${doc.pdf.numPages}ページ）`);
}
async function load(read: () => Promise<void>) {
  try {
    setSaved('読み込み中…');
    await read();
    await renderAll();
    scheduleSave();
  } catch (err) {
    console.error(err);
    say(`読み込みに失敗: ${messageOf(err)}`);
    setSaved('');
  }
}
export const openFile = (file: File, handle?: FileSystemFileHandle | null) => load(() => openFresh(file, handle));
export const mergeFile = (file: File) => load(() => (S.pages.length ? merge(file) : openFresh(file)));

export async function pickOpen() {
  if (!window.showOpenFilePicker) return $('openInput').click();
  let handle: FileSystemFileHandle;
  try {
    [handle] = await window.showOpenFilePicker({ types: PDF_TYPES, excludeAcceptAllOption: false });
  } catch (err) {
    if (!isAbort(err)) $('openInput').click();
    return;
  }
  await openFile(await handle.getFile(), handle);
}
export async function openSample(file: string, name: string) {
  try {
    const res = await fetch(`samples/${file}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await openFile(new File([await res.arrayBuffer()], name, { type: 'application/pdf' }));
  } catch (err) {
    console.error(err);
    say(`サンプルを開けませんでした: ${messageOf(err)}`);
  }
}
// 画面にドロップしたファイルを開く。開いているときは末尾に結合する
export async function dropFiles(data: DataTransfer) {
  // ドロップしたファイルにも上書きできるように、取れるときはファイルの場所も受け取る（await の前に呼ばないと取れない）
  const handle = !S.pages.length && data.items.length === 1 ? data.items[0].getAsFileSystemHandle?.() : null;
  const files = [...data.files].filter((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
  if (!files.length) return say('PDFファイルをドロップしてください');
  const h = await handle?.catch(() => null);
  for (const file of files) {
    if (S.pages.length) await mergeFile(file);
    else await openFile(file, h?.kind === 'file' ? (h as FileSystemFileHandle) : null);
  }
}

// 最初の画面に戻る。書き込みなどがあれば、保存するか先に聞く
export async function goHome() {
  if (!S.pages.length) return;
  endTyping();
  await endText();
  if (hist.undo.length || Object.keys(S.flows).length || S.pages.some((p) => p.anns.length)) setUi({ leave: true });
  else await leave();
}
export async function leave() {
  setUi({ ai: false });
  if (S.pages.length) {
    await replaceAll();
    dropHits();
    setSaved('');
    void render();
  }
  setTool('select');
  window.scrollTo(0, 0);
}

// 前回の続きを読み戻す。戻り値は、続きがあったか
export async function restore() {
  const saved = await store.get<Session>('session').catch(() => null);
  if (!saved?.pages?.length) return false;
  for (const { id, name } of saved.docs) {
    const bytes = await store.get<Bytes>(`doc:${id}`);
    if (bytes) S.docs.push(await readPdf(name, bytes, id));
  }
  S.uid = saved.uid;
  S.assets = saved.assets ?? {};
  S.flows = saved.flows ?? {};
  Object.values(S.flows).forEach(fillIn);
  S.pages = saved.pages.filter((p) => p.blank || byDoc(p.docId));
  if (!S.pages.length) return false;
  S.cur = clamp(Math.trunc(Number(saved.cur)) || 0, 0, S.pages.length - 1);
  S.zoom = saved.zoom;
  S.selected = new Set(saved.selected);
  S.pageNo = !!saved.pageNo;
  S.file = (await store.get<FileSystemFileHandle>('handle').catch(() => null)) ?? null;
  setSaved('前回の続きから');
  return true;
}
// 前の版で保存した文書には、まだなかった項目を補う
function fillIn(f: Flow) {
  f.left ??= 56;
  f.right ??= f.W - 56;
  f.marks ??= [];
  f.versions ??= [];
  f.curVer ??= 0;
  for (const v of f.versions) {
    v.order ??= [];
    v.marks ??= [];
  }
  for (const { t } of textUnits(f)) {
    t.font ??= 'sans';
    t.bold ??= false;
    t.color ??= '#000000';
    t.align ??= 'left';
  }
  if (!f.paged) pinPages(f);
}
