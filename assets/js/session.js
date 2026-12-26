/* 声伴 VoiceMate · P4 对话对象会话：按对象联动记忆/声音、分对象聊天记录 */
(function () {
  'use strict';
  if (window.VoiceSession) return;
  var activeTargetId = null;
  var activeInfo = null;
  var selfId = null;
  var initDone = false;
  var switching = false;
  var writeChain = Promise.resolve();

  function bridge() { try { return window.VoiceMateBridge || null; } catch (e) { return null; } }

  async function buildTargetInfo(personaId) {
    if (!personaId) return null;
    if (!selfId) { var sp = await VoiceDB.getSelfPersona(); selfId = sp ? sp.id : null; }
    if (personaId === selfId) {
      var sVoice = (window.VoiceProfiles && VoiceProfiles.resolveForPersona) ? await VoiceProfiles.resolveForPersona(selfId) : null;
      return { id: selfId, kind: 'self', isSelf: true, displayName: null, desc: null, relation: '', voice: sVoice };
    }
    var p = await VoiceDB.getPersona(personaId);
    if (!p || p.kind === 'self') return null;
    if (p.consent_confirmed !== 1) return null; // 已撤销授权不可作为对话对象
    var prof = await VoiceDB.getPersonaProfile(personaId);
    var parts = [];
    if (prof.style_notes) parts.push('说话风格：' + prof.style_notes);
    if (prof.catchphrases) parts.push('口头禅：' + prof.catchphrases);
    if (prof.values_notes) parts.push('看重的事：' + prof.values_notes);
    var voice = (window.VoiceProfiles && VoiceProfiles.resolveForPersona) ? await VoiceProfiles.resolveForPersona(personaId) : null;
    return { id: personaId, kind: p.kind, isSelf: false, displayName: p.display_name, desc: parts.join('；'), relation: p.relation || '', avatar: p.avatar_url || '', voice: voice };
  }

  async function init() {
    if (initDone) return;
    initDone = true;
    var b = bridge(); if (!b) return;
    var self = await VoiceDB.ensureSelfPersona(); selfId = self.id;
    // 旧版单数组聊天记录 → self 的分对象聊天记录（只迁移一次）
    var migrated = await VoiceDB.getMeta('chat_v2_migrated');
    if (migrated !== '1') {
      var selfMsgs = await VoiceDB.listChatMessages(selfId);
      if (!selfMsgs.length && b.getMessages) {
        var legacy = b.getMessages();
        if (legacy && legacy.length) await VoiceDB.replaceChatMessages(selfId, legacy);
      }
      await VoiceDB.setMeta('chat_v2_migrated', '1');
    }
    var prefs = await VoiceDB.getPreferences();
    var id = prefs.activePersonaId;
    var info = id ? await buildTargetInfo(id) : null;
    if (!info) { id = selfId; info = await buildTargetInfo(selfId); }
    activeTargetId = id; activeInfo = info; window.__vmActiveTargetId = id;
    if (prefs.activePersonaId !== id) await VoiceDB.setPreferences({ activePersonaId: id });
    var msgs = await VoiceDB.listChatMessages(id);
    if (b.setMessages) b.setMessages(msgs);
    if (b.applyTarget) b.applyTarget(info);
  }

  async function switchTarget(id, opts) {
    if (!id) return null;
    if (switching) return null;
    var b = bridge(); if (!b) throw new Error('应用未就绪');
    var info = await buildTargetInfo(id);
    if (!info) throw new Error('该人物不存在或授权已撤销，不能切换对话对象');
    if (activeTargetId === id) {
      activeInfo = info; window.__vmActiveTargetId = id;
      if (b.applyTarget) b.applyTarget(info);
      return info;
    }
    // 等待回复时不允许手动切换；force 仅用于对象被删除/撤销授权后的回退
    if (!(opts && opts.force) && b.isChatBusy && b.isChatBusy()) throw new Error('正在回复中，请等回复完成后再切换');
    switching = true;
    try {
      if (activeTargetId) {
        var cur = b.getMessages ? b.getMessages() : [];
        var oldId = activeTargetId;
        writeChain = writeChain.catch(function () {}).then(function () { return VoiceDB.replaceChatMessages(oldId, cur); });
        await writeChain;
      }
      activeTargetId = id; activeInfo = info; window.__vmActiveTargetId = id;
      await VoiceDB.setPreferences({ activePersonaId: id });
      var msgs = await VoiceDB.listChatMessages(id);
      if (b.setMessages) b.setMessages(msgs);
      if (b.applyTarget) b.applyTarget(info);
      return info;
    } finally { switching = false; }
  }

  async function refreshTarget() {
    if (!activeTargetId) return null;
    var b = bridge(); if (!b) return null;
    var info = await buildTargetInfo(activeTargetId);
    if (!info) {
      // 对象被删除或撤销授权：自动回退到我的分身
      var sid = selfId || ((await VoiceDB.getSelfPersona()) || {}).id;
      if (!sid) return null;
      activeTargetId = sid; window.__vmActiveTargetId = sid;
      info = await buildTargetInfo(sid);
      await VoiceDB.setPreferences({ activePersonaId: sid });
      var msgs = await VoiceDB.listChatMessages(sid);
      if (b.setMessages) b.setMessages(msgs);
    }
    activeInfo = info;
    if (b.applyTarget) b.applyTarget(info);
    return info;
  }

  function onMessagesChanged(role, messages) {
    if (!activeTargetId) return;
    var tid = activeTargetId;
    var snap = (messages || []).map(function (m) { return { id: m.id, role: m.role, content: m.content, ts: m.ts }; });
    writeChain = writeChain.catch(function () {}).then(function () {
      return VoiceDB.replaceChatMessages(tid, snap);
    }).catch(function () {});
    if (role === 'assistant') {
      writeChain.then(function () {
        try {
          if (window.VoiceExtraction && VoiceExtraction.onAssistantReply) VoiceExtraction.onAssistantReply(tid, snap);
        } catch (e) {}
      });
    }
  }

  async function onPersonaChanged(personaId) {
    try {
      if (activeTargetId === personaId) {
        var sid = selfId || ((await VoiceDB.getSelfPersona()) || {}).id;
        if (sid) await switchTarget(sid, { force: true });
      } else if (!activeTargetId) {
        var sp = await VoiceDB.getSelfPersona(); if (sp) { selfId = sp.id; await refreshTarget(); }
      }
    } catch (e) {}
    try { if (window.VoiceApp2 && VoiceApp2.refreshChatTargets) VoiceApp2.refreshChatTargets(); } catch (e2) {}
  }

  window.VoiceSession = {
    init: init, switchTarget: switchTarget, refreshTarget: refreshTarget,
    onMessagesChanged: onMessagesChanged, onPersonaChanged: onPersonaChanged,
    getActiveTargetId: function () { return activeTargetId; },
    getActiveTarget: function () { return activeInfo; },
    getSelfId: function () { return selfId; },
    isSwitching: function () { return switching; }
  };
})();
