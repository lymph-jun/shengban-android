/* 声伴 VoiceMate · v2 轻量 UI 帮助（toast / confirm），独立于原 app.js */
(function () {
  'use strict';
  if (window.VoiceUI) return;
  var toastEl = null, toastTimer = null;

  function toast(msg, kind) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'vm2Toast';
      toastEl.className = 'vm2-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = String(msg == null ? '' : msg);
    toastEl.className = 'vm2-toast show' + (kind === 'error' ? ' error' : kind === 'ok' ? ' ok' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (toastEl) toastEl.className = 'vm2-toast'; }, Math.max(2000, Math.min(6000, 1800 + String(msg).length * 30)));
  }

  function confirmDialog(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var wrap = document.createElement('div');
      wrap.className = 'vm2-overlay';
      wrap.innerHTML = '<div class="vm2-dialog" role="dialog" aria-modal="true">' +
        '<h3></h3><p></p><div class="vm2-dialog-actions">' +
        '<button type="button" class="vm2-btn ghost" data-act="cancel"></button>' +
        '<button type="button" class="vm2-btn danger" data-act="ok"></button></div></div>';
      wrap.querySelector('h3').textContent = opts.title || '请确认';
      wrap.querySelector('p').textContent = opts.message || '';
      var cancelBtn = wrap.querySelector('[data-act="cancel"]');
      var okBtn = wrap.querySelector('[data-act="ok"]');
      cancelBtn.textContent = opts.cancelText || '取消';
      okBtn.textContent = opts.okText || '确定';
      if (opts.danger === false) okBtn.className = 'vm2-btn primary';
      function close(v) {
        document.removeEventListener('keydown', onKey);
        if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
        resolve(v);
      }
      function onKey(e) { if (e.key === 'Escape') close(false); }
      wrap.addEventListener('click', function (e) {
        if (e.target === wrap) close(false);
        var b = e.target.closest ? e.target.closest('[data-act]') : null;
        if (b) close(b.getAttribute('data-act') === 'ok');
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(wrap);
      try { okBtn.focus(); } catch (e) {}
    });
  }

  window.VoiceUI = { toast: toast, confirm: confirmDialog };
})();
