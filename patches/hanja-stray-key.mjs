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

// 1) 초점·마우스가 막 움직인 때를 적어 두고, 신호와 실행을 기록한다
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
    '  const RETRY_MS = 3000',
    '  const now = () => Date.now()',
    '  let quietUntil = 0',
    '  let buttonsDown = 0',
    '  let focusAt = 0',
    '  let mouseAt = 0',
    '  let typedAt = 0',
    '  let droppedAt = 0',
    '  let lastKey = null',
    '  let ownRun = false',
    '  const age = (t) => (t ? now() - t : null)',
    '  const note = (via, act, e) => {',
    '    try {',
    '      const log = (win.__seoilHanjaLog ||= [])',
    '      const t = e?.target',
    '      log.push({',
    '        at: new Date().toISOString(), via, act,',
    '        key: e?.key, code: e?.code, keyCode: e?.keyCode, trusted: e?.isTrusted, composing: e?.isComposing,',
    "        target: t ? (t.tagName || '') + (t.getAttribute?.('aria-label') ? ':' + t.getAttribute('aria-label') : '') : undefined,",
    '        sinceFocus: age(focusAt), sinceMouse: age(mouseAt), sinceTyped: age(typedAt),',
    '        sinceAi: age(win.__seoilAiTouched || 0), buttonsDown,',
    "        hasFocus: typeof doc.hasFocus === 'function' ? doc.hasFocus() : undefined,",
    "        lastKey: via === 'other' ? lastKey : undefined,",
    "        stack: via === 'other' ? String(new Error().stack || '').split('\\n').slice(2, 7).map((l) => l.trim().slice(0, 90)) : undefined,",
    '      })',
    '      if (log.length > 40) log.splice(0, log.length - 40)',
    '    } catch {}',
    '  }',
    '  // 한자 키가 아닌 길(F9·메뉴·그 밖)로 실행된 것도 적는다',
    '  try {',
    '    const dispatch0 = dispatcher.dispatch.bind(dispatcher)',
    '    dispatcher.dispatch = (id, ...rest) => {',
    "      if (id === commandId && !ownRun) note('other', 'run')",
    '      return dispatch0(id, ...rest)',
    '    }',
    '  } catch {}',
    '  const run = () => {',
    '    if (dispatcher.isEnabled?.(commandId) === false) return',
    '    ownRun = true',
    '    try {',
    '      dispatcher.dispatch(commandId)',
    '    } finally {',
    '      ownRun = false',
    '    }',
    '  }',
    '  const hush = () => {',
    '    quietUntil = now() + QUIET_MS',
    '  }',
    "  win.addEventListener?.('focus', () => { focusAt = now(); hush() }, true)",
    "  win.addEventListener?.('blur', () => { buttonsDown = 0; hush() }, true)",
    "  doc.addEventListener('focusin', (e) => { if (ours(e)) { focusAt = now(); hush() } }, true)",
    "  doc.addEventListener('mousedown', () => { buttonsDown += 1; mouseAt = now(); hush() }, true)",
    "  doc.addEventListener('mouseup', () => { buttonsDown = Math.max(0, buttonsDown - 1) }, true)",
    '  doc.addEventListener(',
    "    'keydown',",
    '    (e) => {',
    '      lastKey = { key: e.key, code: e.code, keyCode: e.keyCode, at: new Date().toISOString() }',
    '      // 사람이 문서에 글자 키를 쳤다 — AI 가 고친 뒤의 막음을 푼다',
    "      if (e.isTrusted && e.key !== 'HanjaMode' && e.key !== 'F9' && ours(e)) typedAt = now()",
    '    },',
    '    true,',
    '  )',
    '  /** 버릴 까닭(없으면 null). orphan: 누름 없이 온 뗌 */',
    '  const stray = (orphan) => {',
    '    if (orphan) {',
    "      if (buttonsDown > 0) return 'button'",
    "      if (now() < quietUntil) return 'quiet'",
    "      if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return 'nofocus'",
    '    }',
    '    const ai = win.__seoilAiTouched || 0',
    '    if (ai && ai > typedAt) {',
    '      // AI 가 고친 뒤 사람이 아직 글자를 치지 않았다. 버린 지 3초 안에 다시 누른 것은 받는다',
    '      if (droppedAt && now() - droppedAt < RETRY_MS) return null',
    '      droppedAt = now()',
    "      return 'ai'",
    '    }',
    '    return null',
    '  }',
    '  const gate = (via, e) => {',
    "    const why = stray(via === 'keyup')",
    "    note(via, why ? 'drop:' + why : 'run', e)",
    '    if (why) return',
    '    droppedAt = 0',
    '    run()',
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
