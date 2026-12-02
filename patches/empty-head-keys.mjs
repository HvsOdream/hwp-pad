// hwp-pad: 글머리표·문단 번호 머리를 한글처럼 키로 지우기 (2026-12-02, 0.4.45).
//   - 머리(○·●·1. 등)가 붙은 빈 문단에서 Enter → 새 줄을 만들지 않고 머리만 없앤다.
//   - 머리가 붙은 문단 맨 앞에서 Backspace → 위 문단과 합치기 전에 머리부터 없앤다(한 번 더 누르면 합침).
// 전에는 Backspace 가 곧바로 문단 병합으로 가서, 빈 줄을 지워 올라가면 위 문단의 머리가 따라붙고
// 그 머리를 키로 지울 방법이 없었다.
// 바꾸는 곳: rhwp-studio src/engine/input-handler-keyboard.ts 본문 키 switch 의 Backspace·Enter 분기.
// 사용: node patches/empty-head-keys.mjs <rhwp-studio/src/engine 디렉터리>
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) throw new Error('usage: node patches/empty-head-keys.mjs <studio src/engine dir>')
const file = join(dir, 'input-handler-keyboard.ts')
let src = readFileSync(file, 'utf8')

function swap(find, replace, name) {
  if (src.split(find).length !== 2) throw new Error(`input-handler-keyboard.ts: ${name} anchor not found exactly once`)
  src = src.replace(find, () => replace)
}

swap(
  "      } else if (e.key === 'Backspace') {\n        this.handleBackspace(pos, inCell);",
  "      } else if (e.key === 'Backspace') {\n        // [hwp-pad] 문단 맨 앞이면 글머리·번호 머리부터 지운다(한글과 같게)\n        if (!hwpPadClearHead.call(this, 'backspace')) this.handleBackspace(pos, inCell);",
  'Backspace',
)

swap(
  "      if (this.cursor.hasSelection()) this.deleteSelection();\n      if (e.shiftKey) {\n        // Shift+Enter",
  "      if (this.cursor.hasSelection()) this.deleteSelection();\n      // [hwp-pad] 머리만 있는 빈 문단의 Enter 는 머리를 지운다(한글과 같게)\n      if (!e.shiftKey && hwpPadClearHead.call(this, 'enter')) break;\n      if (e.shiftKey) {\n        // Shift+Enter",
  'Enter',
)

src += `

/**
 * [hwp-pad] 커서 문단의 글머리표·문단 번호·개요 머리를 지운다. 지웠으면 true.
 * backspace: 문단 맨 앞(charOffset 0)이면. enter: 문단이 비어 있으면.
 * 문단 모양 명령(applyParaFormat)으로 바꾸므로 되돌리기(Ctrl+Z)가 된다.
 */
function hwpPadClearHead(this: any, mode: 'enter' | 'backspace'): boolean {
  try {
    if (this.isFormMode?.()) return false;
    if (this.cursor.hasSelection()) return false;
    if (this.cursor.isInHeaderFooter?.() || this.cursor.isInFootnote?.()) return false;
    const pos = this.cursor.getPosition();
    if (pos.charOffset !== 0) return false;
    const head = this.getParaProperties()?.headType;
    if (!head || head === 'None') return false;
    if (mode === 'enter') {
      let len: number;
      if (this.cursor.isInCell()) {
        const path = pos.cellPath;
        len = path && path.length > 0
          ? this.wasm.getCellParagraphLengthByPath(pos.sectionIndex, pos.parentParaIndex, JSON.stringify(path))
          : this.wasm.getCellParagraphLength(pos.sectionIndex, pos.parentParaIndex, pos.controlIndex, pos.cellIndex, pos.cellParaIndex);
      } else {
        len = this.wasm.getParagraphLength(pos.sectionIndex, pos.paragraphIndex);
      }
      if (len !== 0) return false;
    }
    this.applyParaFormat({ headType: 'None', numberingId: 0 });
    return true;
  } catch {
    return false;
  }
}
`

writeFileSync(file, src)
console.log('[hwp-pad] empty-head-keys: ok')
