/* 声伴 VoiceMate · P2 声音档案状态机与管理 UI
 * 状态：pending → ready / failed；失败不阻塞主流程，运行时自动降级。
 * 约束：不保存录音/音频到数据库；默认私有；他人声音必须已授权并留痕；删除为物理删除 + 审计。
 */
(function () {
  'use strict';
  if (window.VoiceProfiles) return;
  var C = window.VoiceConst;
  var API = window.VoiceAPI;
  var root = null, bound = false, mountSeq = 0;
  var ui = {
    personaId: '', scope: 'self', persona: null, profiles: [], runtime: { voices: [], providerKeys: {}, models: {}, cloneProvider: 'siliconflow', speed: 1 },
    modal: null, busy: {}, rec: null
  };
  var activeCloneIds = {};

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function toast(msg, kind) { VoiceUI.toast(msg, kind); }
  function providerLabel(p) { return ({ siliconflow: '硅基流动', minimax: 'MiniMax', stepfun: 'StepFun', elevenlabs: 'ElevenLabs' })[p] || p; }
  function defaultModel(provider) {
    if (ui.runtime && ui.runtime.models && ui.runtime.models[provider]) return ui.runtime.models[provider];
    if (window.API && API.MODELS) return API.MODELS[provider] || '';
    return '';
  }
  function nowISO() { return new Date().toISOString(); }
  function runtime() {
    try { if (window.VoiceMateBridge && VoiceMateBridge.getVoiceRuntime) return VoiceMateBridge.getVoiceRuntime() || ui.runtime; } catch (e) {}
    return ui.runtime;
  }
  function notifyChanged() {
    try { document.dispatchEvent(new CustomEvent('vm2-data-changed', { detail: { type: 'voice', ownerPersonaId: ui.personaId } })); } catch (e) {}
    try { if (window.VoiceSession && VoiceSession.refreshTarget) VoiceSession.refreshTarget().catch(function () {}); } catch (e) {}
  }

  /* ---------------- 供其它模块调用的数据接口 ---------------- */
  async function resolveForPersona(personaId) {
    try {
      var persona = await VoiceDB.getPersona(personaId);
      if (!persona) return null;
      if (persona.kind !== 'self' && persona.consent_confirmed !== 1) return null;
      var profiles = await VoiceDB.listVoiceProfiles(personaId);
      profiles = (profiles || []).filter(function (p) { return p.status === 'ready' && p.provider_voice_id; });
      if (!profiles.length) return null;
      var prefs = await VoiceDB.getPreferences();
      var bindings = (prefs && prefs.personaVoiceBindings) || {};
      var boundId = bindings[personaId] || null;
      var chosen = null;
      if (boundId) {
        chosen = profiles.filter(function (p) { return p.id === boundId; })[0] || null;
        if (!chosen && persona.kind === 'self') return null; // 我的分身明确绑定的档案不可用 → 回退全局音色
      }
      if (!chosen && persona.kind === 'self') return null; // 我的分身未绑定 → 保持原主流程当前音色
      if (!chosen) {
        var sorted = profiles.slice().sort(function (a, b) {
          return String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')) ||
            String(b.created_at || '').localeCompare(String(a.created_at || ''));
        });
        chosen = sorted[0] || null;
      }
      if (!chosen) return null;
      return {
        id: 'vp_' + chosen.id, profileId: chosen.id,
        name: chosen.name || ((persona.display_name || '') + '的声音'),
        provider: chosen.provider, voice: chosen.provider_voice_id, model: chosen.model_ref || defaultModel(chosen.provider),
        personaId: personaId
      };
    } catch (e) { return null; }
  }
  async function markFailed(profileId, error) {
    try { return await VoiceDB.updateVoiceProfile(profileId, { status: 'failed', last_error: (error && error.message) || String(error || '声音合成失败') }); }
    catch (e) { return null; }
  }
  async function syncSelfFromLegacy() {
    try {
      var self = await VoiceDB.getSelfPersona(); if (!self) return;
      var rt = runtime();
      var voices = (rt.voices || []).filter(function (v) { return v && v.id && !v.builtin && v.provider && v.voice; });
      var profiles = await VoiceDB.listVoiceProfiles(self.id);
      for (var i = 0; i < voices.length; i++) {
        var v = voices[i];
        var hit = (profiles || []).filter(function (p) { return p.provider === v.provider && String(p.provider_voice_id || '') === String(v.voice || ''); })[0];
        if (!hit) {
          var created = await VoiceDB.saveVoiceProfile({
            persona_id: self.id, name: String(v.name || '声音').slice(0, 30),
            provider: v.provider, provider_voice_id: v.voice, model_ref: defaultModel(v.provider), status: 'ready',
            consent_confirmed: 1, consent_at: nowISO(), consent_text_ver: C.SELF_CONSENT_TEXT_VER,
            created_at: new Date(v.createdAt || Date.now()).toISOString(), last_error: null
          });
          profiles.push(created);
        } else if (hit.name !== v.name && v.name) {
          try { await VoiceDB.updateVoiceProfile(hit.id, { name: String(v.name).slice(0, 30) }); } catch (e) {}
        }
      }
    } catch (e) {}
  }
  // 反向同步：把声音档案中已就绪的自有音色补回主应用「我的声音」列表，避免只保留最近导入的一个
  async function syncSelfLegacyFromProfiles() {
    try {
      var self = await VoiceDB.getSelfPersona(); if (!self) return;
      var profiles = await VoiceDB.listVoiceProfiles(self.id);
      (profiles || []).filter(function (p) { return p.status === 'ready' && p.provider_voice_id && ['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].indexOf(p.provider) >= 0; }).forEach(function (p) {
        try {
          if (window.VoiceMateBridge && typeof window.VoiceMateBridge.addLegacyVoice === 'function') {
            window.VoiceMateBridge.addLegacyVoice({ provider: p.provider, voice: p.provider_voice_id, name: p.name || '声音', createdAt: p.created_at ? new Date(p.created_at).getTime() : undefined });
          }
        } catch (e) {}
      });
    } catch (e) {}
  }
  async function setBinding(profileId, personaId) {
    var pid = personaId || ui.personaId;
    var prefs = await VoiceDB.getPreferences();
    var bindings = Object.assign({}, prefs.personaVoiceBindings || {});
    if (profileId) bindings[pid] = profileId; else delete bindings[pid];
    var patch = { personaVoiceBindings: bindings };
    if (ui.scope === 'self' && (!personaId || personaId === ui.personaId)) patch.selfVoiceProfileId = profileId || null;
    await VoiceDB.setPreferences(patch);
  }

  /* ---------------- 音频处理 ---------------- */
  async function decodeToWav(blob, maxSec) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('当前环境不支持音频处理');
    var ab = await blob.arrayBuffer();
    var ctx = new AC();
    var audio;
    try { audio = await ctx.decodeAudioData(ab); }
    catch (e) { try { ctx.close(); } catch (x) {} throw new Error('无法解析音频文件，请换一段 WAV / MP3 / M4A 音频'); }
    var sr = audio.sampleRate || 44100;
    var dur = audio.duration || 0;
    var useDur = Math.min(dur, maxSec || 30);
    var targetRate = 16000;
    var outLen = Math.max(1, Math.round(useDur * targetRate));
    var chs = Math.max(1, audio.numberOfChannels || 1);
    var chData = [];
    for (var c = 0; c < chs; c++) chData.push(audio.getChannelData(c));
    var wavBuf = new ArrayBuffer(44 + outLen * 2);
    var view = new DataView(wavBuf);
    function wstr(off, str) { for (var i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); }
    wstr(0, 'RIFF'); view.setUint32(4, 36 + outLen * 2, true); wstr(8, 'WAVE'); wstr(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, targetRate, true); view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); wstr(36, 'data'); view.setUint32(40, outLen * 2, true);
    for (var i = 0; i < outLen; i++) {
      var srcIdx = i * sr / targetRate;
      var i0 = Math.floor(srcIdx), i1 = Math.min(i0 + 1, Math.max(0, Math.round(useDur * sr) - 1));
      var frac = srcIdx - i0;
      var s = 0;
      for (var k = 0; k < chs; k++) {
        var arr = chData[k];
        var a = arr[Math.min(i0, arr.length - 1)] || 0;
        var b = arr[Math.min(i1, arr.length - 1)] || 0;
        s += a + (b - a) * frac;
      }
      s = Math.max(-1, Math.min(1, s / chs));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    try { ctx.close(); } catch (e2) {}
    return { blob: new Blob([wavBuf], { type: 'audio/wav' }), duration: useDur, originalDuration: dur };
  }

  /* ---------------- 渲染 ---------------- */
  function isAuthed() { return ui.scope === 'self' || (ui.persona && ui.persona.consent_confirmed === 1); }
  function statusLabel(st) { return st === 'ready' ? '已就绪' : st === 'pending' ? '克隆中…' : '失败'; }

  function profileCard(p) {
    var isActive = (p.id === ui.activeProfileId);
    return '<div class="vp-card" data-profile-id="' + esc(p.id) + '">' +
      '<div class="vp-card-head"><div><span class="vp-name">' + esc(p.name || '声音') + '</span>' +
      '<span class="vp-status ' + esc(p.status) + '">' + esc(statusLabel(p.status)) + '</span></div>' +
      '<span class="vp-mini">' + esc(providerLabel(p.provider)) + (p.model_ref ? ' · ' + esc(p.model_ref) : '') + '</span></div>' +
      (p.last_error ? '<div class="vp-error">失败原因：' + esc(p.last_error) + '（不阻塞对话；可重新克隆或删除）</div>' : '') +
      '<div class="vp-meta">' +
      (p.provider_voice_id ? '音色 ID：' + esc(p.provider_voice_id) + ' · ' : '') +
      '更新于 ' + esc(String(p.updated_at || p.created_at || '').slice(0, 16).replace('T', ' ')) +
      (p.owner_persona_id || '') + '</div>' +
      '<div class="vp-actions">' +
      (p.status === 'ready' && isAuthed() ? '<button type="button" class="mm-btn tiny primary" data-vp-action="bind" data-id="' + esc(p.id) + '"' + (isActive ? ' disabled' : '') + '>' + (isActive ? '使用中' : ('设为' + (ui.scope === 'self' ? '我的分身声音' : '该人物声音'))) + '</button>' : '') +
      (p.status === 'ready' && isAuthed() ? '<button type="button" class="mm-btn tiny ghost" data-vp-action="preview" data-id="' + esc(p.id) + '">试听</button>' : '') +
      (p.status === 'failed' && isAuthed() ? '<button type="button" class="mm-btn tiny ghost" data-vp-action="retry" data-id="' + esc(p.id) + '">重新克隆</button>' : '') +
      '<button type="button" class="mm-btn tiny danger" data-vp-action="delete" data-id="' + esc(p.id) + '">删除</button>' +
      '</div></div>';
  }

  function legacyVoices() {
    var rt = runtime();
    return (rt.voices || []).filter(function (v) { return v && !v.builtin && v.provider && v.voice; });
  }
  function unimportedLegacy() {
    var list = legacyVoices();
    return list.filter(function (v) {
      return !(ui.profiles || []).some(function (p) { return p.provider === v.provider && String(p.provider_voice_id || '') === String(v.voice || ''); });
    });
  }

  function renderCloneModal() {
    var m = ui.modal; if (!m || m.mode !== 'clone') return '';
    var d = m.draft || {};
    var provOpts = ['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].map(function (p) {
      return '<option value="' + p + '"' + ((d.provider || 'siliconflow') === p ? ' selected' : '') + '>' + providerLabel(p) + '</option>';
    }).join('');
    var hint = '录音建议 8~10 秒、单人、无背景音乐；MiniMax 需约 10 秒，StepFun 需 5~10 秒，硅基流动需填写与录音一致的原文；超长会自动截取前 30 秒（StepFun 前 10 秒）。录音仅在本机处理并上传至所选服务商，不会保存到本机数据库。';
    return '<div class="vm2-overlay vp-overlay" data-vp-action="overlay"><div class="vm2-dialog vp-dialog" role="dialog" aria-modal="true">' +
      '<h3>' + (ui.scope === 'self' ? '克隆我的声音' : '为「' + esc(ui.persona ? ui.persona.display_name : '该人物') + '」克隆声音') + '</h3>' +
      '<div class="mm-field"><label for="vpName">声音名称</label><input id="vpName" class="mm-input" type="text" maxlength="30" placeholder="例如：我的声音 / 温柔版" value="' + esc(d.name || '') + '"></div>' +
      '<div class="mm-field"><label for="vpProvider">声音服务商</label><select id="vpProvider" class="mm-input">' + provOpts + '</select></div>' +
      '<div class="mm-field"><label>采样音频</label><div class="vp-source-row">' +
        '<label class="mm-btn tiny ghost vp-file-label">上传音频 / 视频<input id="vpFile" type="file" accept="audio/*,video/*" hidden></label>' +
        '<button type="button" class="mm-btn tiny ghost" data-vp-action="' + (m.recording ? 'stop-record' : 'start-record') + '">' + (m.recording ? '停止录音' : (m.recordBlob ? '重新录音' : '直接录音')) + '</button>' +
        '<span class="vp-mini" id="vpSampleInfo">' + (m.recording ? ('录音中… <span id="vpRecTime">0s</span>') : (m.fileBlob ? '已选择文件（点击提交时校验）' : (m.recordBlob ? '已有录音（点击提交时校验）' : '尚未选择音频'))) + '</span>' +
      '</div></div>' +
      '<div class="mm-field"><label for="vpTranscript">录音原文 <span class="mm-optional">（硅基流动必填，需与录音一致；其它服务商可不填）</span></label><input id="vpTranscript" class="mm-input" type="text" maxlength="300" value="' + esc(d.transcript || '') + '"></div>' +
      '<label class="lm-check vp-consent"><input type="checkbox" id="vpConsent"' + (d.consent ? ' checked' : '') + '><span>我确认这是本人或已获明确授权的声音，仅用于本机私人分身；已获授权他人的声音使用需遵守授权范围。</span></label>' +
      '<div class="mm-hint">' + esc(hint) + '</div>' +
      '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-vp-action="modal-cancel">取消</button>' +
      '<button type="button" class="mm-btn tiny primary" data-vp-action="clone-submit">开始克隆</button></div></div></div>';
  }

  function render() {
    if (!root) return;
    var persona = ui.persona;
    var authed = isAuthed();
    if (ui.scope !== 'self') {
      // 别人 → 人物档案 → 声音：导入已有音色 + 已导入音色列表（可切换绑定，不会只保留最近导入的一个）
      var unOther = unimportedLegacy();
      var oh = '<div class="vp-panel vp-other-import">' +
        '<div class="mm-panel-head"><div><h3>导入已有音色</h3>' +
        '<p class="mm-hint">从本机已有克隆声音中为「' + esc(persona ? persona.display_name : '该人物') + '」导入并绑定，不需要重新录音/上传；请确认已获该对象声音授权，仅本机私有。</p></div></div>';
      if (!authed) {
        oh += '<div class="mm-warn-box">该人物授权已撤销：不能导入或使用声音。</div>';
      } else if (unOther.length) {
        oh += '<div class="vp-import"><div class="vp-mini">选择已有克隆音色：</div>' +
          unOther.map(function (x) { return '<button type="button" class="mm-btn tiny primary" data-vp-action="import-legacy" data-voice-id="' + esc(x.id) + '">导入「' + esc(x.name) + '」</button>'; }).join('') + '</div>';
      } else {
        oh += '<div class="mm-empty">暂无可导入的已有克隆音色。请先在「我的 → 声音」中克隆或添加音色，再回来导入。</div>';
      }
      oh += '</div>';
      oh += '<div class="vp-panel vp-other-imported">' +
        '<div class="mm-panel-head"><div><h3>已导入的声音 <span class="mm-count">' + (ui.profiles || []).length + '</span></h3>' +
        '<p class="mm-hint">已导入的音色都会保留在这里，可随时切换绑定；之前导入的音色不会消失。</p></div></div>';
      if (ui.profiles && ui.profiles.length) {
        oh += '<div class="vp-list">' + ui.profiles.map(profileCard).join('') + '</div>';
      } else {
        oh += '<div class="mm-empty">还没有导入的声音；从上方选择已有克隆音色即可导入。</div>';
      }
      oh += '</div>';
      root.innerHTML = '<div class="mm-module mm-p0 vp-module">' + oh + '</div>';
      return;
    }
    var h = '<div class="vp-panel">';
    h += '<div class="mm-panel-head"><div><h3>' + (ui.scope === 'self' ? '我的声音档案' : '「' + esc(persona ? persona.display_name : '该人物') + '」的声音档案') + '</h3>' +
      '<p class="mm-hint">录制/上传克隆或导入已有克隆音色；状态机：克隆中 → 已就绪 / 失败；默认私有，仅本机保存档案，不保存录音。失败不阻塞对话/通话，会降级使用默认音色或文字。</p></div>' +
      (authed ? '<button type="button" class="mm-btn tiny primary" data-vp-action="new">＋ 录音 / 上传克隆</button>' : '') + '</div>';
    if (ui.scope !== 'self' && !authed) {
      h += '<div class="mm-warn-box">该人物授权已撤销：不能新增、导入、试听或绑定声音；已有档案不会自动删除，但不会被对话/通话使用。</div>';
    }
    if (ui.scope === 'self') {
      var un = unimportedLegacy();
      if (un.length) {
        h += '<div class="vp-import"><div class="vp-mini">发现已有克隆音色，可导入为我的声音档案：</div>' +
          un.map(function (v) { return '<button type="button" class="mm-btn tiny ghost" data-vp-action="import-legacy" data-voice-id="' + esc(v.id) + '">导入「' + esc(v.name) + '」</button>'; }).join('') + '</div>';
      }
    } else if (authed) {
      var unOther = unimportedLegacy();
      if (unOther.length) {
        h += '<div class="vp-import"><div class="vp-mini">从已有克隆音色导入（需确认已获该对象声音授权）：</div>' +
          unOther.map(function (v) { return '<button type="button" class="mm-btn tiny ghost" data-vp-action="import-legacy" data-voice-id="' + esc(v.id) + '">导入「' + esc(v.name) + '」</button>'; }).join('') + '</div>';
      }
    }
    if (ui.profiles.length) {
      h += '<div class="vp-list">' + ui.profiles.map(profileCard).join('') + '</div>';
    } else {
      h += '<div class="mm-empty">还没有声音档案。' + (authed ? '可以录制或上传一段音频克隆，或从已有克隆音色导入。' : '该人物授权已撤销，暂无可用声音。') + '<br><span class="mm-mini-note">没有可用声音时，对话/通话会降级使用当前默认音色；仍失败则保留文字，不阻塞聊天。</span></div>';
    }
    h += '</div>';
    root.innerHTML = '<div class="mm-module mm-p0 vp-module">' + h + '</div>' + renderCloneModal();
  }

  /* ---------------- 动作 ---------------- */
  function openCloneModal(prefill) {
    if (!isAuthed()) { toast('该人物授权已撤销，不能新增声音档案', 'error'); return; }
    var draft = Object.assign({
      name: ui.scope === 'self' ? '我的声音' : ((ui.persona ? ui.persona.display_name : '') + '的声音'),
      provider: (runtime().cloneProvider || 'siliconflow'), transcript: '', consent: false
    }, prefill || {});
    ui.modal = { mode: 'clone', draft: draft, fileBlob: null, recordBlob: null, recording: false, startedAt: 0 };
    render();
  }
  function closeModal() {
    stopRecording(true);
    ui.modal = null;
    render();
  }
  function captureModalDraft() {
    if (!ui.modal || ui.modal.mode !== 'clone' || !root) return;
    var n = root.querySelector('#vpName'); if (n) ui.modal.draft.name = n.value;
    var pr = root.querySelector('#vpProvider'); if (pr) ui.modal.draft.provider = pr.value;
    var tr = root.querySelector('#vpTranscript'); if (tr) ui.modal.draft.transcript = tr.value;
    var cs = root.querySelector('#vpConsent'); if (cs) ui.modal.draft.consent = !!cs.checked;
  }
  function stopRecording(silent) {
    var m = ui.modal; if (!m || !m.rec) return;
    var r = m.rec;
    try { if (r.timer) { clearInterval(r.timer); r.timer = null; } } catch (e) {}
    try {
      if (r.mediaRecorder && r.mediaRecorder.state !== 'inactive') {
        r.mediaRecorder.stop();
      } else {
        if (r.stream) r.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        m.rec = null; m.recording = false;
      }
    } catch (e) {
      try { if (r.stream) r.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (x) {} }); } catch (x) {}
      m.rec = null; m.recording = false;
    }
  }
  async function startRecording() {
    var m = ui.modal; if (!m || m.mode !== 'clone') return;
    captureModalDraft();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { toast('当前环境不支持录音，请改用上传音频', 'error'); return; }
    try {
      var stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      var rec;
      try { rec = new MediaRecorder(stream); } catch (e) { rec = new MediaRecorder(stream, { mimeType: 'audio/webm' }); }
      m.rec = { stream: stream, mediaRecorder: rec, chunks: [], startedAt: Date.now(), timer: null };
      m.recording = true; m.recordBlob = null;
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) m.rec && m.rec.chunks.push(ev.data); };
      rec.onstop = function () {
        var chunks = [];
        try { if (m.rec && m.rec.chunks) chunks = m.rec.chunks; } catch (e) {}
        var blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 0) m.recordBlob = blob;
        try { stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
        try { if (m.rec && m.rec.timer) { clearInterval(m.rec.timer); m.rec.timer = null; } } catch (e) {}
        m.rec = null; m.recording = false;
        if (root && ui.modal === m) {
          render();
          var info = root.querySelector('#vpSampleInfo');
          if (info) info.textContent = m.recordBlob ? '录音完成，点击「开始克隆」提交' : '录音失败，请重试';
        }
      };
      rec.start();
      m.rec.timer = setInterval(function () {
        if (!m.rec || !root) return;
        var el = root.querySelector('#vpRecTime'); if (el) el.textContent = Math.round((Date.now() - m.rec.startedAt) / 1000) + 's';
        if (Date.now() - m.rec.startedAt > 30000) stopRecording(false);
      }, 300);
      render();
      var info = root && root.querySelector('#vpSampleInfo');
      if (info) info.innerHTML = '录音中… <span id="vpRecTime">0s</span>';
    } catch (err) {
      toast('无法开始录音：' + ((err && err.message) || err), 'error');
    }
  }
  function onFilePicked(file) {
    if (!file || !ui.modal) return;
    ui.modal.fileBlob = file; ui.modal.recordBlob = null;
    var info = root && root.querySelector('#vpSampleInfo');
    if (info) info.textContent = '已选择：' + file.name + '（' + Math.round(file.size / 1024) + ' KB），点击「开始克隆」提交';
  }
  async function startClone() {
    captureModalDraft();
    var m = ui.modal; if (!m || m.mode !== 'clone') return;
    var d = m.draft || {};
    var name = String(d.name || '').trim();
    var provider = ['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].indexOf(d.provider) >= 0 ? d.provider : 'siliconflow';
    if (!name) { toast('请填写声音名称', 'error'); return; }
    if (!d.consent) { toast('请先勾选声音授权确认', 'error'); return; }
    var src = m.fileBlob || m.recordBlob;
    if (!src) { toast('请先上传音频或录制一段声音', 'error'); return; }
    var transcript = String(d.transcript || '').trim();
    if (provider === 'siliconflow' && !transcript) { toast('硅基流动克隆需要填写与录音一致的原文', 'error'); return; }
    var rt = runtime();
    var key = (rt.providerKeys && rt.providerKeys[provider]) || '';
    if (!key) { toast('未填写 ' + providerLabel(provider) + ' 的 API Key，请先在设置中填写', 'error'); return; }
    var maxSec = provider === 'stepfun' ? 10 : 30;
    var wavInfo;
    try { wavInfo = await decodeToWav(src, maxSec); }
    catch (err) { toast((err && err.message) || '音频处理失败', 'error'); return; }
    if (provider === 'minimax' && wavInfo.originalDuration < 9.8) { toast('MiniMax 需要至少约 10 秒的音频，请重新录制或上传', 'error'); return; }
    if (provider === 'stepfun' && wavInfo.originalDuration < 4.8) { toast('StepFun 需要约 5~10 秒的音频，请重新录制或上传', 'error'); return; }
    if (!isAuthed()) { toast('该人物授权已撤销，不能克隆声音', 'error'); return; }
    var consentVer = ui.scope === 'self' ? C.SELF_CONSENT_TEXT_VER : C.CONSENT_TEXT_VER;
    var consentAt = nowISO();
    var profile;
    try {
      profile = await VoiceDB.saveVoiceProfile({
        persona_id: ui.personaId, name: name, provider: provider,
        provider_voice_id: null, model_ref: defaultModel(provider), status: 'pending',
        consent_confirmed: 1, consent_at: consentAt, consent_text_ver: consentVer,
        created_at: consentAt, last_error: null, sample_text_ref: transcript || null, sample_refs: '[]'
      });
    } catch (err) { toast('保存声音档案失败：' + ((err && err.message) || err), 'error'); return; }
    stopRecording(true);
    ui.modal = null;
    activeCloneIds[profile.id] = true;
    await refreshList();
    render();
    toast('克隆中，请稍候…');
    // 后台执行克隆，不阻塞页面
    (async function () {
      try {
        var res = await API.cloneVoice(provider, { apiKey: key, audioBlob: wavInfo.blob, text: provider === 'siliconflow' ? transcript : '', name: name });
        await VoiceDB.updateVoiceProfile(profile.id, { status: 'ready', provider_voice_id: res.voice, model_ref: defaultModel(provider), last_error: null, name: name });
        try {
          if (window.VoiceMateBridge && VoiceMateBridge.addLegacyVoice) VoiceMateBridge.addLegacyVoice({ provider: provider, voice: res.voice, name: name });
        } catch (e) {}
        toast('克隆成功，已保存到声音档案', 'ok');
      } catch (err) {
        var msg = (err && err.message) || String(err);
        try { await VoiceDB.updateVoiceProfile(profile.id, { status: 'failed', last_error: msg }); } catch (e2) {}
        toast('克隆失败：' + msg + '；已标记失败，聊天/通话会继续降级使用默认音色或文字', 'error');
      } finally {
        delete activeCloneIds[profile.id];
        try {
          if (root && ui.personaId === profile.persona_id) { await refreshList(); render(); }
        } catch (e3) {}
        notifyChanged();
      }
    })();
  }
  async function importLegacyVoice(voiceId) {
    if (!isAuthed()) { toast('该人物授权已撤销，不能导入声音', 'error'); return; }
    var v = legacyVoices().filter(function (x) { return x.id === voiceId; })[0];
    if (!v) { toast('未找到该已有音色', 'error'); return; }
    if (ui.scope !== 'self') {
      var ok = await VoiceUI.confirm({
        title: '导入已有克隆音色？',
        message: '将把「' + v.name + '」登记到「' + (ui.persona ? ui.persona.display_name : '该人物') + '」的声音档案。请确认此前已获得该对象对该声音的明确授权；系统将记录导入时间与文本版本留痕，仅本机私有。',
        okText: '确认导入'
      });
      if (!ok) return;
    }
    try {
      var existing = (ui.profiles || []).filter(function (p) { return p.provider === v.provider && String(p.provider_voice_id || '') === String(v.voice || ''); })[0];
      if (existing) { toast('该音色已在声音档案中'); return; }
      var at = nowISO();
      var savedNew = await VoiceDB.saveVoiceProfile({
        persona_id: ui.personaId, name: String(v.name || '声音').slice(0, 30), provider: v.provider,
        provider_voice_id: v.voice, model_ref: defaultModel(v.provider), status: 'ready',
        consent_confirmed: 1, consent_at: at,
        consent_text_ver: ui.scope === 'self' ? C.SELF_CONSENT_TEXT_VER : C.CONSENT_TEXT_VER,
        created_at: at, last_error: null
      });
      if (ui.scope !== 'self' && savedNew && savedNew.id) await setBinding(savedNew.id);
      await refreshList(); render(); notifyChanged();
      toast(ui.scope === 'self' ? '已导入声音档案' : '已导入并绑定为 TA 的声音', 'ok');
    } catch (err) { toast('导入失败：' + ((err && err.message) || err), 'error'); }
  }
  async function previewProfile(id) {
    var p = (ui.profiles || []).filter(function (x) { return x.id === id; })[0]; if (!p) return;
    if (!isAuthed()) { toast('该人物授权已撤销，不能使用其声音', 'error'); return; }
    var rt = runtime();
    var key = (rt.providerKeys && rt.providerKeys[p.provider]) || '';
    if (!key) { toast('请先在设置中填写 ' + providerLabel(p.provider) + ' 的 API Key', 'error'); return; }
    try {
      toast('正在生成试听语音…');
      var blob = await API.tts(p.provider, {
        apiKey: key, text: '你好，我是' + (p.name || '你的分身') + '。很高兴用这个声音和你说话。',
        voice: p.provider_voice_id, speed: rt.speed || 1, model: p.model_ref || defaultModel(p.provider)
      });
      var url = URL.createObjectURL(blob);
      var audio = new Audio(url);
      audio.onended = function () { try { URL.revokeObjectURL(url); } catch (e) {} };
      await audio.play();
    } catch (err) {
      toast('试听失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function bindProfile(id) {
    if (!isAuthed()) { toast('该人物授权已撤销，不能绑定声音', 'error'); return; }
    var p = (ui.profiles || []).filter(function (x) { return x.id === id; })[0];
    if (!p || p.status !== 'ready') { toast('声音档案尚未就绪', 'error'); return; }
    try {
      await setBinding(id);
      await refreshList();
      render(); notifyChanged();
      toast(ui.scope === 'self' ? '已设为我的分身声音' : '已绑定为该人物声音', 'ok');
    } catch (err) { toast('绑定失败：' + ((err && err.message) || err), 'error'); }
  }
  async function deleteProfile(id) {
    var p = (ui.profiles || []).filter(function (x) { return x.id === id; })[0]; if (!p) return;
    var ok = await VoiceUI.confirm({ title: '删除声音档案？', message: '将先为「' + (p.name || '声音') + '」创建可恢复快照并移入回收站（可在设置→数据与删除→回收站恢复），再移除绑定；不会删除服务商平台上的音色；只有彻底删除快照后才物理抹除。', okText: '移入回收站' });
    if (!ok) return;
    try {
      await VoiceDB.deleteVoiceProfile(id);
      var prefs = await VoiceDB.getPreferences();
      var bindings = Object.assign({}, prefs.personaVoiceBindings || {});
      if (bindings[ui.personaId] === id) { delete bindings[ui.personaId]; await VoiceDB.setPreferences({ personaVoiceBindings: bindings, selfVoiceProfileId: ui.scope === 'self' ? null : prefs.selfVoiceProfileId }); }
      await refreshList(); render(); notifyChanged();
      toast('已移入回收站，可恢复', 'ok');
    } catch (err) { toast('删除失败：' + ((err && err.message) || err), 'error'); }
  }

  async function refreshList() {
    try {
      ui.profiles = await VoiceDB.listVoiceProfiles(ui.personaId);
      // 挂起状态修复：上次未完成的 pending 标记失败，避免卡死
      for (var i = 0; i < (ui.profiles || []).length; i++) {
        var p = ui.profiles[i];
        if (p.status === 'pending' && !activeCloneIds[p.id]) {
          try {
            p = await VoiceDB.updateVoiceProfile(p.id, { status: 'failed', last_error: '上次克隆未完成（应用被关闭或网络中断）' });
            ui.profiles[i] = p;
          } catch (e) {}
        }
      }
      var prefs = await VoiceDB.getPreferences();
      ui.bindings = (prefs && prefs.personaVoiceBindings) || {};
      ui.activeProfileId = null;
      try {
        var resolved = await resolveForPersona(ui.personaId);
        ui.activeProfileId = resolved ? resolved.profileId : null;
      } catch (e) {}
    } catch (e) { ui.profiles = []; ui.activeProfileId = null; }
  }

  function onRootClick(e) {
    var el = e.target.closest ? e.target.closest('[data-vp-action]') : null;
    if (!el) return;
    var action = el.getAttribute('data-vp-action');
    if (action === 'overlay') { if (e.target === el) closeModal(); return; }
    if (action === 'new') { openCloneModal(); return; }
    if (action === 'modal-cancel') { closeModal(); return; }
    if (action === 'retry') {
      var p = (ui.profiles || []).filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
      openCloneModal(p ? { name: p.name || '', provider: p.provider || 'siliconflow' } : {});
      return;
    }
    if (action === 'clone-submit') { el.disabled = true; void startClone().finally(function () { try { el.disabled = false; } catch (x) {} }); return; }
    if (action === 'start-record') { void startRecording(); return; }
    if (action === 'stop-record') { stopRecording(false); return; }
    if (action === 'import-legacy') { void importLegacyVoice(el.getAttribute('data-voice-id')); return; }
    if (action === 'preview') { void previewProfile(el.getAttribute('data-id')); return; }
    if (action === 'bind') { void bindProfile(el.getAttribute('data-id')); return; }
    if (action === 'delete') { void deleteProfile(el.getAttribute('data-id')); return; }
  }
  function onRootChange(e) {
    var el = e.target;
    if (el && el.id === 'vpFile' && el.files && el.files[0]) { captureModalDraft(); onFilePicked(el.files[0]); el.value = ''; return; }
    if (el && (el.id === 'vpName' || el.id === 'vpProvider' || el.id === 'vpTranscript' || el.id === 'vpConsent')) captureModalDraft();
  }

  async function mount(el, opts) {
    opts = opts || {};
    if (el) root = el;
    if (!root) return;
    if (!root.__vpBound) {
      root.addEventListener('click', function (e) { onRootClick(e); });
      root.addEventListener('change', function (e) { onRootChange(e); if (e.target && e.target.id === 'vpProvider') { captureModalDraft(); } });
      root.__vpBound = true;
    }
    var token = ++mountSeq;
    ui.personaId = opts.personaId || '';
    ui.scope = opts.scope === 'self' ? 'self' : 'other';
    ui.modal = null; ui.busy = {};
    root.innerHTML = '<div class="mm-module mm-p0 vp-module"><div class="mm-empty">加载中…</div></div>';
    try {
      ui.persona = await VoiceDB.getPersona(ui.personaId);
      if (ui.scope === 'self') await syncSelfFromLegacy();
      if (token !== mountSeq) return;
      await refreshList();
      if (token !== mountSeq) return;
      render();
    } catch (err) {
      if (token !== mountSeq) return;
      root.innerHTML = '<div class="mm-module mm-p0 vp-module"><div class="mm-empty">声音档案加载失败：' + esc((err && err.message) || err) + '</div></div>';
    }
  }
  async function refresh() {
    if (!root) return;
    try { await refreshList(); render(); } catch (e) {}
  }
  window.VoiceProfiles = {
    mount: mount, refresh: refresh, resolveForPersona: resolveForPersona, markFailed: markFailed,
    syncSelfFromLegacy: syncSelfFromLegacy, syncSelfLegacyFromProfiles: syncSelfLegacyFromProfiles, setBinding: setBinding
  };
})();
