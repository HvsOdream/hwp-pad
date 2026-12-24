// 서일 오피스 — 다른 프로그램과 같은 파일을 오가며 쓸 때 (2026-12-21).
// 같은 문서를 한컴 오피스 등과 번갈아 고치면 서로가 저장한 내용을 모르고 덮어쓰게 된다.
// 편집기 쪽 창구(patches/save-watch.mjs 의 window.rhwpStudio.file)와 짝을 이뤄 세 가지를 한다:
//  1) 이 창으로 돌아왔을 때 열려 있는 파일이 바깥에서 바뀌어 있으면 위에 띠로 알리고 「다시 불러오기」를 준다.
//  2) 저장하려는데 파일이 바깥에서 바뀌었거나(changed) 쓸 수 없으면(blocked) 무엇을 할지 묻는다 — ask().
//  3) .hwp 로 연 문서가 .hwpx 로 저장되어 파일이 둘이 됐을 때 알린다 — note('forked').
(function () {
  'use strict';
  if (window.SeoilSync) return;
  var FONT = '"Noto Sans KR",system-ui,sans-serif';
  var CSS = [
    '#seoil-sync-bar{position:fixed;left:50%;transform:translateX(-50%);top:calc(56px + env(safe-area-inset-top));z-index:2147482500;background:#1C1F23;color:#fff;border-radius:12px;padding:10px 10px 10px 16px;display:none;align-items:center;gap:10px;font:13px/1.5 ' + FONT + ';box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:calc(100vw - 32px)}',
    '#seoil-sync-bar.open{display:flex}',
    '#seoil-sync-bar .t{min-width:220px}#seoil-sync-bar .t b{font-weight:600}#seoil-sync-bar .t small{display:block;color:#C9CDD3;font-size:12px}',
    '#seoil-sync-bar button{font:inherit;border:0;border-radius:8px;padding:6px 12px;cursor:pointer;white-space:nowrap}',
    '#seoil-sync-bar .go{background:#2F5BEA;color:#fff}#seoil-sync-bar .alt{background:#3A3F47;color:#fff}#seoil-sync-bar .no{background:transparent;color:#C9CDD3}',
    'body.seoil-home-open #seoil-sync-bar{display:none}',
    '#seoil-sync-ask{position:fixed;inset:0;z-index:2147483000;background:rgba(15,18,22,.45);display:flex;align-items:center;justify-content:center;font:14px/1.6 ' + FONT + '}',
    '#seoil-sync-ask .box{background:#fff;color:#1C1F23;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.3);width:min(460px,calc(100vw - 32px));padding:22px 22px 16px}',
    '#seoil-sync-ask h2{margin:0 0 8px;font-size:16px;font-weight:700}',
    '#seoil-sync-ask p{margin:0 0 6px;color:#3B414A}#seoil-sync-ask .d{color:#5F6670;font-size:12px;word-break:break-all}',
    '#seoil-sync-ask .btns{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;flex-wrap:wrap}',
    '#seoil-sync-ask button{font:inherit;border:1px solid #D5D9DF;border-radius:9px;padding:8px 14px;background:#fff;color:#1C1F23;cursor:pointer}',
    '#seoil-sync-ask button.pri{background:#2F5BEA;border-color:#2F5BEA;color:#fff}#seoil-sync-ask button.warn{color:#B42318}',
    '#seoil-sync-ask button:focus-visible{outline:2px solid #2F5BEA;outline-offset:2px}',
  ].join('\n');

  function el(tag, attrs, kids) {
    var n = document.createElement(tag), k;
    for (k in (attrs || {})) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function css() {
    if (document.getElementById('seoil-sync-css')) return;
    var s = el('style', { id: 'seoil-sync-css' }); s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }
  function api() { var R = window.rhwpStudio; return R && R.file ? R.file : null; }
  function dirty() { var R = window.rhwpStudio; try { return !!(R && R.isDirty && R.isDirty()); } catch (e) { return false; } }
  function menu(cmd) {
    var it = document.querySelector('[data-cmd="' + cmd + '"]');
    if (!it) return false;
    it.classList.remove('disabled'); it.click();
    return true;
  }

  // ---- 묻는 창 -------------------------------------------------------------
  var asking = null;
  /** kind: 'changed'(바깥에서 바뀜) | 'blocked'(쓸 수 없음) → 'overwrite' | 'saveas' | 'cancel' */
  function ask(kind, name, detail) {
    if (asking) return asking;
    css(); hideBar();
    asking = new Promise(function (resolve) {
      var prev = document.activeElement;
      function done(v) {
        window.removeEventListener('keydown', key, true);
        wrap.remove(); asking = null;
        try { if (prev && prev.focus) prev.focus(); } catch (e) {}
        resolve(v);
      }
      function key(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done('cancel'); return; }
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); (wrap.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON' ? document.activeElement : pri).click(); return; }
        if (e.key === 'Tab' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          var bs = Array.prototype.slice.call(wrap.querySelectorAll('button')), i = bs.indexOf(document.activeElement);
          var back = e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey);
          e.preventDefault(); e.stopPropagation(); bs[(i + (back ? -1 : 1) + bs.length) % bs.length].focus(); return;
        }
        e.stopPropagation(); // 열려 있는 동안 키가 문서로 가지 않게
        if (!e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
      }
      var pri = el('button', { type: 'button', class: 'pri', text: '다른 이름으로 저장', onclick: function () { done('saveas'); } });
      var btns = [pri];
      var title, lines;
      if (kind === 'changed') {
        title = '파일이 다른 프로그램에서 바뀌었습니다';
        lines = ['「' + name + '」을(를) 연 뒤에 다른 프로그램에서 이 파일을 저장했습니다.', '그대로 저장하면 그쪽에서 고친 내용이 사라집니다.'];
        btns.push(el('button', { type: 'button', class: 'warn', text: '덮어쓰기', onclick: function () { done('overwrite'); } }));
      } else {
        title = '이 파일에 저장하지 못했습니다';
        lines = ['「' + name + '」이(가) 다른 프로그램에서 열려 있으면 여기서 저장할 수 없습니다.', '그 프로그램에서 파일을 닫고 다시 저장하거나, 다른 이름으로 저장하세요.'];
      }
      btns.push(el('button', { type: 'button', text: '취소', onclick: function () { done('cancel'); } }));
      var why = String(detail || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '');
      var wrap = el('div', { id: 'seoil-sync-ask', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title }, [
        el('div', { class: 'box' }, [
          el('h2', { text: title }),
          el('p', { text: lines[0] }), el('p', { text: lines[1] }),
          why ? el('p', { class: 'd', text: '(' + why + ')' }) : null,
          el('div', { class: 'btns' }, btns),
        ]),
      ]);
      document.body.appendChild(wrap);
      window.addEventListener('keydown', key, true);
      setTimeout(function () { try { pri.focus(); } catch (e) {} }, 30);
    });
    return asking;
  }

  // ---- 위쪽 띠 -------------------------------------------------------------
  var bar = null, barT = null, ignored = '', shown = '';
  function hideBar() { if (bar) bar.classList.remove('open'); clearTimeout(barT); shown = ''; }
  function showBar(text, small, buttons, ms) {
    css();
    if (!bar) { bar = el('div', { id: 'seoil-sync-bar', role: 'status' }); document.body.appendChild(bar); }
    bar.textContent = '';
    bar.appendChild(el('span', { class: 't' }, [el('b', { text: text }), small ? el('small', { text: small }) : null]));
    buttons.forEach(function (b) { bar.appendChild(el('button', { type: 'button', class: b[1], text: b[0], onclick: b[2] })); });
    bar.classList.add('open');
    clearTimeout(barT);
    if (ms) barT = setTimeout(hideBar, ms);
  }
  async function reload() {
    var f = api(); hideBar();
    if (!f) return;
    try { await f.reload(); } catch (e) { showBar('파일을 다시 불러오지 못했습니다', String(e && e.message || e), [['닫기', 'no', hideBar]], 8000); }
  }
  function showChanged(name, stamp) {
    shown = stamp;
    var mine = dirty();
    function keep() { ignored = stamp; hideBar(); }
    if (mine) {
      showBar('「' + name + '」이(가) 다른 프로그램에서 바뀌었습니다',
        '여기서 고친 내용도 있습니다. 둘을 합칠 수는 없습니다.',
        [['내 것을 다른 이름으로 저장', 'go', function () { keep(); menu('file:save-as'); }],
         ['내 것 버리고 다시 불러오기', 'alt', reload],
         ['그대로 두기', 'no', keep]]);
    } else {
      showBar('「' + name + '」이(가) 다른 프로그램에서 바뀌었습니다', '',
        [['다시 불러오기', 'go', reload], ['그대로 두기', 'no', keep]]);
    }
  }

  var checking = false;
  /** 열려 있는 파일이 바깥에서 바뀌었는지 본다(이 창으로 돌아올 때) */
  async function check() {
    var f = api();
    if (!f || checking || asking || !f.hasHandle() || document.hidden) return 'skip';
    checking = true;
    try {
      var r = await f.outside();
      if (r.state === 'changed') {
        if (r.stamp !== ignored && r.stamp !== shown) showChanged(f.name(), r.stamp);
      } else if (r.state === 'same' && shown) hideBar(); // 그쪽에서 되돌렸거나 우리가 방금 저장했다
      return r.state;
    } catch (e) { return 'unknown'; } finally { checking = false; }
  }
  var checkT = null;
  function soon() { clearTimeout(checkT); checkT = setTimeout(check, 400); }
  window.addEventListener('focus', soon);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) soon(); });

  // ---- 한 줄 안내 ----------------------------------------------------------
  function note(kind, name, from) {
    if (kind === 'forked') {
      showBar('「' + name + '」(으)로 저장했습니다',
        '원본 「' + from + '」은 그대로 두었습니다. 다른 프로그램에서도 이제 .hwpx 파일을 열어 이어 쓰세요.',
        [['알겠습니다', 'no', hideBar]], 15000);
    }
  }

  // 바깥(설치판의 내 AI 연결)이 우리 대신 파일을 저장했을 때: 디스크의 지금 내용을 기준으로 삼는다
  (function hook() {
    var R = window.rhwpStudio;
    if (!R || typeof R.notifySaved !== 'function') { setTimeout(hook, 300); return; }
    if (R.notifySaved.__seoilSync) return;
    var orig = R.notifySaved;
    R.notifySaved = function () {
      var p = orig.apply(this, arguments), f = api();
      if (f) { ignored = ''; Promise.resolve(p).then(function () { return f.resync(); }).then(hideBar, function () {}); }
      return p;
    };
    R.notifySaved.__seoilSync = true;
  })();

  window.SeoilSync = { ask: ask, note: note, check: check };
})();
