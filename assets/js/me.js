/* 声伴 VoiceMate · 「我的」页：我的时间表 / 我的声音 / 清空我的数据（记忆板块已移除；共同记录在时间表中） */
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
        await LifeModule.mount(document.getElementById('meLifeRoot'), { ownerPersonaId: selfId, scope: 'self', theme: 'scifi' });
      } else if (current === 'voice') {
        if (window.VoiceProfiles) await VoiceProfiles.mount(document.getElementById('meVoiceProfiles'), { personaId: selfId, scope: 'self' });
      }
    } catch (err) {
      var el = document.getElementById(current === 'timeline' ? 'meLifeRoot' : 'meVoiceProfiles');
      if (el) el.innerHTML = '<div class="mm-empty">加载失败：' + String((err && err.message) || err).replace(/[<>&]/g, '') + '</div>';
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
        '<span class="me-ov-chip"><b>' + readyVoices + '</b> 声音档案</span>' +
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
      var clearBtn = e.target.closest ? e.target.closest('#meClearBtn') : null;
      if (clearBtn) {
        var ok = await VoiceUI.confirm({
          title: '清空我的数据？',
          message: '将先自动创建可恢复快照移入回收站，再清空我的时间表、声音档案、人物资料与相关记录，并写入删除审计；设置/API Key/聊天记录与别人数据保留。可在设置→数据与删除→回收站恢复。',
          okText: '清空我的'
        });
        if (!ok) return;
        try {
          clearBtn.disabled = true;
          await VoiceAdmin.clearMy();
          VoiceUI.toast('已移入回收站，可恢复', 'ok');
          setTimeout(function () { location.reload(); }, 500);
        } catch (err) {
          clearBtn.disabled = false;
          VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error');
        }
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
