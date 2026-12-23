// hwp-pad: 표 칸에 도장·서명 얹기 (2026-12-23).
// 표 칸에서 그림을 넣으면 길마다 엉뚱하게 들어갔다 — 「그림」 단추+칸 클릭은 원본 크기로 종이에 고정,
// 파일 끌어놓기는 칸이 아니라 표를 품은 문단(쪽 맨 위)에 글자처럼, Ctrl+V 는 표를 다음 쪽으로 밀어냈다.
// 칸 안 문단에 띄운 그림은 칸이 그림만큼 커지고 칸 밖이 잘리므로(엔진·원본 프로그램 공통), 도장은 표를 품은
// 문단에 「글 앞으로」로 띄우고 위치를 그 문단 기준으로 잡는다(글이 위에 늘면 표와 같이 내려간다).
//   · 칸에 (인)·(서명)·(날인)·(직인) 이 있으면 그 글자 한가운데에, 없으면 누른 자리(붙여넣기는 커서 자리)에
//   · 크기는 도장 14mm(가로로 긴 서명은 높이 12mm·폭 35mm 안), 비율 유지. 줄 높이·칸 수는 그대로
//   · 넣은 뒤 그림이 선택된 상태 → 끌거나 방향키로 옮긴다. 되돌리기 한 번
//   · 사진 칸(큰 빈 칸)에 칸 크기로 맞춰 넣기는 아직 없다 — 칸 안 글자처럼 넣으면 세로 가운데 칸에서 줄이 밀려 잘린다
//   · 우클릭 「도장·서명 넣기」 — 한 번 쓴 그림은 이 기기에 기억해 다음부터 고르지 않고 찍는다
// 사용: node patches/picture-stamp-cell.mjs <rhwp-studio/src/engine 디렉터리>  (picture-paste-cell.mjs 뒤에 돌 것 — 이름순)
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) throw new Error('usage: node patches/picture-stamp-cell.mjs <studio src/engine dir>')

function patch(file, pairs) {
  const p = join(dir, file)
  let src = readFileSync(p, 'utf8')
  for (const [find, replace, label] of pairs) {
    const n = src.split(find).length - 1
    if (n !== 1) throw new Error(`${file} ${label}: expected exactly 1 match, found ${n}`)
    src = src.replace(find, () => replace)
  }
  writeFileSync(p, src)
  console.log('patched', file)
}

// 0) 새 모듈
writeFileSync(join(dir, 'hwppad-stamp.ts'), `// [hwp-pad] 표 칸에 도장·서명 얹기 — patches/picture-stamp-cell.mjs 가 만든 파일
import { showToast } from '@/ui/toast';
import type { DocumentPosition } from '@/core/types';
import type { WasmBridge } from '@/core/wasm-bridge';

export interface HwppadStampImage {
  data: Uint8Array;
  ext: string;
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
}
export interface HwppadStampWhere {
  /** 누른 자리(쪽 좌표 px). 없으면 커서 자리 */
  pagePoint?: { pageIdx: number; pageX: number; pageY: number } | null;
}

const HU_MM = 7200 / 25.4;
const PX_HU = 75;
const STAMP_MM = 14;
const SIGN_H_MM = 12;
const SIGN_W_MM = 35;
const MARK = /[(（〔\\[]\\s*(?:인|印|서명|날인|직인)\\s*[)）〕\\]]/;
const STORE_KEY = 'hwppad.stamp.v1';
const STORE_MAX = 1500000;

export function hwppadIsCellPosition(pos: DocumentPosition | null | undefined): boolean {
  return !!pos && (pos.cellPath?.length ?? 0) > 0 && pos.parentParaIndex !== undefined && pos.isTextBox !== true;
}

function descOf(img: HwppadStampImage): string {
  return \`그림입니다.\\r\\n원본 그림의 이름: \${img.fileName}\\r\\n원본 그림의 크기: 가로 \${img.naturalWidth}pixel, 세로 \${img.naturalHeight}pixel\`;
}

/** 칸 안 문단들을 훑어 (인) 자리를 알아낸다 */
function scanCell(wasm: WasmBridge, sec: number, parentPara: number, cellPath: any[]): {
  mark: { page: number; cx: number; cy: number } | null;
} {
  let mark: { page: number; cx: number; cy: number } | null = null;
  for (let k = 0; k < 40; k++) {
    const path = cellPath.map((e, i) => (i === cellPath.length - 1 ? { ...e, cellParaIndex: k } : e));
    const json = JSON.stringify(path);
    let text = '';
    try {
      const len = wasm.getCellParagraphLengthByPath(sec, parentPara, json);
      text = len > 0 ? wasm.getTextInCellByPath(sec, parentPara, json, 0, len) : '';
    } catch {
      break;
    }
    const m = MARK.exec(text);
    if (!m) continue;
    try {
      const a = wasm.getCursorRectByPath(sec, parentPara, json, m.index);
      const b = wasm.getCursorRectByPath(sec, parentPara, json, m.index + m[0].length);
      const sameLine = a.pageIndex === b.pageIndex && Math.abs(a.y - b.y) < 1 && b.x > a.x;
      mark = { page: a.pageIndex, cx: sameLine ? (a.x + b.x) / 2 : a.x + a.height / 2, cy: a.y + a.height / 2 };
      break;
    } catch { /* 자리를 못 읽으면 누른 자리로 */ }
  }
  return { mark };
}

function findImage(wasm: WasmBridge, sec: number, para: number, ci: number, firstPage: number): { page: number; x: number; y: number } | null {
  const n = wasm.pageCount;
  const order = [firstPage, ...Array.from({ length: n }, (_, i) => i).filter((i) => i !== firstPage)];
  for (const p of order) {
    if (p < 0 || p >= n) continue;
    try {
      const c = wasm.getPageControlLayout(p).controls.find((x: any) =>
        x.type === 'image' && x.secIdx === sec && x.paraIdx === para && x.controlIdx === ci && !x.cellPath && x.cellIdx === undefined);
      if (c) return { page: p, x: c.x, y: c.y };
    } catch { /* 다음 쪽 */ }
  }
  return null;
}

/**
 * 표 칸 자리(pos)에 그림을 도장 크기로 얹는다 — (인) 위, 없으면 누른 자리·커서 자리에 「글 앞으로」.
 * 되돌리기 한 번으로 돌아간다.
 */
export function hwppadStampInCell(h: any, img: HwppadStampImage, pos: DocumentPosition, where: HwppadStampWhere = {}): { ok: boolean; error?: string } {
  const wasm: WasmBridge = h.wasm;
  if (!hwppadIsCellPosition(pos)) return { ok: false, error: '표 칸 안이 아닙니다.' };
  if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) return { ok: false, error: '이미지 크기를 확인할 수 없습니다.' };
  const sec = pos.sectionIndex;
  const parentPara = pos.parentParaIndex!;
  const cellPath = pos.cellPath as any[];
  const cellPathJson = JSON.stringify(cellPath);
  const scan = scanCell(wasm, sec, parentPara, cellPath);

  let cursorRect: any = null;
  try { cursorRect = wasm.getCursorRectByPath(sec, parentPara, cellPathJson, pos.charOffset); } catch { cursorRect = (pos as any).cursorRect ?? null; }
  const natW = img.naturalWidth * PX_HU;
  const natH = img.naturalHeight * PX_HU;

  // ── 도장·서명
  const wide = img.naturalWidth / img.naturalHeight > 1.6;
  const maxW = (wide ? SIGN_W_MM : STAMP_MM) * HU_MM;
  const maxH = (wide ? SIGN_H_MM : STAMP_MM) * HU_MM;
  const k = Math.min(1, maxW / natW, maxH / natH);
  const w = Math.max(1, Math.round(natW * k));
  const hh = Math.max(1, Math.round(natH * k));

  let target: { page: number; cx: number; cy: number } | null = scan.mark;
  if (!target && where.pagePoint) target = { page: where.pagePoint.pageIdx, cx: where.pagePoint.pageX, cy: where.pagePoint.pageY };
  if (!target && cursorRect) target = { page: cursorRect.pageIndex, cx: cursorRect.x + w / PX_HU / 2 + 2, cy: cursorRect.y + cursorRect.height / 2 };
  if (!target) return { ok: false, error: '그림을 얹을 자리를 찾지 못했습니다.' };
  const tx = target.cx - w / PX_HU / 2;
  const ty = target.cy - hh / PX_HU / 2;

  let err: string | null = null;
  let placed: { para: number; ci: number } | null = null;
  h.executeOperation({ kind: 'snapshot', operationType: 'hwppadStamp', operation: (w2: WasmBridge) => {
    const r: any = w2.insertPicture(sec, parentPara, pos.charOffset, cellPathJson, img.data, w, hh,
      img.naturalWidth, img.naturalHeight, img.ext, descOf(img), Math.round(tx * PX_HU), Math.round(ty * PX_HU));
    if (!r.ok) { err = r.error || '그림을 넣지 못했습니다.'; return pos; }
    const para = r.paraIdx ?? parentPara;
    const ci = r.controlIdx;
    // 표를 품은 문단 기준으로 — 위에 글이 늘면 표와 같이 내려간다
    w2.setPictureProperties(sec, para, ci, {
      treatAsChar: false, textWrap: 'InFrontOfText',
      vertRelTo: 'Para', vertAlign: 'Top', horzRelTo: 'Column', horzAlign: 'Left',
      vertOffset: 0, horzOffset: 0, restrictInPage: false, allowOverlap: true,
    });
    let dx = 0, dy = 0;
    for (let i = 0; i < 2; i++) {
      const at = findImage(w2, sec, para, ci, target!.page);
      if (!at || at.page !== target!.page) break;
      const ex = tx - at.x, ey = ty - at.y;
      if (Math.abs(ex) < 0.2 && Math.abs(ey) < 0.2) break;
      dx += Math.round(ex * PX_HU); dy += Math.round(ey * PX_HU);
      w2.setPictureProperties(sec, para, ci, { horzOffset: dx, vertOffset: dy });
    }
    placed = { para, ci };
    return pos;
  }});
  if (err) return { ok: false, error: err };
  if (placed) {
    try {
      h.cursor.enterPictureObjectSelectionDirect(sec, (placed as any).para, (placed as any).ci, 'image');
      h.updateCaret();
      h.renderPictureObjectSelection?.();
      // Esc 로 선택을 풀면 표를 품은 문단(쪽 맨 위)이 아니라 넣던 칸으로 돌아가게(cursor.ts 가 읽는다)
      h.cursor.hwppadStampReturn = { sec, ppi: (placed as any).para, ci: (placed as any).ci, pos: { ...pos } };
    } catch { /* 선택은 못 해도 그림은 들어갔다 */ }
  }
  if (scan.mark) hwppadRememberStamp(img);
  showToast({
    message: (scan.mark ? '(인) 위에 얹었습니다' : '도장 크기로 얹었습니다') + ' · 끌거나 방향키로 옮기기 · Ctrl+Z 로 되돌리기',
    durationMs: 3500,
  });
  return { ok: true };
}

// ── 이 기기에 기억하는 도장·서명 ─────────────────────────────
export function hwppadRememberStamp(img: HwppadStampImage): void {
  try {
    let bin = '';
    for (let i = 0; i < img.data.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, Array.from(img.data.subarray(i, i + 0x8000)));
    }
    const b64 = btoa(bin);
    if (b64.length > STORE_MAX) return;
    localStorage.setItem(STORE_KEY, JSON.stringify({
      name: img.fileName, ext: img.ext, w: img.naturalWidth, h: img.naturalHeight, b64,
    }));
  } catch { /* 저장소가 막혀 있으면 기억하지 않는다 */ }
}

export function hwppadSavedStamp(): HwppadStampImage | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    const bin = atob(o.b64);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    if (!(o.w > 0 && o.h > 0) || !data.length) return null;
    return { data, ext: o.ext || 'png', fileName: o.name || '', naturalWidth: o.w, naturalHeight: o.h };
  } catch {
    return null;
  }
}

export function hwppadForgetStamp(): void {
  try { localStorage.removeItem(STORE_KEY); } catch { /* 없음 */ }
}

function pickImage(): Promise<HwppadStampImage | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/bmp,image/webp';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      const url = URL.createObjectURL(file);
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        const im = new Image();
        im.src = url;
        await im.decode();
        resolve({
          data, ext: file.name.split('.').pop()?.toLowerCase() || 'png', fileName: file.name,
          naturalWidth: im.naturalWidth, naturalHeight: im.naturalHeight,
        });
      } catch {
        showToast({ message: '이 그림 파일을 읽지 못했습니다.', durationMs: 5000 });
        resolve(null);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    input.click();
  });
}

/** 우클릭 「도장·서명 넣기」: 기억한 그림이 있으면 바로, 없으면(또는 pick) 고르게 한 뒤 커서 칸에 찍는다 */
export async function hwppadStampCommand(h: any, pick: boolean): Promise<void> {
  const pos: DocumentPosition = { ...h.cursor.getPosition() };
  if (!hwppadIsCellPosition(pos)) {
    showToast({ message: '도장·서명은 표 칸 안에서 넣습니다. (인) 이 있는 칸을 누르고 다시 해 주세요.', durationMs: 5000 });
    return;
  }
  let img = pick ? null : hwppadSavedStamp();
  if (!img) {
    img = await pickImage();
    if (!img) return;
    hwppadRememberStamp(img);
  }
  const r = hwppadStampInCell(h, img, pos);
  if (!r.ok) showToast({ message: '도장·서명을 넣지 못했습니다.\\n' + (r.error ?? ''), durationMs: 6000 });
}
`)
console.log('wrote hwppad-stamp.ts')

// 1) 「그림」 단추 → 칸을 한 번 눌렀을 때(끌어서 크기를 정한 경우는 그대로)
patch('input-handler-table.ts', [
  [
    "import { showToast } from '@/ui/toast';\n",
    "import { showToast } from '@/ui/toast';\nimport { hwppadStampInCell } from './hwppad-stamp';\n",
    'import',
  ],
  [
    '  // 크기 결정\n  const zoom = this.viewportManager.getZoom();\n  let wPx: number, hPx: number;\n',
    [
      '  // [hwp-pad] 표 칸을 한 번 누른 경우: (인) 위·누른 자리에 도장 크기로 얹는다',
      '  if (inCell && !drag.isDragging) {',
      '    const hpPoint = this.pagePointFromClientPoint(drag.startClientX, drag.startClientY);',
      '    const hpRes = hwppadStampInCell(this, imgData, hit, { pagePoint: hpPoint });',
      "    if (!hpRes.ok) showToast({ message: `그림 삽입에 실패했습니다.\\n${hpRes.error ?? ''}`, durationMs: 6000 });",
      '    this.imagePlacementMode = false;',
      '    this.imagePlacementData = null;',
      '    this.imagePlacementDrag = null;',
      "    this.container.style.cursor = '';",
      '    return;',
      '  }',
      '',
      '  // 크기 결정',
      '  const zoom = this.viewportManager.getZoom();',
      '  let wPx: number, hPx: number;',
      '',
    ].join('\n'),
    'placement',
  ],
])

// 2) 파일 끌어놓기 → 칸 위에 놓았을 때 / 3) 우클릭 항목
patch('input-handler.ts', [
  [
    "import { showToast } from '@/ui/toast';\n",
    "import { showToast } from '@/ui/toast';\nimport { hwppadStampInCell, hwppadSavedStamp } from './hwppad-stamp';\n",
    'import',
  ],
  [
    "    const cellPathJson = cellPath.length > 0 ? JSON.stringify(cellPath) : '';\n    const pageInfo = this.getPageInfoForDrop(pagePoint.pageIdx);\n",
    [
      "    const cellPathJson = cellPath.length > 0 ? JSON.stringify(cellPath) : '';",
      '    // [hwp-pad] 표 칸에 놓은 그림: 표를 품은 문단(쪽 맨 위)에 글자처럼 붙던 것 → (인) 위·놓은 자리에 얹는다',
      '    if (inCell) {',
      '      return hwppadStampInCell(this, { data, ext, fileName, naturalWidth, naturalHeight }, hit, { pagePoint });',
      '    }',
      '    const pageInfo = this.getPageInfoForDrop(pagePoint.pageIdx);',
      '',
    ].join('\n'),
    'drop',
  ],
  [
    "      { type: 'command', commandId: 'table:cell-props', label: '셀 속성...' },\n",
    [
      "      // [hwp-pad] 도장·서명",
      "      { type: 'command', commandId: 'insert:hwppad-stamp', label: hwppadSavedStamp() ? '도장·서명 넣기 (기억한 그림)' : '도장·서명 넣기…' },",
      "      ...(hwppadSavedStamp() ? [",
      "        { type: 'command', commandId: 'insert:hwppad-stamp-pick', label: '다른 도장·서명 고르기…' } as ContextMenuItem,",
      "        { type: 'command', commandId: 'insert:hwppad-stamp-forget', label: '기억한 도장·서명 지우기' } as ContextMenuItem,",
      "      ] : []),",
      "      { type: 'separator' },",
      "      { type: 'command', commandId: 'table:cell-props', label: '셀 속성...' },",
      '',
    ].join('\n'),
    'context menu',
  ],
  [
    '  private pagePointFromClientPoint(clientX: number, clientY: number): PagePoint | null {',
    '  pagePointFromClientPoint(clientX: number, clientY: number): PagePoint | null {',
    'pagePoint public',
  ],
])

// 4) Ctrl+V 그림(캡처·복사한 그림 파일) → 커서가 칸 안일 때
patch('input-handler-keyboard.ts', [
  [
    "import type { WasmBridge } from '@/core/wasm-bridge';\n",
    "import type { WasmBridge } from '@/core/wasm-bridge';\nimport { hwppadStampInCell, hwppadIsCellPosition } from './hwppad-stamp';\n",
    'import',
  ],
  [
    '    const natW = img.naturalWidth;\n    const natH = img.naturalHeight;\n',
    [
      '    const natW = img.naturalWidth;',
      '    const natH = img.naturalHeight;',
      '',
      '    // [hwp-pad] 커서가 표 칸 안: 표를 다음 쪽으로 밀어내던 것 → (인) 위·커서 자리에 얹는다',
      '    if (!hasSelection && hwppadIsCellPosition(pos)) {',
      "      const hpRes = hwppadStampInCell(this, { data, ext, fileName: file.name || '', naturalWidth: natW, naturalHeight: natH }, { ...pos });",
      '      if (hpRes.ok) return;',
      "      console.warn('[hwp-pad] 칸 안 그림 얹기 실패 — 원래 붙여넣기로:', hpRes.error);",
      '    }',
      '',
    ].join('\n'),
    'paste',
  ],
])

// 4-2) Esc: 방금 얹은 도장의 선택을 풀면 넣던 칸으로 돌아간다(원래는 그림이 붙은 문단 = 쪽 맨 위로 화면이 튄다)
patch('cursor.ts', [[
  '    const ref = this.selectedPictureRef;\n    if (!ref) return;\n    // 머리말·각주 모드는 이미',
  [
    '    const ref = this.selectedPictureRef;',
    '    if (!ref) return;',
    '    // [hwp-pad] 방금 얹은 도장: 넣던 칸으로',
    '    const hpRet = (this as any).hwppadStampReturn;',
    '    if (hpRet && ref.sec === hpRet.sec && ref.ppi === hpRet.ppi && ref.ci === hpRet.ci && !ref.cellPath?.length) {',
    '      this.position = { ...hpRet.pos };',
    '      this.clearSelection();',
    '      this.exitPictureObjectSelection();',
    '      this.updateRect();',
    '      return;',
    '    }',
    '    // 머리말·각주 모드는 이미',
  ].join('\n'),
  'esc return',
]])

// 5) 명령
patch(join('..', 'command', 'commands', 'insert.ts'), [[
  "  {\n    id: 'insert:textbox',\n",
  [
    '  {',
    '    // [hwp-pad] 표 칸 우클릭 「도장·서명 넣기」 — 기억한 그림이 있으면 바로 찍는다',
    "    id: 'insert:hwppad-stamp',",
    "    label: '도장·서명 넣기',",
    '    canExecute: (ctx) => ctx.hasDocument && !ctx.isFormMode,',
    '    execute(services) {',
    "      void import('@/engine/hwppad-stamp').then((m) => m.hwppadStampCommand(services.getInputHandler(), false));",
    '    },',
    '  },',
    '  {',
    "    id: 'insert:hwppad-stamp-pick',",
    "    label: '다른 도장·서명 고르기…',",
    '    canExecute: (ctx) => ctx.hasDocument && !ctx.isFormMode,',
    '    execute(services) {',
    "      void import('@/engine/hwppad-stamp').then((m) => m.hwppadStampCommand(services.getInputHandler(), true));",
    '    },',
    '  },',
    '  {',
    "    id: 'insert:hwppad-stamp-forget',",
    "    label: '기억한 도장·서명 지우기',",
    '    canExecute: (ctx) => ctx.hasDocument,',
    '    execute() {',
    "      void import('@/engine/hwppad-stamp').then((m) => m.hwppadForgetStamp());",
    '    },',
    '  },',
    '  {',
    "    id: 'insert:textbox',",
    '',
  ].join('\n'),
  'commands',
]])

console.log('[hwp-pad] picture-stamp-cell: ok')
