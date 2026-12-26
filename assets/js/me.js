/* 声伴 VoiceMate · 「我的」页：我的时间表 / 我的声音（记忆/声音档案归档已移除；清空数据统一在设置） */
(function () {
  'use strict';
  if (window.MePage) return;
  var bound = false;
  var selfId = null;
  var current = 'timeline';
  function $(sel) { return document.querySelector(sel); }

  function setTabUI(tab) {
    var valid = ['timeline', 'voice'];
    tab = valid.indexOf(tab) >= 0 ? tab : 'timeline';
    current = tab;
    Array.prototype.forEach.call(document.querySelectorAll('#meSubnav [data-me-tab]'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-me-tab') === tab);
    });
    var panes = { timeline: 'me-timeline-pane', voice: 'me-voice-pane' };
    Object.keys(panes).forEach(function (k) {
      var el = document.getElementById(panes[k]);
      if (el) el.hidden = (k !== tab);
    });
  }

  async function show(tab) {
    setTabUI(tab || 'timeline');
    void refreshOverview();
    try {
      var view = document.getElementById('view-me');
      if (view) view.scrollTop = 0;
    } catch (e) {}
    try {
      var self = await Persona.ensureSelf();
      selfId = self.id;
      void refreshOverview();
      if (current === 'timeline') {
        // 切回原 Tab 时保留时间表内部状态（列表/详情/编辑/年历选中）；仅在未挂载时初始化
        if (!(window.LifeModule && typeof LifeModule.isMounted === 'function' && LifeModule.isMounted(selfId, 'self'))) {
          await LifeModule.mount(document.getElementById('meLifeRoot'), { ownerPersonaId: selfId, scope: 'self', theme: 'scifi' });
        }
      } else if (current === 'voice') {
        // 我的声音以页面中的「当前音色 / 我的声音 / 预设音色」为准：
        // 仅把旧克隆同步到声音档案，供别人导入与声音统计；不再展示「我的声音档案」模块。
        if (window.VoiceProfiles && typeof VoiceProfiles.syncSelfFromLegacy === 'function') {
          try { await VoiceProfiles.syncSelfFromLegacy(); } catch (e) {}
        }
        if (window.VoiceProfiles && typeof VoiceProfiles.syncSelfLegacyFromProfiles === 'function') {
          try { await VoiceProfiles.syncSelfLegacyFromProfiles(); } catch (e) {}
        }
        try {
          var prefs = await VoiceDB.getPreferences();
          var bindings = Object.assign({}, prefs.personaVoiceBindings || {});
          var needClear = false;
          if (bindings[selfId]) { delete bindings[selfId]; needClear = true; }
          if (prefs.selfVoiceProfileId) needClear = true;
          if (needClear) await VoiceDB.setPreferences({ personaVoiceBindings: bindings, selfVoiceProfileId: null });
        } catch (e) {}
        void refreshOverview();
      }
    } catch (err) {
      if (window.VoiceUI) VoiceUI.toast('加载失败：' + ((err && err.message) || err), 'error');
    }
  }

  async function refreshOverview() {
    var el = document.getElementById('meOverview'); if (!el) return;
    try {
      var self = await Persona.ensureSelf(); selfId = self.id;
      var life = await VoiceDB.listOwnedLifeEntries(selfId);
      var voices = await VoiceDB.listVoiceProfiles(selfId);
      var sharedCount = (life || []).filter(function (e) { return e.is_shared; }).length;
      var readyVoices = (voices || []).filter(function (v) { return v.status === 'ready'; }).length;
      el.innerHTML = '<span class="me-ov-chip"><b>' + (life || []).length + '</b> 时间表</span>' +
        '<span class="me-ov-chip"><b>' + readyVoices + '</b> 声音</span>' +
        '<span class="me-ov-chip"><b>' + sharedCount + '</b> 共同记录</span>';
    } catch (e) {}
  }

  function bind() {
    if (bound) return;
    var app = document.getElementById('meApp'); if (!app) return;
    bound = true;
    app.addEventListener('click', async function (e) {
      var tabBtn = e.target.closest ? e.target.closest('[data-me-tab]') : null;
      if (tabBtn) {
        var tab = tabBtn.getAttribute('data-me-tab');
        if (window.VoiceApp2 && VoiceApp2.go) VoiceApp2.go('#/me/' + tab);
        else show(tab);
        return;
      }
    });
  }
  function init() {
    bind();
    if (window.__meOverviewBound) return;
    window.__meOverviewBound = true;
    function onData() {
      var v = document.getElementById('view-me');
      if (v && v.classList.contains('active')) void refreshOverview();
    }
    document.addEventListener('vm2-data-changed', onData);
  }
  window.MePage = { init: init, show: show, getSelfId: function () { return selfId; } };
})();
