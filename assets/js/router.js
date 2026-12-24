/* 声伴 VoiceMate · v2 路由与启动（P0）：底部 4 页 对话/我的/别人/设置 */
(function () {
  'use strict';
  if (window.VoiceApp2) return;
  var booted = false;
  var chatBound = false;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

  function showView(viewId, tabName) {
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (v) {
      v.classList.toggle('active', v.id === viewId);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar .tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === tabName);
    });
    // 「已就绪」状态框仅在设置页显示，其他页面隐藏
    var statusBox = document.getElementById('topStatus');
    if (statusBox) statusBox.hidden = (viewId !== 'view-settings');
    // 顶部整块（Logo/标题/状态）仅在设置页显示，其他页面全部隐藏
    var topbar = document.querySelector('.topbar');
    if (topbar) topbar.hidden = (viewId !== 'view-settings');
    try {
      var v = document.getElementById(viewId);
      if (v) v.scrollTop = 0;
    } catch (e) {}
  }

  async function refreshChatTargets() {
    var sel = document.getElementById('chatTargetSelect'); if (!sel) return;
    try {
      var self = await Persona.ensureSelf();
      var others = await Persona.listOthers();
      var prefs = await VoiceDB.getPreferences();
      var active = (window.VoiceSession && VoiceSession.getActiveTargetId && VoiceSession.getActiveTargetId()) || prefs.activePersonaId;
      var valid = active === self.id || others.some(function (p) { return p.id === active && p.consent_confirmed === 1; });
      if (!valid) {
        active = self.id;
        if (window.VoiceSession && VoiceSession.switchTarget) { try { await VoiceSession.switchTarget(active); } catch (e) {} }
        else await VoiceDB.setPreferences({ activePersonaId: active });
      }
      var html = '<option value="' + esc(self.id) + '">我的分身</option>' +
        others.map(function (p) {
          var revoked = p.consent_confirmed !== 1;
          return '<option value="' + esc(p.id) + '"' + (revoked ? ' disabled' : '') + '>' + esc(p.display_name) + (p.kind === 'other_real' ? '（真人）' : '（AI）') + (revoked ? ' · 授权已撤销（不可选）' : '') + '</option>';
        }).join('');
      sel.innerHTML = html;
      sel.value = active;
    } catch (e) {}
  }

  function bindChatTarget() {
    if (chatBound) return;
    var sel = document.getElementById('chatTargetSelect'); if (!sel) return;
    chatBound = true;
    sel.addEventListener('change', async function () {
      try {
        if (window.VoiceSession && VoiceSession.switchTarget) {
          await VoiceSession.switchTarget(sel.value);
          VoiceUI.toast('已切换当前对话对象（记忆/声音按对象联动）', 'ok');
        } else {
          await VoiceDB.setPreferences({ activePersonaId: sel.value });
          VoiceUI.toast('已切换当前对话对象', 'ok');
        }
      } catch (e) {
        VoiceUI.toast('切换失败：' + ((e && e.message) || e), 'error');
        await refreshChatTargets();
      }
    });
  }

  async function applyRoute() {
    var hash = location.hash || '';
    if (!hash || hash === '#' || hash === '#/') {
      try { location.hash = '#/chat'; } catch (e) {}
      return;
    }
    var raw = hash.replace(/^#/, '').split('?')[0];
    var segs = raw.split('/').filter(Boolean);
    var tab = segs[0] || 'chat';
    var rest = segs.slice(1);
    if (tab === 'chat') {
      showView('view-chat', 'chat');
      void refreshChatTargets();
    } else if (tab === 'me') {
      showView('view-me', 'me');
      try { if (window.MePage) await MePage.show(rest[0] || 'timeline'); } catch (e) {}
    } else if (tab === 'others') {
      showView('view-others', 'others');
      try { if (window.OthersPage) await OthersPage.show('/' + rest.join('/')); } catch (e) {}
    } else if (tab === 'settings') {
      showView('view-settings', 'settings');
      try { if (window.SettingsV2) await SettingsV2.refresh(); } catch (e) {}
    } else {
      try { location.hash = '#/chat'; } catch (e) {}
    }
  }

  function go(hash) {
    if (!hash) hash = '#/chat';
    try {
      if (location.hash === hash) { void applyRoute(); }
      else location.hash = hash;
    } catch (e) { void applyRoute(); }
  }

  async function boot() {
    if (booted) return;
    booted = true;
    var dbErr = '';
    try {
      await VoiceDB.init();
    } catch (e) { dbErr = (e && e.message) || String(e); }
    if (!dbErr) {
      try {
        await VoiceMigrate.run();
      } catch (e) {
        VoiceUI.toast('旧数据迁移失败（原数据未改动）：' + ((e && e.message) || e), 'error');
      }
      try { await Persona.ensureSelf(); } catch (e) {}
      try { if (window.VoiceSession && VoiceSession.init) await VoiceSession.init(); } catch (e) {}
    }
    try { SettingsV2.init(); } catch (e) {}
    try { MePage.init(); } catch (e) {}
    try { OthersPage.init(); } catch (e) {}
    bindChatTarget();
    window.addEventListener('hashchange', function () { void applyRoute(); });
    if (dbErr) {
      VoiceUI.toast('本地数据库不可用：' + dbErr, 'error');
    }
    if (!location.hash || location.hash === '#' || location.hash === '#/') {
      try { location.hash = '#/chat'; } catch (e) {}
    } else {
      void applyRoute();
    }
  }

  window.VoiceApp2 = { boot: boot, go: go, applyRoute: applyRoute, refreshChatTargets: refreshChatTargets };
})();
