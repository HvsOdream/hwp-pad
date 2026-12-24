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
// 2026-12-24 (0.4.51): 0.4.48 뒤에도 같은 증상이 남았다(그의 PC, 내 AI 연결 도구로 문서를 만든 날).
//   · AI 가 문서를 고친 뒤(window.__seoilAiTouched — web/ai-panel.js applyOps 가 적는다) 사람이 문서에 글자 키를
//     치기 전에 온 한자 키 신호는 누름·뗌 모두 버린다. 버린 지 3초 안에 다시 누르면 일부러 누른 것으로 보고 받는다.
//   · 원인을 눈으로 보려고 한자 키 신호와 「한자로 바꾸기」 실행을 모두 window.__seoilHanjaLog(최근 40개)에 적는다.
//     F9·메뉴처럼 한자 키가 아닌 길로 실행된 것도 적힌다. 내 AI 연결 도구 status 가 이 기록을 돌려준다(web/seoil-agent.js).
//
// 2026-12-24 (0.4.52): 0.4.51 뒤 그의 PC 기록이 비어 있는데도 「커서 앞에 한자로 바꿀 한글이 없습니다」가 떴다.
//   0.4.51 의 기록은 dispatcher.dispatch 를 감쌌는데 F9(단축키 표)는 그 길을 지나지 않아 적히지 않았다.
//   → 기록과 「AI 가 고친 뒤」 막음을 모든 길이 지나는 convertToHanja 맨 앞으로 옮겼다.
//     실행마다 어느 길인지(한자 키 누름·뗌 / 그 밖), 직전 키 6개, 직전 마우스 누름(무엇을 눌렀는지), 호출 위치를 적는다.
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

// 0) 모든 길이 지나는 convertToHanja 맨 앞: 기록 + AI 가 고친 뒤 막음
rep(
  'export async function convertToHanja(services, studio = {}, fetchText) {\n',
  [
    '// [hwp-pad] stray hanja key: 한자 키 신호·실행 기록과 막음에 쓰는 상태(창 하나에 하나)',
    'const hwppad = {',
    '  focusAt: 0, mouseAt: 0, typedAt: 0, droppedAt: 0, buttonsDown: 0, quietUntil: 0,',
    '  via: null, keys: [], mouse: null,',
    '}',
    'const HWPPAD_RETRY_MS = 3000',
    'function hwppadNote(via, act, e, more) {',
    '  try {',
    '    const g = globalThis',
    '    const now = Date.now()',
    '    const age = (t) => (t ? now - t : null)',
    '    const log = (g.__seoilHanjaLog ||= [])',
    '    log.push({',
    '      at: new Date(now).toISOString(), via, act,',
    '      key: e?.key, code: e?.code, keyCode: e?.keyCode, trusted: e?.isTrusted, composing: e?.isComposing,',
    '      sinceFocus: age(hwppad.focusAt), sinceMouse: age(hwppad.mouseAt), sinceTyped: age(hwppad.typedAt),',
    '      sinceAi: age(g.__seoilAiTouched || 0), buttonsDown: hwppad.buttonsDown,',
    "      hasFocus: typeof g.document?.hasFocus === 'function' ? g.document.hasFocus() : undefined,",
    '      ...more,',
    '    })',
    '    if (log.length > 40) log.splice(0, log.length - 40)',
    '  } catch {}',
    '}',
    'function hwppadDescribe(t) {',
    '  try {',
    "    if (!t || !t.tagName) return ''",
    "    const a = (n) => (t.getAttribute?.(n) ? ' ' + n + '=' + String(t.getAttribute(n)).slice(0, 40) : '')",
    "    return (t.tagName + (t.id ? '#' + t.id : '') + (typeof t.className === 'string' && t.className ? '.' + t.className.trim().split(/\\s+/).slice(0, 3).join('.') : '') +",
    "      a('data-cmd') + a('data-command') + a('aria-label') + a('title') + ' \"' + String(t.textContent || '').trim().slice(0, 24) + '\"')",
    "  } catch { return '' }",
    '}',
    '/** AI 가 문서를 고친 뒤 사람이 아직 글자를 치지 않았으면 한 번 버린다(3초 안에 다시 하면 받는다) */',
    'function hwppadAfterAi() {',
    '  const ai = globalThis.__seoilAiTouched || 0',
    '  if (!ai || ai <= hwppad.typedAt) return false',
    '  const now = Date.now()',
    '  if (hwppad.droppedAt && now - hwppad.droppedAt < HWPPAD_RETRY_MS) { hwppad.droppedAt = 0; hwppad.typedAt = now; return false }',
    '  hwppad.droppedAt = now',
    '  return true',
    '}',
    '',
    'export async function convertToHanja(services, studio = {}, fetchText) {',
    '  {',
    '    // [hwp-pad] 어느 길로 왔는지 적고, AI 가 고친 직후면 버린다',
    "    const via = hwppad.via || 'other'",
    '    const drop = hwppadAfterAi()',
    '    const now = Date.now()',
    "    hwppadNote('exec:' + via, drop ? 'drop:ai' : 'run', null, {",
    '      keys: hwppad.keys.map((k) => ({ ...k, ago: now - k.t, t: undefined })),',
    '      mouse: hwppad.mouse ? { ...hwppad.mouse, ago: now - hwppad.mouse.t, t: undefined } : null,',
    "      stack: String(new Error().stack || '').split('\\n').slice(1, 9).map((l) => l.trim().slice(0, 110)),",
    '    })',
    "    if (drop) return { ok: false, reason: 'after_ai' }",
    '  }',
    '',
  ].join('\n'),
  'exec',
)

// 1) 초점·마우스·키를 적어 둔다
rep(
  [
    '  const run = () => {',
    '    if (dispatcher.isEnabled?.(commandId) === false) return',
    '    dispatcher.dispatch(commandId)',
    '  }',
    '',
  ].join('\n'),
  [
    '  // [hwp-pad] stray hanja key: 누름 없이 온 뗌은 창이 초점을 쥔 채 가만히 있을 때만 한자 키로 본다',
    '  const QUIET_MS = 400',
    '  const now = () => Date.now()',
    '  const run = (via) => {',
    '    if (dispatcher.isEnabled?.(commandId) === false) return',
    '    hwppad.via = via',
    '    try {',
    '      dispatcher.dispatch(commandId)',
    '    } finally {',
    '      hwppad.via = null',
    '    }',
    '  }',
    '  const hush = () => {',
    '    hwppad.quietUntil = now() + QUIET_MS',
    '  }',
    "  win.addEventListener?.('focus', () => { hwppad.focusAt = now(); hush() }, true)",
    "  win.addEventListener?.('blur', () => { hwppad.buttonsDown = 0; hush() }, true)",
    "  doc.addEventListener('focusin', (e) => { if (ours(e)) { hwppad.focusAt = now(); hush() } }, true)",
    '  doc.addEventListener(',
    "    'mousedown',",
    '    (e) => {',
    '      hwppad.buttonsDown += 1',
    '      hwppad.mouseAt = now()',
    '      hwppad.mouse = { t: now(), button: e.button, trusted: e.isTrusted, target: hwppadDescribe(e.target) }',
    '      hush()',
    '    },',
    '    true,',
    '  )',
    "  doc.addEventListener('mouseup', () => { hwppad.buttonsDown = Math.max(0, hwppad.buttonsDown - 1) }, true)",
    '  const seeKey = (e) => {',
    '    hwppad.keys.push({',
    '      t: now(), type: e.type, key: e.key, code: e.code, keyCode: e.keyCode, trusted: e.isTrusted,',
    "      mods: (e.ctrlKey ? 'C' : '') + (e.altKey ? 'A' : '') + (e.shiftKey ? 'S' : '') + (e.metaKey ? 'M' : ''),",
    '      ours: ours(e),',
    '    })',
    '    if (hwppad.keys.length > 6) hwppad.keys.shift()',
    '    // 사람이 문서에 글자 키를 쳤다 — AI 가 고친 뒤의 막음을 푼다',
    "    if (e.type === 'keydown' && e.isTrusted && e.key !== 'HanjaMode' && e.key !== 'F9' && ours(e)) hwppad.typedAt = now()",
    '  }',
    "  doc.addEventListener('keydown', seeKey, true)",
    "  doc.addEventListener('keyup', seeKey, true)",
    '  const gate = (via, e) => {',
    '    let why = null',
    "    if (via === 'keyup') {",
    "      if (hwppad.buttonsDown > 0) why = 'button'",
    "      else if (now() < hwppad.quietUntil) why = 'quiet'",
    "      else if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) why = 'nofocus'",
    '    }',
    "    hwppadNote(via, why ? 'drop:' + why : 'pass', e)",
    '    if (!why) run(via)',
    '  }',
    '',
  ].join('\n'),
  'guard',
)

// 2) 한자 키 누름·뗌 모두 문을 거친다
rep(
  '      handledCode = e.code\n      e.preventDefault()\n      run()',
  "      handledCode = e.code\n      e.preventDefault()\n      gate('keydown', e) // [hwp-pad]",
  'keydown',
)
rep(
  '      if (skip || e.isComposing || !ours(e)) return\n      run()',
  "      if (skip || e.isComposing || !ours(e)) return\n      gate('keyup', e) // [hwp-pad]",
  'keyup',
)

writeFileSync(file, src)
console.log('patched', file)
