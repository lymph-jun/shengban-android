/* 声伴 VoiceMate · 「我的」页（P0）：我的时间表 / 我的记忆 / 我的声音 / 清空我的数据 */
(function () {
  'use strict';
  if (window.MePage) return;
  var bound = false;
  var selfId = null;
  var current = 'timeline';
  function $(sel) { return document.querySelector(sel); }

  function setTabUI(tab) {
    var valid = ['timeline', 'memories', 'voice'];
    tab = valid.indexOf(tab) >= 0 ? tab : 'timeline';
    current = tab;
    Array.prototype.forEach.call(document.querySelectorAll('#meSubnav [data-me-tab]'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-me-tab') === tab);
    });
    var panes = { timeline: 'me-timeline-pane', memories: 'me-memory-pane', voice: 'me-voice-pane' };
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
      } else if (current === 'memories') {
        await MemoryModule.mount(document.getElementById('meMemoryRoot'), { ownerPersonaId: selfId, scope: 'self' });
      } else if (current === 'voice') {
        if (window.VoiceProfiles) await VoiceProfiles.mount(document.getElementById('meVoiceProfiles'), { personaId: selfId, scope: 'self' });
      }
    } catch (err) {
      var el = document.getElementById(current === 'timeline' ? 'meLifeRoot' : current === 'memories' ? 'meMemoryRoot' : 'meVoiceProfiles');
      if (el) el.innerHTML = '<div class="mm-empty">加载失败：' + String((err && err.message) || err).replace(/[<>&]/g, '') + '</div>';
      if (window.VoiceUI) VoiceUI.toast('加载失败：' + ((err && err.message) || err), 'error');
    }
  }

  async function refreshOverview() {
    var el = document.getElementById('meOverview'); if (!el) return;
    try {
      var self = await Persona.ensureSelf(); selfId = self.id;
      var life = await VoiceDB.listOwnedLifeEntries(selfId);
      var mem = await VoiceDB.listOwnedMemoryItems(selfId);
      var voices = await VoiceDB.listVoiceProfiles(selfId);
      var pendingSelf = await VoiceDB.listExtractionPending(selfId);
      var pendingUns = await VoiceDB.listExtractionPending(null);
      var sharedCount = (life || []).filter(function (e) { return e.is_shared; }).length + (mem || []).filter(function (m) { return m.is_shared; }).length;
      var readyVoices = (voices || []).filter(function (v) { return v.status === 'ready'; }).length;
      var pendingCount = (pendingSelf || []).length + (pendingUns || []).length;
      el.innerHTML = '<span class="me-ov-chip"><b>' + (life || []).length + '</b> 时间表</span>' +
        '<span class="me-ov-chip"><b>' + (mem || []).length + '</b> 记忆</span>' +
        '<span class="me-ov-chip"><b>' + readyVoices + '</b> 声音档案</span>' +
        '<span class="me-ov-chip"><b>' + sharedCount + '</b> 共同经历</span>' +
        (pendingCount ? '<span class="me-ov-chip warn"><b>' + pendingCount + '</b> 待确认</span>' : '');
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
          message: '将物理删除我的时间表、记忆、声音档案与人物资料，并写入删除审计；设置/API Key/聊天记录与别人数据保留。无法恢复。',
          okText: '清空我的'
        });
        if (!ok) return;
        try {
          clearBtn.disabled = true;
          await VoiceAdmin.clearMy();
          VoiceUI.toast('已清空我的数据', 'ok');
          setTimeout(function () { location.reload(); }, 500);
        } catch (err) {
          clearBtn.disabled = false;
          VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error');
        }
      }
    });
  }
  function init() { bind(); }
  window.MePage = { init: init, show: show, getSelfId: function () { return selfId; } };
})();
