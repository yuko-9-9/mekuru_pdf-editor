import { askOverwrite, canPick, say } from '../ui';
import { endTyping } from './anns';
import { syncUi } from './bars';
import { buildPdf } from './export';
import { endText } from './flow/text';
import { setSaved } from './saving';
import { baseName, S } from './state';
import { store } from './store';
import { $, download, messageOf } from './util';

// 保存・抽出・印刷

export const PDF_TYPES = [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }];
export const isAbort = (err: unknown) => err instanceof Error && err.name === 'AbortError';

let overwriteOk = false; // このファイルに上書きしてよいか、もう確かめたか
export function setFile(file: FileSystemFileHandle | null, ok = false) {
  S.file = file;
  overwriteOk = ok;
  store.set('handle', file).catch(() => {});
  syncUi();
}

// 書き込みの途中なら終えて、全部のページをPDFにする
async function wholePdf() {
  endTyping();
  await endText();
  return buildPdf([...S.pages.keys()]);
}

// 保存先のファイルを決める。やめたら null
async function pickFile(as: boolean) {
  if (S.file && !as) {
    const answer = overwriteOk ? 'ok' : await askOverwrite(S.file.name);
    if (answer === 'ok') overwriteOk = true;
    if (answer !== 'as') return answer && S.file;
  }
  try {
    return await window.showSaveFilePicker!({ suggestedName: `${baseName()}${S.file ? '-edited' : ''}.pdf`, types: PDF_TYPES });
  } catch (err) {
    if (isAbort(err)) return null;
    throw err;
  }
}
async function writeTo(file: FileSystemFileHandle, pdf: Blob) {
  const w = await file.createWritable();
  await w.write(pdf);
  await w.close();
}
// 戻り値は、保存できたか。as は「別の名前で保存」
export async function savePdf(to?: 'as' | 'download') {
  if (!S.pages.length) {
    say('先にPDFを開いてください');
    return false;
  }
  try {
    // ファイル選びの画面はボタンを押した直後でないと出せないので、PDFを作る前に決める
    const pick = canPick && to !== 'download', file = pick ? await pickFile(to === 'as') : null;
    if (pick && !file) return false;
    if (file?.queryPermission && (await file.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await file.requestPermission!({ mode: 'readwrite' })) !== 'granted') {
      throw new Error('ファイルに書き込む許可がありませんでした');
    }
    setSaved('保存中…');
    const pdf = await wholePdf();
    if (file) {
      await writeTo(file, pdf);
      if (file !== S.file) setFile(file, true);
      setSaved(`「${file.name}」に保存しました`);
      say(`「${file.name}」に保存しました（⌘S でまた上書き）`);
    } else {
      download(pdf, `${baseName()}-edited.pdf`);
      setSaved('ダウンロードしました');
    }
    return true;
  } catch (err) {
    console.error(err);
    say(`保存に失敗しました: ${messageOf(err)}`);
    setSaved('');
    return false;
  }
}

// チェックしたページを別のPDFにする
export async function extract() {
  const indices = [...S.pages.keys()].filter((i) => S.selected.has(S.pages[i].key));
  if (!indices.length) return say('左の一覧で、抽出したいページにチェックを入れてください');
  try {
    download(await buildPdf(indices), `${baseName()}-extract.pdf`);
  } catch (err) {
    console.error(err);
    say(`抽出に失敗しました: ${messageOf(err)}`);
  }
}

export async function print() {
  say('印刷の準備をしています…');
  try {
    const url = URL.createObjectURL(await wholePdf());
    document.getElementById('printFrame')?.remove();
    const frame = document.createElement('iframe');
    frame.id = 'printFrame';
    frame.title = '印刷用';
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
    frame.addEventListener('load', () => window.setTimeout(() => {
      try {
        frame.contentWindow!.focus();
        frame.contentWindow!.print();
        say('');
      } catch {
        // 印刷画面を出せないブラウザーでは、別のタブで開いて、そこから印刷してもらう
        window.open(url, '_blank');
        say('別のタブでPDFを開きました。そこから印刷してください');
      }
    }, 300));
    frame.src = url;
    document.body.append(frame);
  } catch (err) {
    console.error(err);
    say(`印刷の準備に失敗しました: ${messageOf(err)}`);
  }
}
