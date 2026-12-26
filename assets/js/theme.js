/* 主题：dark（默认）/ light / system。系统深浅色由原生桥提供（WebView 的 prefers-color-scheme 跟随应用主题，不可用） */
(function () {
  'use strict';
  var KEY = 'vm_theme';
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function mode() {
    try { var m = localStorage.getItem(KEY); if (m === 'light' || m === 'system') return m; } catch (e) {}
    return 'dark';
  }
  function systemDark() {
    try { if (window.VoiceMateNative && VoiceMateNative.getSystemDark) return !!VoiceMateNative.getSystemDark(); } catch (e) {}
    return mq ? mq.matches : true;
  }
  function apply() {
    var m = mode(), light = m === 'light' || (m === 'system' && !systemDark());
    document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#f4f5f9' : '#0b0d12');
    try { if (window.VoiceMateNative && VoiceMateNative.setThemeBars) VoiceMateNative.setThemeBars(light); } catch (e) {}
    var btns = document.querySelectorAll('[data-theme-mode]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-theme-mode') === m;
      btns[i].classList.toggle('active', on); btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  function set(m) { try { localStorage.setItem(KEY, m); } catch (e) {} apply(); }
  if (mq && mq.addEventListener) mq.addEventListener('change', apply);
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-theme-mode]');
    if (b) set(b.getAttribute('data-theme-mode'));
  });
  document.addEventListener('DOMContentLoaded', apply);
  apply();
  window.VoiceTheme = { apply: apply, set: set, mode: mode };
})();
