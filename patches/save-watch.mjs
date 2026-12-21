// hwp-pad: 다른 프로그램(한컴 등)과 같은 파일을 오가며 쓸 때의 저장 보호 (2026-12-21).
// 서일 오피스는 파일을 열 때 통째로 읽어 두고, 저장할 때 디스크의 파일이 그사이 바뀌었는지 보지 않았다.
//   · 한컴에서 저장한 내용을 서일 오피스 Ctrl+S 가 말없이 덮어썼다.
//   · 파일을 쓸 수 없을 때(다른 프로그램이 잡고 있음) 오류가 삼켜져 「다운로드」로 빠지고, 화면은 저장된 것처럼 됐다.
//   · .hwp 로 연 문서가 .hwpx 로 갈릴 때(save-hwpx.mjs) 아무 안내가 없었다.
// 여기서 하는 일:
//   1) 열 때·저장할 때 파일 내용의 지문(크기 + 해시)을 핸들에 적어 둔다.
//   2) 제자리 저장 직전에 디스크 파일의 지문을 다시 본다 → 다르면 묻는다(다른 이름으로 저장 / 덮어쓰기 / 취소).
//   3) 제자리 쓰기가 실패하면 다운로드로 빠지지 않고 이유를 알린 뒤 「다른 이름으로 저장」을 권한다.
//   4) window.rhwpStudio.file = { outside(), resync(), reload(), … } — 창으로 돌아올 때 바깥 변경을 알리는
//      web/seoil-sync.js 가 쓴다. 묻는 화면도 그쪽(window.SeoilSync)에 있고, 없으면 confirm() 으로 묻는다.
// save-path.mjs 가 먼저 적용된 뒤의 글을 찾으므로 파일 이름이 그보다 뒤(save-w…)여야 한다.
// 사용: node patches/save-watch.mjs <rhwp-studio/src/engine 디렉터리>
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) throw new Error('usage: node patches/save-watch.mjs <studio src/engine dir>')

function patch(file, pairs) {
  let src = readFileSync(file, 'utf8')
  for (const [find, replace, label] of pairs) {
    const n = src.split(find).length - 1
    if (n !== 1) throw new Error(`${file} ${label}: expected exactly 1 match, found ${n}`)
    src = src.replace(find, () => replace)
  }
  writeFileSync(file, src)
  console.log('patched', file)
}

const fsa = join(dir, '..', 'command', 'file-system-access.ts')

const WATCH = `
// [hwp-pad] save-watch: 파일 내용의 지문. 핸들마다 "우리가 마지막으로 읽거나 쓴 내용"을 적어 둔다.
interface HwpPadMark { size: number; hash: string; modified: number | null }
const hwpPadMarks = new WeakMap<object, HwpPadMark>();
let hwpPadBusy = 0;

function hwpPadHash(bytes: Uint8Array): string {
  // FNV-1a 두 갈래(32비트 ×2). 보안용이 아니라 "같은 내용인가"만 본다.
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 0x01000193);
    b = Math.imul(b + bytes[i], 0x85ebca6b) ^ (b >>> 13);
  }
  return (a >>> 0).toString(16) + '-' + (b >>> 0).toString(16) + '-' + bytes.length;
}

/** 이 핸들의 파일 내용이 지금 bytes 임을 적어 둔다(열었을 때·저장했을 때). */
export function hwpPadRemember(handle: FileSystemFileHandleLike | null | undefined, bytes: Uint8Array): void {
  if (!handle || typeof handle !== 'object') return;
  hwpPadMarks.set(handle, { size: bytes.length, hash: hwpPadHash(bytes), modified: null });
}

/** 지문을 미리 떠 두고, 열기가 끝난 뒤 핸들에 적는다. */
export function hwpPadPrepare(bytes: Uint8Array): (handle: FileSystemFileHandleLike | null | undefined) => void {
  const mark: HwpPadMark = { size: bytes.length, hash: hwpPadHash(bytes), modified: null };
  return (handle) => { if (handle && typeof handle === 'object') hwpPadMarks.set(handle, mark); };
}

export interface HwpPadOutside { state: 'same' | 'changed' | 'unknown'; stamp: string }

/** 디스크의 파일이 우리가 적어 둔 내용과 같은가. 못 읽거나 적어 둔 게 없으면 unknown. */
export async function hwpPadOutsideChange(handle: FileSystemFileHandleLike | null | undefined): Promise<HwpPadOutside> {
  const mark = handle ? hwpPadMarks.get(handle) : undefined;
  if (!handle || !mark || hwpPadBusy > 0) return { state: 'unknown', stamp: '' };
  try {
    const file = await handle.getFile();
    if (file.size === mark.size && mark.modified !== null && file.lastModified === mark.modified) {
      return { state: 'same', stamp: mark.hash };
    }
    const hash = hwpPadHash(new Uint8Array(await file.arrayBuffer()));
    if (hwpPadBusy > 0 || hwpPadMarks.get(handle) !== mark) return { state: 'unknown', stamp: '' };
    if (hash === mark.hash) { mark.modified = file.lastModified; return { state: 'same', stamp: hash }; }
    return { state: 'changed', stamp: hash };
  } catch {
    return { state: 'unknown', stamp: '' };
  }
}

type HwpPadPick = 'overwrite' | 'saveas' | 'cancel';
async function hwpPadAsk(kind: 'changed' | 'blocked', name: string, detail = ''): Promise<HwpPadPick> {
  const ui = (globalThis as any).SeoilSync;
  if (ui && typeof ui.ask === 'function') {
    try { return await ui.ask(kind, name, detail) as HwpPadPick; } catch { return 'cancel'; }
  }
  if (kind === 'changed') {
    return confirm('「' + name + '」이(가) 연 뒤에 다른 프로그램에서 바뀌었습니다.\\n그 내용을 지우고 지금 문서로 덮어쓸까요?') ? 'overwrite' : 'cancel';
  }
  return confirm('「' + name + '」에 저장하지 못했습니다. 다른 프로그램에서 열려 있을 수 있습니다.\\n다른 이름으로 저장할까요?') ? 'saveas' : 'cancel';
}
function hwpPadCancel(): DOMException { return new DOMException('저장을 취소했습니다.', 'AbortError'); }
`

patch(fsa, [
  // 제자리 저장: 바깥 변경 확인 → 쓰기 실패 안내
  [
    `    await writeBlobToHandle(currentHandle, blob);
    return {
      method: 'current-handle',
      handle: currentHandle,
      fileName: currentHandle.name,
    };
  }
`,
    `    // [hwp-pad] save-watch: 연 뒤에 다른 프로그램이 이 파일을 바꿨으면 덮어쓰기 전에 묻는다
    let hwpPadSaveAs = false;
    if ((await hwpPadOutsideChange(currentHandle)).state === 'changed') {
      const pick = await hwpPadAsk('changed', currentHandle.name);
      if (pick === 'cancel') throw hwpPadCancel();
      hwpPadSaveAs = pick === 'saveas';
    }
    if (!hwpPadSaveAs) {
      hwpPadBusy++;
      try {
        await writeBlobToHandle(currentHandle, blob);
        hwpPadRemember(currentHandle, new Uint8Array(await blob.arrayBuffer()));
      } catch (error) {
        if (isAbortError(error)) throw error;
        // 쓰지 못했다(다른 프로그램이 잡고 있음 등) — 다운로드로 빠지지 않고 알린다
        const pick = await hwpPadAsk('blocked', currentHandle.name, error instanceof Error ? error.message : String(error));
        if (pick !== 'saveas') throw hwpPadCancel();
        hwpPadSaveAs = true;
      } finally {
        hwpPadBusy--;
      }
    }
    if (!hwpPadSaveAs) {
      return {
        method: 'current-handle',
        handle: currentHandle,
        fileName: currentHandle.name,
      };
    }
  }
`,
    'current-handle',
  ],
  // 저장 대화상자로 쓴 뒤: 지문 적기 + .hwp → .hwpx 로 갈렸음을 알림
  [
    `      throw error;
    }
    return {
      method: 'save-picker',`,
    `      throw error;
    }
    // [hwp-pad] save-watch
    hwpPadRemember(handle, new Uint8Array(await blob.arrayBuffer()));
    if (currentHandle && /\\.hwp$/i.test(currentHandle.name) && /\\.hwpx$/i.test(handle.name)) {
      try { (globalThis as any).SeoilSync?.note?.('forked', handle.name, currentHandle.name); } catch { /* 안내는 없어도 된다 */ }
    }
    return {
      method: 'save-picker',`,
    'save-picker',
  ],
  [
    `export async function pickOpenFileHandle(`,
    WATCH + `\nexport async function pickOpenFileHandle(`,
    'helpers',
  ],
])

// --- main.ts: 열 때 지문 적기 + window.rhwpStudio.file ---
const main = join(dir, '..', 'main.ts')
patch(main, [
  [
    `  type FileSystemFileHandleLike,
} from '@/command/file-system-access';`,
    `  type FileSystemFileHandleLike,
  hwpPadRemember,
  hwpPadPrepare,
  hwpPadOutsideChange,
} from '@/command/file-system-access';`,
    'import',
  ],
  [
    `    wasm.currentFileHandle = fileHandle;

`,
    `    wasm.currentFileHandle = fileHandle;
    // [hwp-pad] save-watch: 지금 읽은 내용이 이 파일의 마지막 모습임을 적어 둔다
    hwpPadMarkOpened?.(fileHandle);

`,
    'loadBytes',
  ],
  [
    `  const pdf = Boolean(options.pdfSource) || isPdfInput(data, fileName);
`,
    `  const pdf = Boolean(options.pdfSource) || isPdfInput(data, fileName);
  // [hwp-pad] save-watch: 파싱이 버퍼를 넘겨 버리기 전에 지문을 떠 둔다
  const hwpPadMarkOpened = fileHandle && !pdf ? hwpPadPrepare(data) : null;
`,
    'loadBytes-prepare',
  ],
  [
    '(window as any).rhwpStudio.plugins = plugins;',
    `(window as any).rhwpStudio.plugins = plugins;
// [hwp-pad] save-watch: 열려 있는 파일이 바깥(한컴 등)에서 바뀌었는지 보고, 다시 불러오는 창구(web/seoil-sync.js)
;(window as any).rhwpStudio.file = {
  hasHandle: () => !!wasm.currentFileHandle,
  name: () => (wasm.currentFileHandle ? wasm.currentFileHandle.name : ''),
  /** { state: 'same' | 'changed' | 'unknown', stamp } */
  outside: () => hwpPadOutsideChange(wasm.currentFileHandle),
  /** 디스크의 지금 내용을 기준으로 삼는다(바깥에서 우리 대신 저장해 줬을 때) */
  resync: async () => {
    const h = wasm.currentFileHandle; if (!h) return false;
    try { const f = await h.getFile(); hwpPadRemember(h, new Uint8Array(await f.arrayBuffer())); return true; } catch { return false; }
  },
  /** 디스크의 파일을 다시 읽어 이 창에 연다(여기서 고친 내용은 버린다) */
  reload: async () => {
    const h = wasm.currentFileHandle; if (!h) return false;
    const f = await h.getFile();
    const bytes = new Uint8Array(await f.arrayBuffer());
    eventBus.emit('open-document-bytes', { bytes, fileName: h.name || wasm.fileName, fileHandle: h, skipUnsavedGuard: true });
    return true;
  },
};`,
    'api',
  ],
])
