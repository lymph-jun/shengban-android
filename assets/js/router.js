/* 声伴 VoiceMate · 路由与启动（v2.4：4 个底部 Tab 独立返回栈）
 * 每个 Tab 维护自己的页面栈；切换 Tab 不写入返回栈；返回优先由当前页面内部处理，
 * 再回退当前 Tab 上一页；根页面返回弹出退出确认（Android 由原生桥 finishApp 退出）。
 */
(function () {
  'use strict';
  if (window.VoiceApp2) return;
  var booted = false;
  var chatBound = false;
  var currentTab = 'chat';
  var exitConfirming = false;
  var suppressHash = false;
  var TAB_ROOTS = { chat: '#/chat', me: '#/me/timeline', others: '#/others', settings: '#/settings' };
  var TAB_LABELS = { chat: '对话', me: '我的', others: '别人', settings: '设置' };
  var tabStacks = { chat: ['#/chat'], me: ['#/me/timeline'], others: ['#/others'], settings: ['#/settings'] };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

  function showView(viewId, tabName) {
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (v) {
      v.classList.toggle('active', v.id === viewId);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar .tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === tabName);
    });
    var statusBox = document.getElementById('topStatus');
    if (statusBox) statusBox.hidden = (viewId !== 'view-settings');
    var topbar = document.querySelector('.topbar');
    if (topbar) topbar.hidden = (viewId !== 'view-settings');
    try {
      var v = document.getElementById(viewId);
      if (v) v.scrollTop = 0;
    } catch (e) {}
  }

  function normalizeHash(hash) {
    var raw = String(hash == null ? '' : hash).trim();
    if (!raw || raw === '#') raw = '/chat';
    raw = raw.replace(/^#/, '');
    if (!raw) raw = '/chat';
    if (raw.charAt(0) !== '/') raw = '/' + raw;
    raw = raw.replace(/\/+$/, '');
    if (!raw) raw = '/chat';
    var parts = raw.split('/').filter(Boolean);
    var tab = parts[0] || 'chat';
    if (['chat', 'me', 'others', 'settings'].indexOf(tab) < 0) tab = 'chat';
    if (tab === 'chat') return '#/chat';
    if (tab === 'me') return '#/me/' + (parts[1] === 'voice' ? 'voice' : 'timeline');
    if (tab === 'settings') return '#/settings';
    // others: root / new / <id>/timeline|voice|edit
    if (parts.length <= 1) return '#/others';
    var id = parts[1];
    if (id === 'new') return '#/others/new';
    var sub = parts[2] || 'timeline';
    if (['timeline', 'voice', 'edit'].indexOf(sub) < 0) sub = 'timeline';
    return '#/others/' + encodeURIComponent(id) + '/' + sub;
  }
  function tabOf(hash) {
    return normalizeHash(hash).slice(2).split('/')[0] || 'chat';
  }
  function writeHash(hash) {
    try {
      if (window.history && history.replaceState) { history.replaceState(null, '', hash); return; }
    } catch (e) {}
    suppressHash = true;
    try { if (location.hash !== hash) location.hash = hash; } catch (e) {}
    setTimeout(function () { suppressHash = false; }, 0);
  }
  function pushStack(tab, hash, replace) {
    var st = tabStacks[tab] || [];
    if (!st.length) st.push(TAB_ROOTS[tab] || '#/chat');
    if (replace && st.length) st[st.length - 1] = hash;
    else if (st[st.length - 1] !== hash) st.push(hash);
    if (st.length > 60) st.splice(0, st.length - 60);
    tabStacks[tab] = st;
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
        if (window.VoiceSession && VoiceSession.switchTarget) { try { await VoiceSession.switchTarget(active, { force: true }); } catch (e) {} }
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

  async function renderHash(hash) {
    hash = normalizeHash(hash);
    writeHash(hash);
    var segs = hash.slice(2).split('/');
    var tab = segs[0] || 'chat';
    if (tab === 'chat') {
      showView('view-chat', 'chat');
      void refreshChatTargets();
    } else if (tab === 'me') {
      showView('view-me', 'me');
      try { if (window.MePage) await MePage.show(segs[1] === 'voice' ? 'voice' : 'timeline'); } catch (e) {}
    } else if (tab === 'others') {
      showView('view-others', 'others');
      try { if (window.OthersPage) await OthersPage.show('/' + segs.slice(1).join('/')); } catch (e) {}
    } else if (tab === 'settings') {
      showView('view-settings', 'settings');
      try { if (window.SettingsV2) await SettingsV2.refresh(); } catch (e) {}
    }
  }

  // 普通页面跳转：同 Tab 压栈；跨 Tab 时在目标 Tab 压入该页面（Tab 底部按钮请用 openTab）
  function go(hash, opts) {
    opts = opts || {};
    hash = normalizeHash(hash);
    var target = tabOf(hash);
    if (target === currentTab) {
      pushStack(currentTab, hash, !!opts.replace);
    } else {
      pushStack(target, hash, false);
      currentTab = target;
    }
    void renderHash(hash);
  }

  // 底部 Tab 切换：不压返回栈；切回原 Tab 恢复该 Tab 上次页面栈顶
  function openTab(tab) {
    if (!TAB_ROOTS[tab]) return;
    if (tab === currentTab) {
      try { var cur = document.getElementById('view-' + tab); if (cur) cur.scrollTop = 0; } catch (e) {}
      return;
    }
    currentTab = tab;
    var st = tabStacks[tab];
    if (!st || !st.length) { st = [TAB_ROOTS[tab]]; tabStacks[tab] = st; }
    void renderHash(st[st.length - 1]);
  }

  function pageHandlesBack() {
    try { if (window.LifeModule && typeof LifeModule.handleBack === 'function' && LifeModule.handleBack()) return true; } catch (e) {}
    if (currentTab === 'others') {
      try { if (window.OthersPage && typeof OthersPage.handleBack === 'function' && OthersPage.handleBack()) return true; } catch (e) {}
    }
    if (currentTab === 'settings') {
      try { if (window.SettingsV2 && typeof SettingsV2.handleBack === 'function' && SettingsV2.handleBack()) return true; } catch (e) {}
    }
    return false;
  }

  async function exitAtRoot() {
    if (exitConfirming) return;
    exitConfirming = true;
    try {
      var ok = await VoiceUI.confirm({
        title: '退出声伴？',
        message: '当前已在「' + (TAB_LABELS[currentTab] || '当前') + '」根页面，返回将退出应用；不会回到上一个底部板块。',
        okText: '退出', cancelText: '取消'
      });
      if (ok) {
        if (window.VoiceMateNative && typeof window.VoiceMateNative.finishApp === 'function') window.VoiceMateNative.finishApp();
        else if (window.VoiceMateNative && typeof window.VoiceMateNative.exitApp === 'function') window.VoiceMateNative.exitApp();
        else if (window.VoiceUI) VoiceUI.toast('已在根页面', 'ok');
      }
    } catch (e) {}
    exitConfirming = false;
  }

  // 当前 Tab 返回：先给页面内部（详情/编辑/设置文件夹）处理，再回退本 Tab 页面栈；根页退出确认
  async function handleBack() {
    if (pageHandlesBack()) return true;
    var st = tabStacks[currentTab] || [];
    if (st.length > 1) {
      st.pop();
      await renderHash(st[st.length - 1]);
      return true;
    }
    await exitAtRoot();
    return true;
  }

  async function applyRoute(hashOverride) {
    var h = normalizeHash(hashOverride || location.hash || '#/chat');
    var target = tabOf(h);
    currentTab = target;
    // 外部/首次入口：以当前路由作为该 Tab 栈顶（不把其他 Tab 的旧栈叠进来）
    var st = tabStacks[target] || [];
    if (!st.length) st = [TAB_ROOTS[target]];
    if (st[st.length - 1] !== h) pushStack(target, h, false);
    tabStacks[target] = st;
    await renderHash(h);
  }

  async function openLifeEntry(id) {
    if (!id) return;
    // 从桌面小部件进入：切到「我的 → 时间表」并打开对应记录详情（返回时先回时间表首页）
    currentTab = 'me';
    tabStacks.me = ['#/me/timeline'];
    await renderHash('#/me/timeline');
    if (window.LifeModule && typeof LifeModule.openEntryById === 'function') {
      try { await LifeModule.openEntryById(id); } catch (e) {}
    }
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
    window.addEventListener('hashchange', function () {
      if (suppressHash) return;
      // 仅外部/手工改 hash 时走这里；应用内部导航使用 replaceState，不会触发
      void applyRoute(location.hash);
    });
    window.VoiceBack = function () { void handleBack(); return 'handled'; };
    window.VoiceOpenEntry = function (id) {
      void openLifeEntry(id);
      return 'handled';
    };
    if (dbErr) {
      VoiceUI.toast('本地数据库不可用：' + dbErr, 'error');
    }
    if (!location.hash || location.hash === '#' || location.hash === '#/' || location.hash === '#/chat') {
      currentTab = 'chat';
      tabStacks = { chat: ['#/chat'], me: ['#/me/timeline'], others: ['#/others'], settings: ['#/settings'] };
      await renderHash('#/chat');
    } else {
      await applyRoute(location.hash);
    }
  }

  window.VoiceApp2 = {
    boot: boot, go: go, openTab: openTab, applyRoute: applyRoute,
    handleBack: handleBack, openLifeEntry: openLifeEntry,
    refreshChatTargets: refreshChatTargets,
    getCurrentTab: function () { return currentTab; },
    getTabStack: function (tab) { return (tabStacks[tab] || []).slice(); }
  };
})();
