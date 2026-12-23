// hwp-pad: 누르지 않은 한자 키 때문에 「한자로 바꾸기」 창이 뜨는 것 막기 (2026-12-23, 0.4.48).
//
// 증상: AI(내 AI 연결·AI 패널)가 문서를 고친 뒤 사람이 문서를 클릭하면 「한자로 바꾸기」 창이 뜬다.
// 까닭: Windows는 글자를 조합하지 않을 때 한자 키의 keydown 을 보내지 않고 keyup(HanjaMode)만 보낸다.
//   그래서 이음의 installHanjaKey 는 「누름 없이 온 뗌」 하나만으로 한자로 바꾸기를 실행한다.
//   한국어 자판에서는 오른쪽 Ctrl 이 한자 키라서, 다른 창(Claude 등)에서 눌린 키가 이 창으로 넘어와 떼어지거나
//   창·입력 칸이 바뀌는 순간 운영체제·다른 프로그램이 키 상태를 맞추며 보내는 뗌 신호도 한자 키로 읽힌다.
// 고침: 한자 키 뗌은 「이 창이 초점을 쥔 채 가만히 있을 때」 온 것만 받는다.
//   · 창이 초점을 얻은 직후, 편집 입력 칸으로 초점이 옮겨 온 직후, 마우스를 누른 직후(각 0.4초)와
//     마우스 단추를 누르고 있는 동안 온 뗌은 버린다.
//   · 창에 초점이 없을 때 온 뗌도 버린다.
//   F9 와, keydown 을 보내는 시스템의 한자 키는 그대로다.
//
// 이 패치는 이음 플러그인 파일(openoffice/apps/hwp/studio-plugin/hanja.mjs)을 고친다.
// 사용: node patches/hanja-stray-key.mjs <rhwp-studio/src/engine 디렉터리>  (저장소 루트에서 실행)
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const file = process.env.HANJA_PLUGIN || join(process.cwd(), 'openoffice/apps/hwp/studio-plugin/hanja.mjs')
if (!existsSync(file)) throw new Error(`hanja-stray-key: ${file} 가 없습니다(저장소 루트에서 실행)`)

let src = readFileSync(file, 'utf8')
if (src.includes('[hwp-pad] stray hanja key')) {
  console.log('[hwp-pad] hanja-stray-key: 이미 적용됨 — 건너뜀')
  process.exit(0)
}
function rep(find, replace, label) {
  const n = src.split(find).length - 1
  if (n !== 1) throw new Error(`${file} ${label}: expected exactly 1 match, found ${n}`)
  src = src.replace(find, () => replace)
}

// 1) 초점·마우스가 막 움직인 때를 적어 둔다
rep(
  [
    '  const run = () => {',
    '    if (dispatcher.isEnabled?.(commandId) === false) return',
    '    dispatcher.dispatch(commandId)',
    '  }',
    '',
  ].join('\n'),
  [
    '  const run = () => {',
    '    if (dispatcher.isEnabled?.(commandId) === false) return',
    '    dispatcher.dispatch(commandId)',
    '  }',
    '  // [hwp-pad] stray hanja key: 누름 없이 온 뗌은 창이 초점을 쥔 채 가만히 있을 때만 한자 키로 본다',
    '  const QUIET_MS = 400',
    '  const now = () => (win.performance?.now ? win.performance.now() : Date.now())',
    '  let quietUntil = 0',
    '  let buttonsDown = 0',
    '  const hush = () => {',
    '    quietUntil = now() + QUIET_MS',
    '  }',
    "  win.addEventListener?.('focus', hush, true)",
    "  win.addEventListener?.('blur', () => { buttonsDown = 0; hush() }, true)",
    "  doc.addEventListener('focusin', (e) => { if (ours(e)) hush() }, true)",
    "  doc.addEventListener('mousedown', () => { buttonsDown += 1; hush() }, true)",
    "  doc.addEventListener('mouseup', () => { buttonsDown = Math.max(0, buttonsDown - 1) }, true)",
    '  const stray = () =>',
    "    buttonsDown > 0 || now() < quietUntil || (typeof doc.hasFocus === 'function' && !doc.hasFocus())",
    '',
  ].join('\n'),
  'guard',
)

// 2) 누름 없이 온 뗌에만 건다(keydown 을 보내는 시스템의 한자 키는 keydown 에서 이미 처리된다)
rep(
  '      if (skip || e.isComposing || !ours(e)) return\n      run()',
  '      if (skip || e.isComposing || !ours(e)) return\n      if (stray()) return // [hwp-pad]\n      run()',
  'keyup',
)

writeFileSync(file, src)
console.log('patched', file)
