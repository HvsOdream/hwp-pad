// hwp-pad: 표 경계선 위 마우스 동작을 한글처럼.
// rhwp-studio 는 표 칸 경계에 마우스를 올리기만 해도 파란 굵은 선(3px)을 그 경계에 그린다.
// 표 위를 지나갈 때마다 선이 번쩍여서 "표의 세부가 UI로 잡히는" 느낌이 난다.
// 한글(Office NEO, 2026-11-30 실제 화면 확인)은
//   - 올렸을 때: 아무것도 그리지 않고 커서 모양만 바뀐다
//   - 끌 때: 1px 점선이 쪽 너비(세로 경계는 쪽 높이) 전체를 가로지른다
// 그래서 올렸을 때 선은 없애고, 끌 때 선은 점선으로 바꾼다. 커서 모양(row-resize/col-resize)과
// 잡히는 범위는 그대로 둔다.
// 사용: node patches/table-hover-hancom.mjs <rhwp-studio/src/engine 디렉터리>
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) throw new Error('usage: node patches/table-hover-hancom.mjs <studio src/engine dir>')

const p = join(dir, 'table-resize-renderer.ts')
let src = readFileSync(p, 'utf8')

function replaceOnce(find, replace, label) {
  const n = src.split(find).length - 1
  if (n !== 1) throw new Error(`table-resize-renderer.ts ${label}: expected exactly 1 match, found ${n}`)
  src = src.replace(find, () => replace)
}

// 1) 올렸을 때 선을 그리지 않는다(커서만 바뀜).
replaceOnce(
  "  private static readonly MARKER_THICKNESS = 3;\n",
  [
    "  private static readonly MARKER_THICKNESS = 3;",
    "  // [hwp-pad] 한글처럼: 경계에 올렸을 때는 선을 그리지 않는다(커서만 바뀜)",
    "  private static readonly HOVER_LINE: boolean = false;",
    "  // [hwp-pad] 한글처럼: 끄는 동안은 1px 점선",
    "  private static readonly DRAG_LINE = '1px dotted #333';",
    "",
  ].join('\n'),
  'constants',
)

replaceOnce(
  [
    "    zoom: number,",
    "  ): void {",
    "    this.clear();",
    "    this.ensureAttached();",
    "    if (bboxes.length === 0) return;",
    "",
    "    const { rowLines, colLines } = this.computeBorderLines(bboxes);",
  ].join('\n'),
  [
    "    zoom: number,",
    "  ): void {",
    "    this.clear();",
    "    if (!TableResizeRenderer.HOVER_LINE) return; // [hwp-pad]",
    "    this.ensureAttached();",
    "    if (bboxes.length === 0) return;",
    "",
    "    const { rowLines, colLines } = this.computeBorderLines(bboxes);",
  ].join('\n'),
  'hover',
)

// 2) 끌 때: 파란 3px 띠 → 쪽을 가로지르는 1px 점선.
replaceOnce(
  [
    "      el.style.cssText =",
    "        `position:absolute;left:${left}px;top:${top}px;` +",
    "        `width:${width}px;height:${t}px;` +",
    "        `background:${TableResizeRenderer.MARKER_COLOR};pointer-events:none;`;",
    "    } else {",
  ].join('\n'),
  [
    "      // [hwp-pad] 한글처럼 쪽 너비 전체에 점선",
    "      const pageW = this.virtualScroll.getPageWidth(pageIndex) || width;",
    "      const lineLeft = pageW > width ? pageLeft : left;",
    "      el.style.cssText =",
    "        `position:absolute;left:${lineLeft}px;top:${top + t / 2}px;` +",
    "        `width:${Math.max(pageW, width)}px;height:0;` +",
    "        `border-top:${TableResizeRenderer.DRAG_LINE};pointer-events:none;`;",
    "    } else {",
  ].join('\n'),
  'drag-row',
)

replaceOnce(
  [
    "      el.style.cssText =",
    "        `position:absolute;left:${left}px;top:${top}px;` +",
    "        `width:${t}px;height:${height}px;` +",
    "        `background:${TableResizeRenderer.MARKER_COLOR};pointer-events:none;`;",
    "    }",
    "",
    "    this.layer.appendChild(el);",
  ].join('\n'),
  [
    "      // [hwp-pad] 한글처럼 쪽 높이 전체에 점선",
    "      const pageH = this.virtualScroll.getPageHeight(pageIndex) || height;",
    "      const lineTop = pageH > height ? pageOffset : top;",
    "      el.style.cssText =",
    "        `position:absolute;left:${left + t / 2}px;top:${lineTop}px;` +",
    "        `width:0;height:${Math.max(pageH, height)}px;` +",
    "        `border-left:${TableResizeRenderer.DRAG_LINE};pointer-events:none;`;",
    "    }",
    "",
    "    this.layer.appendChild(el);",
  ].join('\n'),
  'drag-col',
)

writeFileSync(p, src)
console.log('patched engine/table-resize-renderer.ts (table hover like Hancom)')
