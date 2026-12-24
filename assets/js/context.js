/* 声伴 VoiceMate · P3 上下文构建：时间表 + 记忆 + 共同经历（去重、≤400字、超时静默降级、写注入审计）
 * 只读取已授权对象；未归属记忆、授权已撤销人物、已关闭注入均不注入。
 */
(function () {
  'use strict';
  if (window.VoiceContext) return;
  var MAX_CHARS = 400;
  var TIMEOUT_MS = 250;

  function cpArr(s) { return Array.from(String(s == null ? '' : s)); }
  function cpLen(s) { return cpArr(s).length; }
  function cpSlice(s, n) { var a = cpArr(s); return n <= 0 ? '' : a.slice(0, n).join(''); }
  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function normKey(s) { return norm(s).replace(/[\s，。、,.!！?？;；:："'“”‘’（）()\[\]【】《》<>—\-_/\\]/g, ''); }
  function hashStr(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = (((h << 5) + h) + s.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }
  function emptyResult(status, extra) {
    return Object.assign({
      text: '', memoryIds: [], entryIds: [], chars: 0, tokens: 0,
      status: status || 'empty', targetKind: '', targetId: null, hash: '', durationMs: 0
    }, extra || {});
  }
  async function logInjection(targetId, r, mode) {
    try {
      if (!targetId) return;
      await VoiceDB.logInjection(targetId, r.memoryIds || [], r.tokens || 0, {
        entry_ids: JSON.stringify(r.entryIds || []),
        status: r.status || 'empty',
        mode: mode || 'chat',
        target_kind: r.targetKind || '',
        char_count: r.chars || 0,
        memory_count: (r.memoryIds || []).length,
        entry_count: (r.entryIds || []).length,
        duration_ms: r.durationMs || 0,
        text_hash: r.hash || ''
      });
    } catch (e) {}
  }

  async function doBuild(input) {
    var t0 = Date.now();
    var prefs = await VoiceDB.getPreferences();
    if (prefs && prefs.memoryInjection === false) {
      return emptyResult('disabled', { durationMs: Date.now() - t0 });
    }
    var self = await VoiceDB.getSelfPersona();
    if (!self) return emptyResult('empty', { durationMs: Date.now() - t0 });
    var targetId = input.targetPersonaId || window.__vmActiveTargetId || prefs.activePersonaId || self.id;
    var target = await VoiceDB.getPersona(targetId);
    if (!target) { target = self; targetId = self.id; }
    var isSelf = target.kind === 'self';
    if (!isSelf && target.consent_confirmed !== 1) {
      return emptyResult('blocked', { targetKind: target.kind, targetId: targetId, durationMs: Date.now() - t0 });
    }
    var memories = isSelf ? await VoiceDB.listOwnedMemoryItems(self.id) : await VoiceDB.listMemoryItemsForPersona(targetId);
    var entries = isSelf ? await VoiceDB.listOwnedLifeEntries(self.id) : await VoiceDB.listLifeEntriesForPersona(targetId);
    memories = (memories || []).slice();
    entries = (entries || []).slice();
    memories.sort(function (a, b) {
      var ia = parseInt(a.importance, 10) || 3, ib = parseInt(b.importance, 10) || 3;
      if (ib !== ia) return ib - ia;
      return String(b.occurred_at || '').localeCompare(String(a.occurred_at || ''));
    });
    var today = TimeFmt.todayStr();
    function entryPriority(e) {
      if (e.entry_type === 'countdown') {
        var d = TimeFmt.daysBetween(today, e.target_date);
        if (d != null && d >= 0) return 95 - Math.min(40, Math.floor(d / 30)); // 越近越优先
        return 60;
      }
      if (e.entry_type === 'event') return 72;
      return 68;
    }
    entries.sort(function (a, b) {
      var pa = entryPriority(a), pb = entryPriority(b);
      if (pb !== pa) return pb - pa;
      return String(b.occurred_at || b.target_date || '').localeCompare(String(a.occurred_at || a.target_date || ''));
    });
    var candidates = [], seen = {};
    function addCand(kind, id, text, priority, dedupeKey) {
      var t = norm(text); if (!t) return;
      var k = normKey(dedupeKey || t); if (!k || seen[k]) return;
      seen[k] = true;
      candidates.push({ kind: kind, id: id, text: t, priority: priority, idx: candidates.length });
    }
    memories.forEach(function (m) {
      var imp = parseInt(m.importance, 10); if (!(imp >= 1 && imp <= 5)) imp = 3;
      addCand('memory', m.id, '记忆(' + (m.occurred_at || '') + ')：' + String(m.content || ''), 100 + imp * 8, m.content || '');
    });
    entries.forEach(function (e) {
      var t = '时间表：';
      if (e.entry_type === 'countdown') {
        t += '倒计时 ' + (e.target_date || '') + ' ' + String(e.title || '') + (e.repeat_yearly ? '（每年重复）' : '');
      } else if (e.entry_type === 'elapsed') {
        t += '正计时 ' + (e.occurred_at || '') + ' 起 ' + String(e.title || '');
      } else {
        t += '事件 ' + (e.occurred_at || '') + ' ' + String(e.title || '') + (e.repeat_yearly ? '（每年重复）' : '');
      }
      if (e.content) {
        var c = norm(e.content);
        if (c) t += '：' + cpSlice(c, 26) + (cpLen(c) > 26 ? '…' : '');
      }
      addCand('life_entry', e.id, t, entryPriority(e), String(e.title || '') + ' ' + String(e.content || ''));
    });
    candidates.sort(function (a, b) { return b.priority - a.priority || a.idx - b.idx; });
    var header = isSelf
      ? '【用户本人已记录的信息（仅依据以下记录回答；没有记录或不确定时就说不知道，不要编造）】'
      : '【关于「' + String(target.display_name || '该人物') + '」的已知记录（仅依据以下已授权记录回答；没有记录或不确定时就说不知道，不要编造）】';
    var lines = [], used = [];
    for (var i = 0; i < candidates.length; i++) {
      var cand = candidates[i];
      var prevLinesLen = 0;
      for (var j = 0; j < lines.length; j++) prevLinesLen += cpLen(lines[j]) + 1;
      var overhead = cpLen(header) + 1 + prevLinesLen + 2; // header + '\n' + previous lines + '· '
      var avail = MAX_CHARS - overhead;
      if (avail < 3) break;
      var t = cand.text;
      if (cpLen(t) > avail) t = cpSlice(t, avail - 1) + '…';
      if (cpLen(t) < 2) continue;
      lines.push('· ' + t);
      used.push(cand);
    }
    var text = lines.length ? (header + '\n' + lines.join('\n')) : '';
    if (cpLen(text) > MAX_CHARS) text = cpSlice(text, MAX_CHARS);
    var chars = cpLen(text);
    var memoryIds = [], entryIds = [];
    used.forEach(function (u) {
      if (u.kind === 'memory') memoryIds.push(u.id);
      else if (u.kind === 'life_entry') entryIds.push(u.id);
    });
    return {
      text: text, memoryIds: memoryIds, entryIds: entryIds, chars: chars,
      tokens: Math.ceil(chars / 2), status: text ? 'ok' : 'empty',
      targetKind: target.kind, targetId: targetId,
      hash: text ? hashStr(text) : '', durationMs: Date.now() - t0
    };
  }

  function build(input) {
    input = input || {};
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return; done = true;
        var r = emptyResult('timeout', { targetId: input.targetPersonaId || window.__vmActiveTargetId || null, durationMs: TIMEOUT_MS });
        resolve(r);
        (async function () {
          try {
            var tid = r.targetId;
            if (tid) await logInjection(tid, r, input.mode);
            else {
              var self = await VoiceDB.getSelfPersona();
              if (self && self.id) { r.targetId = self.id; await logInjection(self.id, r, input.mode); }
            }
          } catch (e) {}
        })();
      }, TIMEOUT_MS);
      doBuild(input).then(function (r) {
        if (done) return; done = true; clearTimeout(timer);
        resolve(r);
        if (r && r.status !== 'disabled' && r.targetId) {
          (async function () { try { await logInjection(r.targetId, r, input.mode); } catch (e) {} })();
        }
      }).catch(function () {
        if (done) return; done = true; clearTimeout(timer);
        var r = emptyResult('error', { targetId: input.targetPersonaId || window.__vmActiveTargetId || null });
        resolve(r);
        (async function () {
          try {
            var tid = r.targetId;
            if (tid) await logInjection(tid, r, input.mode);
            else {
              var self = await VoiceDB.getSelfPersona();
              if (self && self.id) { r.targetId = self.id; await logInjection(self.id, r, input.mode); }
            }
          } catch (e) {}
        })();
      });
    });
  }

  window.VoiceContext = { build: build, MAX_CHARS: MAX_CHARS, TIMEOUT_MS: TIMEOUT_MS };
})();
