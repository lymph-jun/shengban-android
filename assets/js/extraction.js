/* 声伴 VoiceMate · P3 自动抽取待确认队列与归属分辨
 * - 只把高置信（>=0.75）且能追溯到用户原话的候选写入 extraction_pending；
 * - 低置信度、无原文依据、解析失败、超时：全部丢弃；不编造、不直接写入记忆；
 * - 归属分辨：当前对象 / 我 / 明确授权的其他人物（精确或唯一匹配）；无法确定 → owner=NULL 未归属，不猜；
 * - 用户确认后才写入 memory_item（source=extracted）；未归属候选不参与注入。
 */
(function () {
  'use strict';
  if (window.VoiceExtraction) return;
  var API = window.VoiceAPI;
  var MIN_CONFIDENCE = 0.75;
  var COOLDOWN_MS = 60000;
  var lastAuto = {}, lastSeenUserId = {}, timers = {}, running = {};

  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function normMatch(s) { return norm(s).replace(/\s+/g, ''); }
  function normKey(s) { return norm(s).replace(/[\s，。、,.!！?？;；:："'“”‘’（）()\[\]【】]/g, ''); }
  function parseCandidates(text) {
    var clean = String(text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    var a = clean.indexOf('['), b = clean.lastIndexOf(']');
    if (a < 0 || b < a) return [];
    try { var arr = JSON.parse(clean.slice(a, b + 1)); return Array.isArray(arr) ? arr : []; }
    catch (e) { return []; }
  }
  function resolveOwner(hint, targetId, target, personas, selfId) {
    hint = norm(hint).replace(/[「」『』"“”'‘’]/g, '');
    if (!hint) return { owner: null, drop: false };
    var self = personas.filter(function (p) { return p.kind === 'self'; })[0] || null;
    var selfNames = ['我', '用户', '自己', '本人'];
    if (self && self.display_name) selfNames.push(self.display_name);
    if (selfNames.indexOf(hint) >= 0) return { owner: selfId, drop: false };
    if (target && target.kind !== 'self' && target.display_name) {
      var tn = String(target.display_name);
      if (hint === tn || (tn.length >= 2 && hint.indexOf(tn) >= 0)) return { owner: targetId, drop: false };
    }
    var exact = personas.filter(function (p) { return p.kind !== 'self' && p.display_name && hint === String(p.display_name); })[0];
    if (exact) {
      if (exact.consent_confirmed !== 1) return { owner: null, drop: true };
      return { owner: exact.id, drop: false };
    }
    var loose = personas.filter(function (p) { return p.kind !== 'self' && p.display_name && String(p.display_name).length >= 2 && hint.indexOf(p.display_name) >= 0; });
    if (loose.length === 1) {
      if (loose[0].consent_confirmed !== 1) return { owner: null, drop: true };
      return { owner: loose[0].id, drop: false };
    }
    // 无法确定归属：保留为未归属候选，交给用户手动指定；绝不猜测
    return { owner: null, drop: false };
  }

  async function runExtraction(targetId, messagesInput, opts) {
    opts = opts || {};
    if (!targetId) return { inserted: 0, skipped: 'no_target' };
    if (running[targetId]) return { inserted: 0, busy: true };
    running[targetId] = true;
    var started = Date.now();
    try {
      var prefs = await VoiceDB.getPreferences();
      if (!opts.force && prefs && prefs.extractionEnabled === false) return { inserted: 0, skipped: 'disabled' };
      var messages = messagesInput && messagesInput.length ? messagesInput : await VoiceDB.listChatMessages(targetId);
      var userMsgs = (messages || []).filter(function (m) { return m && m.role === 'user' && typeof m.content === 'string' && m.content.trim(); });
      if (!userMsgs.length) return { inserted: 0, skipped: 'no_messages' };
      var recent = userMsgs.slice(-12);
      var target = await VoiceDB.getPersona(targetId);
      var self = await VoiceDB.getSelfPersona();
      if (!self) return { inserted: 0, skipped: 'no_self' };
      if (!target) { target = self; targetId = self.id; }
      if (target.kind !== 'self' && target.consent_confirmed !== 1) return { inserted: 0, skipped: 'revoked' };
      var bridge = window.VoiceMateBridge;
      if (!bridge || typeof bridge.getLlmConfig !== 'function') return { inserted: 0, skipped: 'no_llm' };
      var llm = bridge.getLlmConfig();
      if (!llm || !llm.baseUrl || !llm.apiKey || !llm.model) return { inserted: 0, skipped: 'no_llm' };
      var personas = await VoiceDB.listPersonas();
      var targetLabel = target.kind === 'self'
        ? ('我的分身（用户本人；名字：' + (target.display_name || '我') + '）')
        : ((target.display_name || '他人') + '（' + (target.kind === 'other_real' ? '真人' : 'AI 角色') + '）');
      var sys = '你是一个严格的信息抽取器。只从用户明确说过的原话中抽取值得长期记住的事实（偏好、关系、重要经历、计划、约定等）。\n' +
        '当前对话对象：' + targetLabel + '。\n' +
        '只输出 JSON 数组，不要任何解释或代码块。每个元素格式：{"content":"简洁陈述的事实","person_hint":"这条事实是关于谁：当前对话对象名字 / 我 / 其他人物名字 / 不确定留空","occurred_at":"YYYY-MM-DD","importance":1到5的整数,"confidence":0到1的小数,"source_quote":"必须逐字摘自用户消息的原文片段"}。\n' +
        '规则：1) 只抽取用户明确陈述的事实，禁止推测、脑补、常识补全；2) 每条内容必须能由 source_quote 原文直接支持；3) confidence 表示原话对该事实的直接支持程度，低于 ' + MIN_CONFIDENCE + ' 的不要输出；4) 不要重复已有记录；5) 用户没有明确陈述新事实时输出 []。';
      var userContent = '最近的用户消息（每条一行，前缀为序号）：\n' + recent.map(function (m, i) { return (i + 1) + '. ' + norm(m.content); }).join('\n');
      var timeoutPromise = new Promise(function (resolve) { setTimeout(function () { resolve({ __timeout: true }); }, 12000); });
      var replyRaw = await Promise.race([
        API.chat({ baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: userContent }], temperature: 0.1 }),
        timeoutPromise
      ]);
      if (replyRaw && replyRaw.__timeout) return { inserted: 0, skipped: 'timeout' };
      var arr = parseCandidates(replyRaw);
      var joined = normMatch(recent.map(function (m) { return m.content; }).join('\n'));
      var inserted = 0, dropped = 0, pendingIds = [], seenLocal = {};
      for (var i = 0; i < arr.length; i++) {
        var item = arr[i];
        if (!item || typeof item !== 'object') { dropped++; continue; }
        var content = norm(item.content).slice(0, 300);
        var quote = norm(item.source_quote).slice(0, 400);
        var conf = Number(item.confidence);
        if (!isFinite(conf)) conf = 0;
        if (!content || content.length < 2) { dropped++; continue; }
        if (!quote || normMatch(quote).length < 2) { dropped++; continue; }
        if (conf < MIN_CONFIDENCE) { dropped++; continue; }
        if (joined.indexOf(normMatch(quote)) < 0) { dropped++; continue; }
        var key = normKey(content);
        if (!key || seenLocal[key]) { dropped++; continue; }
        seenLocal[key] = 1;
        var occ = /^\d{4}-\d{2}-\d{2}$/.test(String(item.occurred_at || '')) && TimeFmt.parseYMD(item.occurred_at) ? item.occurred_at : TimeFmt.todayStr();
        var imp = parseInt(item.importance, 10); if (!(imp >= 1 && imp <= 5)) imp = 3;
        var own = resolveOwner(item.person_hint, targetId, target, personas, self.id);
        if (own.drop) { dropped++; continue; }
        try {
          var rec = await VoiceDB.addExtractionPending({
            owner_persona_id: own.owner, content: content, occurred_at: occ,
            importance: imp, confidence: Math.round(conf * 100) / 100, quote: quote
          });
          if (rec) {
            inserted++; pendingIds.push(rec.id);
            try { document.dispatchEvent(new CustomEvent('vm2-pending-changed', { detail: { ownerPersonaId: own.owner, targetId: targetId } })); } catch (e) {}
          } else dropped++;
        } catch (e) { dropped++; }
      }
      return { inserted: inserted, dropped: dropped, total: arr.length, pendingIds: pendingIds, skipped: 'done', durationMs: Date.now() - started };
    } catch (err) {
      return { inserted: 0, error: (err && err.message) || String(err), skipped: 'error' };
    } finally {
      delete running[targetId];
      if (opts.auto) lastAuto[targetId] = Date.now();
    }
  }

  function onAssistantReply(targetId, messages) {
    try {
      if (!targetId) return;
      if (timers[targetId]) clearTimeout(timers[targetId]);
      timers[targetId] = setTimeout(async function () {
        delete timers[targetId];
        try {
          var prefs = await VoiceDB.getPreferences();
          if (prefs && prefs.extractionEnabled === false) return;
          if (running[targetId]) return;
          var now = Date.now();
          if (lastAuto[targetId] && now - lastAuto[targetId] < COOLDOWN_MS) return;
          var msgs = await VoiceDB.listChatMessages(targetId);
          var userIds = (msgs || []).filter(function (m) { return m.role === 'user'; }).map(function (m) { return m.id; });
          if (userIds.length < 2) return;
          // 按消息 ID 计算新消息数：清空聊天或 200 条裁剪后仍然有效（找不到旧 ID 则全部算新）
          var newCount = userIds.length - 1 - userIds.indexOf(lastSeenUserId[targetId]);
          if (userIds.indexOf(lastSeenUserId[targetId]) < 0) newCount = userIds.length;
          if (newCount < 2) return;
          lastSeenUserId[targetId] = userIds[userIds.length - 1];
          lastAuto[targetId] = now;
          await runExtraction(targetId, msgs, { auto: true });
        } catch (e) {}
      }, 1800);
    } catch (e) {}
  }

  async function scanActive() {
    try {
      var tid = (window.VoiceSession && VoiceSession.getActiveTargetId) ? VoiceSession.getActiveTargetId() : null;
      if (!tid) { var self = await VoiceDB.getSelfPersona(); tid = self && self.id; }
      if (!tid) return { inserted: 0 };
      var msgs = await VoiceDB.listChatMessages(tid);
      var hasUser = (msgs || []).some(function (m) { return m.role === 'user' && String(m.content || '').trim(); });
      if (!hasUser) { VoiceUI.toast('当前对话对象还没有可扫描的用户消息', 'error'); return { inserted: 0, skipped: 'no_messages' }; }
      var res = await runExtraction(tid, msgs, { force: true, source: 'manual' });
      if (res.busy) { VoiceUI.toast('正在扫描中，请稍候'); return res; }
      if (res.skipped === 'no_llm') VoiceUI.toast('未配置大模型接口，无法扫描（不影响聊天）', 'error');
      else if (res.error) VoiceUI.toast('扫描失败（不影响聊天）：' + res.error, 'error');
      else if (res.skipped === 'timeout') VoiceUI.toast('扫描超时，已静默放弃，不影响聊天', 'ok');
      else VoiceUI.toast(res.inserted ? ('扫描完成：新增 ' + res.inserted + ' 条候选，等待确认') : '扫描完成：没有新的高置信候选', 'ok');
      if (res.inserted) {
        try { document.dispatchEvent(new CustomEvent('vm2-pending-changed', { detail: { all: true, targetId: tid } })); } catch (e) {}
      }
      return res;
    } catch (err) {
      VoiceUI.toast('扫描失败：' + ((err && err.message) || err), 'error');
      return { inserted: 0, error: (err && err.message) || String(err) };
    }
  }

  window.VoiceExtraction = {
    onAssistantReply: onAssistantReply,
    scanActive: scanActive,
    runExtraction: runExtraction,
    resolveOwner: resolveOwner,
    parseCandidates: parseCandidates,
    MIN_CONFIDENCE: MIN_CONFIDENCE
  };
})();
