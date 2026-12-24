/* 声伴 VoiceMate · 「别人」页（P0）：人物列表、授权档案、别人的时间表/记忆/共同经历/声音占位、未归属池、删除级联 */
(function () {
  'use strict';
  if (window.OthersPage) return;

  var root = null, bound = false, renderSeq = 0;
  var ui = { screen: 'home', id: null, tab: 'timeline', deleteModal: false };
  var state = { personas: [], counts: {}, unassignedCount: 0, persona: null, fmt: 'ymd', shared: [], voiceProfiles: [] };

  var PROVIDER_LABEL = { siliconflow: '硅基流动', minimax: 'MiniMax', stepfun: 'StepFun', elevenlabs: 'ElevenLabs' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function go(path) {
    if (!path) path = '';
    try {
      if (window.VoiceApp2 && typeof VoiceApp2.go === 'function') { VoiceApp2.go('#/others' + path); return; }
    } catch (e) {}
    try { location.hash = '#/others' + path; } catch (e) {}
  }
  function parsePath(path) {
    path = String(path || '');
    if (!path || path === '/') return { screen: 'home' };
    var parts = path.split('/').filter(Boolean).map(function (p) { try { return decodeURIComponent(p); } catch (e) { return p; } });
    var first = parts[0];
    if (first === 'unassigned') return { screen: 'unassigned' };
    if (first === 'new') return { screen: 'edit', id: null };
    var id = first; var sub = parts[1] || 'timeline';
    if (sub === 'edit') return { screen: 'edit', id: id };
    if (['timeline', 'memories', 'shared', 'voice'].indexOf(sub) < 0) sub = 'timeline';
    return { screen: 'profile', id: id, tab: sub };
  }
  function fmtDate(s) { return s ? TimeFmt.formatDate(s, state.fmt || 'ymd', TimeFmt.todayStr()) : ''; }

  function renderHomeHtml() {
    var h = '<div class="mm-head"><div><h2>别人</h2><p class="mm-sub">他人的赛博分身 · 默认私有 · 仅保存在本机</p></div>' +
      '<button type="button" class="mm-btn primary" data-oaction="new">＋ 人物</button></div>';
    h += '<div class="mm-note">涉及他人信息须先勾选授权并留痕；默认私有、不公开传播；删除人物会级联删除其独立时间表、记忆与声音档案，并写入删除审计。</div>';
    h += '<button type="button" class="mm-unassigned-card" data-oaction="unassigned"><div><b>未归属记忆</b><span>' +
      (state.unassignedCount ? (state.unassignedCount + ' 条 · 无法确定属于谁，点击查看并手动处理') : '0 条 · 无法判断归属的内容会进入这里，不猜归属') +
      '</span></div><span class="mm-arrow">›</span></button>';
    h += '<section class="mm-section"><div class="mm-sec-head"><h3>人物</h3><span class="mm-count">' + state.personas.length + ' 位</span></div>';
    if (state.personas.length) {
      h += '<div class="mm-people-list">' + state.personas.map(function (p) {
        var c = state.counts[p.id] || { life: 0, mem: 0, voiceReady: 0 };
        var ok = p.consent_confirmed === 1;
        return '<button type="button" class="mm-person-card" data-oaction="open" data-id="' + esc(p.id) + '">' +
          '<div class="mm-avatar' + (p.kind === 'other_real' ? ' real' : '') + '">' + esc(Array.from(p.display_name || '?')[0] || '?') + '</div>' +
          '<div class="mm-person-main"><div class="mm-person-name">' + esc(p.display_name) + '</div>' +
          '<div class="mm-person-meta"><span class="mm-badge ' + (p.kind === 'other_real' ? 'real' : 'ai') + '">' + (p.kind === 'other_real' ? '真人' : 'AI 角色') + '</span>' +
          (p.relation ? '<span class="mm-relation">' + esc(p.relation) + '</span>' : '') +
          '<span class="mm-count">' + c.life + ' 条时间表 · ' + c.mem + ' 条记忆 · ' + (ok ? (c.voiceReady ? '声音已就绪' : '声音未绑定（默认降级）') : '声音不可用') + '</span></div></div>' +
          '<div class="mm-person-right">' + (ok ? '<span class="mm-ok">已授权</span>' : '<span class="mm-warn">授权已撤销</span>') + '<span class="mm-arrow">›</span></div></button>';
      }).join('') + '</div>';
    } else {
      h += '<div class="mm-empty">还没有人物档案。点击右上角「人物」添加一位 AI 角色或真人；保存前必须勾选授权确认并留痕，所有内容仅保存在本机。</div>';
    }
    h += '</section>';
    h += '<div class="mm-foot-note">别人信息默认私有；共同经历可在「我的」或人物档案的记录里勾选创建，只保存一条主记录，共享与解除关联都会留痕。</div>';
    return h;
  }

  function renderPersonEditHtml() {
    var p = state.persona || { kind: 'other_ai', display_name: '', relation: '', consent_confirmed: 0 };
    var isNew = !ui.id;
    var consentChecked = p.consent_confirmed === 1;
    var h = '<div class="mm-subhead"><button type="button" class="mm-back" data-oaction="back">‹ 返回</button>' +
      '<div class="mm-subhead-title">' + (isNew ? '新建人物' : '编辑人物') + '</div><div class="mm-subhead-actions"></div></div>';
    h += '<div class="mm-form-card">';
    h += '<div class="mm-field"><label for="opName">名称 / 称呼</label><input id="opName" class="mm-input" type="text" maxlength="24" autocomplete="off" placeholder="例如：小伴 / 妈妈 / 阿杰" value="' + esc(p.display_name || '') + '"></div>';
    h += '<div class="mm-field"><label>人物类型</label><div class="mm-radio-row">' +
      '<label class="mm-radio"><input type="radio" name="opType" value="other_ai"' + (p.kind !== 'other_real' ? ' checked' : '') + '><span>AI 角色（语音通话里的 AI 伙伴）</span></label>' +
      '<label class="mm-radio"><input type="radio" name="opType" value="other_real"' + (p.kind === 'other_real' ? ' checked' : '') + '><span>真人（现实中的对方）</span></label></div></div>';
    h += '<div class="mm-field"><label for="opRelation">关系 <span class="mm-optional">（可不填）</span></label><input id="opRelation" class="mm-input" type="text" maxlength="20" placeholder="例如：朋友 / 家人 / 伴侣 / 角色 / 同事" value="' + esc(p.relation || '') + '"></div>';
    h += '<div class="mm-field"><label class="mm-check mm-consent"><input id="opConsent" type="checkbox"' + (consentChecked ? ' checked' : '') + '><span>' + esc(window.Persona ? Persona.CONSENT_TEXT : '我确认有权使用该对象信息；仅用于本机私人记录，不公开传播。') + '</span></label>' +
      '<div class="mm-hint">保存时必须勾选；系统将记录授权时间与文本版本留痕（当前版本 ' + esc(window.VoiceConst.CONSENT_TEXT_VER) + '）。可随时撤销授权；撤销后该人物记忆与声音不参与注入/使用。</div></div>';
    h += '<div class="mm-private-row">可见性：仅本机私有（is_public 恒为 0，不提供公开分享）</div>';
    h += '<button type="button" class="mm-btn primary block" data-oaction="save">' + (isNew ? '保存人物' : '保存修改') + '</button>';
    h += '</div>';
    return h;
  }

  function renderSharedHtml() {
    var list = state.shared || [];
    if (!list.length) {
      return '<div class="mm-empty">暂无共同经历。<br>P1 阶段将支持在我的或别人的记录中双向建立共同经历（底层 entry_persona_link 已预留，一条主记录不复制两份）；当前不会自动生成共同经历。</div>';
    }
    return '<div class="mm-shared-list">' + list.map(function (x) {
      var r = x.record || {};
      var isLife = x.type === 'life_entry';
      var title = isLife ? r.title : '记忆';
      var body = isLife ? (r.content || '') : (r.content || '');
      var date = isLife ? (r.entry_type === 'countdown' ? r.target_date : r.occurred_at) : r.occurred_at;
      return '<div class="mm-memory-card"><div class="mm-memory-meta-top"><span class="mm-badge">共同经历 · ' + (isLife ? '时间表' : '记忆') + '</span>' +
        '<span class="mm-memory-date">' + esc(fmtDate(date)) + '</span></div>' +
        '<div class="mm-shared-title">' + esc(title) + '</div>' +
        (body ? '<div class="mm-memory-content">' + esc(body) + '</div>' : '') +
        (r.detached_note ? '<div class="mm-note-line">备注：' + esc(r.detached_note) + '</div>' : '') +
        '<div class="mm-memory-actions"><span class="mm-mini-note">主记录仅一份，归属于「我」</span><span class="mm-spacer"></span>' +
        '<button type="button" class="mm-btn tiny danger" data-oaction="unlink-shared" data-type="' + esc(x.type) + '" data-id="' + esc(r.id) + '">解除关联</button></div>' +
        '</div>';
    }).join('') + '</div>';
  }

  function renderVoiceHtml() {
    return '<div class="mm-note">声音档案支持录制/上传克隆、从已有克隆导入、状态机（克隆中/已就绪/失败）、试听、绑定与删除。克隆失败或未绑定时，对话/通话会自动降级到默认音色或文字，不阻塞主流程。</div><div id="otherVoiceProfiles"></div>';
  }

  function renderProfileHtml() {
    var p = state.persona;
    var ok = p.consent_confirmed === 1;
    var c = state.counts || { life: 0, mem: 0 };
    var h = '<div class="mm-subhead"><button type="button" class="mm-back" data-oaction="back">‹ 返回</button>' +
      '<div class="mm-subhead-title">人物档案</div><div class="mm-subhead-actions"></div></div>';
    h += '<div class="mm-profile-card">' +
      '<div class="mm-profile-top"><div class="mm-avatar big' + (p.kind === 'other_real' ? ' real' : '') + '">' + esc(Array.from(p.display_name || '?')[0] || '?') + '</div>' +
      '<div class="mm-profile-main"><div class="mm-profile-name">' + esc(p.display_name) + '</div>' +
      '<div class="mm-person-meta"><span class="mm-badge ' + (p.kind === 'other_real' ? 'real' : 'ai') + '">' + (p.kind === 'other_real' ? '真人' : 'AI 角色') + '</span>' +
      (p.relation ? '<span class="mm-relation">' + esc(p.relation) + '</span>' : '') + '</div></div></div>' +
      '<div class="mm-consent-line ' + (ok ? 'ok' : 'bad') + '">' +
      (ok ? ('已确认授权（留痕：' + esc(String(p.consent_at || p.created_at || '').slice(0, 10)) + ' · 版本 ' + esc(p.consent_text_ver || '—') + '）')
          : '授权已撤销：该人物的记忆/时间表/声音不参与任何注入与使用，既有数据不会自动删除') + '</div>' +
      '<div class="mm-profile-note" id="opProfileNote">仅本机私有（is_public=0） · ' + c.life + ' 条时间表 · ' + c.mem + ' 条记忆 · ' + (state.sharedCount || 0) + ' 条共同经历</div>' +
      '</div>';
    h += '<div class="mm-profile-actions">' +
      '<button type="button" class="mm-btn tiny ghost" data-oaction="edit">编辑</button>' +
      (ok ? '<button type="button" class="mm-btn tiny ghost" data-oaction="revoke">撤销授权</button>' : '') +
      '<button type="button" class="mm-btn tiny danger" data-oaction="delete">删除人物及全部记忆</button></div>';
    if (!ok) h += '<div class="mm-warn-box">授权已撤销：可以编辑并重新勾选授权恢复（将记录新的授权时间与版本），或删除该人物及全部记忆。</div>';
    h += '<div class="lm-segbar mm-tabs" role="tablist">' +
      ['timeline:时间表', 'memories:记忆', 'shared:共同经历', 'voice:声音'].map(function (x) {
        var k = x.split(':')[0], lab = x.split(':')[1];
        return '<button type="button" class="lm-seg' + (ui.tab === k ? ' active' : '') + '" data-oaction="tab" data-tab="' + k + '">' + lab + '</button>';
      }).join('') + '</div>';
    h += '<div id="otherProfilePane" class="other-profile-pane">';
    if (ui.tab === 'shared') h += renderSharedHtml();
    else if (ui.tab === 'voice') h += renderVoiceHtml();
    else h += '<div class="mm-empty">加载中…</div>';
    h += '</div>';
    return h;
  }

  function renderDeleteModalHtml() {
    var p = state.persona || {};
    return '<div class="vm2-overlay op-delete" data-oaction="modal-bg"><div class="vm2-dialog" role="dialog" aria-modal="true">' +
      '<h3>删除人物及全部记忆？</h3>' +
      '<p>将物理删除「' + esc(p.display_name || '') + '」的人物档案、独立时间表、全部记忆、声音档案与待确认队列记录，并写入删除审计；无法恢复。</p>' +
      '<label class="v2-check-row"><input type="checkbox" id="opDeleteShared"><span>连同与 TA 的共同经历一起删除（会删除我的侧主记录；不勾选则保留我的侧主记录并解除关联，不自动生成备注）</span></label>' +
      '<div class="vm2-dialog-actions"><button type="button" class="vm2-btn ghost" data-oaction="delete-cancel">取消</button>' +
      '<button type="button" class="vm2-btn danger" data-oaction="delete-confirm">删除</button></div></div></div>';
  }

  async function render() {
    if (!root) root = document.getElementById('othersApp');
    if (!root) return;
    var token = ++renderSeq;
    try {
      state.fmt = (await VoiceDB.getPreferences()).timeFormat || 'ymd';
      if (ui.screen === 'home') {
        var others = await Persona.listOthers();
        var counts = {};
        await Promise.all(others.map(async function (p) {
          var mem = await VoiceDB.listMemoryItemsForPersona(p.id);
          var life = await VoiceDB.listLifeEntriesForPersona(p.id);
          var vps = await VoiceDB.listVoiceProfiles(p.id);
          counts[p.id] = { mem: mem.length, life: life.length, voiceReady: (vps || []).filter(function (v) { return v.status === 'ready' && v.provider_voice_id; }).length };
        }));
        var uns = await VoiceDB.listUnassignedMemories();
        if (token !== renderSeq) return;
        state.personas = others; state.counts = counts; state.unassignedCount = uns.length; state.persona = null;
        root.innerHTML = '<div class="mm-module mm-p0">' + renderHomeHtml() + '</div>';
      } else if (ui.screen === 'edit') {
        var editing = null;
        if (ui.id) {
          editing = await VoiceDB.getPersona(ui.id);
          if (!editing || editing.kind === 'self') { go(''); return; }
        }
        if (token !== renderSeq) return;
        state.persona = editing;
        root.innerHTML = '<div class="mm-module mm-p0">' + renderPersonEditHtml() + '</div>';
      } else if (ui.screen === 'unassigned') {
        if (token !== renderSeq) return;
        root.innerHTML = '<div class="mm-module mm-p0"><div class="mm-subhead"><button type="button" class="mm-back" data-oaction="back">‹ 返回</button>' +
          '<div class="mm-subhead-title">未归属记忆</div><div class="mm-subhead-actions"></div></div>' +
          '<div id="othersUnassignedMount"></div></div>';
        var mountEl = document.getElementById('othersUnassignedMount');
        if (mountEl) {
          try { await MemoryModule.mount(mountEl, { mode: 'unassigned', embedded: true }); }
          catch (e) { mountEl.innerHTML = '<div class="mm-empty">未归属记忆加载失败</div>'; }
        }
      } else if (ui.screen === 'profile') {
        var p = await VoiceDB.getPersona(ui.id);
        if (!p || p.kind === 'self') { go(''); return; }
        var mem2 = await VoiceDB.listMemoryItemsForPersona(p.id);
        var life2 = await VoiceDB.listLifeEntriesForPersona(p.id);
        var allShared = await VoiceDB.listSharedForPersona(p.id);
        state.sharedCount = (allShared || []).length;
        state.persona = p; state.counts = { mem: mem2.length, life: life2.length };
        if (ui.tab === 'shared') state.shared = allShared;
        if (ui.tab === 'voice') state.voiceProfiles = await VoiceDB.listVoiceProfiles(p.id);
        if (token !== renderSeq) return;
        root.innerHTML = '<div class="mm-module mm-p0">' + renderProfileHtml() + '</div>';
        if (ui.deleteModal) root.insertAdjacentHTML('beforeend', renderDeleteModalHtml());
        var pane = document.getElementById('otherProfilePane');
        if (pane && ui.tab === 'timeline') {
          try { await LifeModule.mount(pane, { ownerPersonaId: p.id, scope: 'other', theme: 'normal' }); }
          catch (e) { pane.innerHTML = '<div class="mm-empty">时间表加载失败，请重试</div>'; }
        } else if (pane && ui.tab === 'memories') {
          try { await MemoryModule.mount(pane, { ownerPersonaId: p.id, scope: 'other' }); }
          catch (e) { pane.innerHTML = '<div class="mm-empty">记忆加载失败，请重试</div>'; }
        } else if (ui.tab === 'voice') {
          var vpMount = document.getElementById('otherVoiceProfiles');
          if (vpMount && window.VoiceProfiles) {
            try { await VoiceProfiles.mount(vpMount, { personaId: p.id, scope: 'other' }); }
            catch (e) { vpMount.innerHTML = '<div class="mm-empty">声音档案加载失败，请重试</div>'; }
          }
        }
      }
    } catch (err) {
      if (token !== renderSeq) return;
      if (root) root.innerHTML = '<div class="mm-module mm-p0"><div class="mm-empty">加载失败：' + esc((err && err.message) || err) + '</div></div>';
    }
  }

  async function show(path) {
    var r = parsePath(path);
    ui.screen = r.screen; ui.id = r.id || null; ui.tab = r.tab || 'timeline'; ui.deleteModal = false;
    goCurrentEnsureHash(path);
    await render();
  }
  function goCurrentEnsureHash(path) {
    // 让地址栏与当前页一致（hash 路由刷新/返回可恢复），不触发多余重定向
    try {
      var target = '#/others' + (path || '');
      if (location.hash !== target) {
        // 使用 replaceState 避免产生额外历史记录；若 file:// 受限则忽略
        if (window.history && history.replaceState) history.replaceState(null, '', target);
      }
    } catch (e) {}
  }

  async function savePersonFromForm(btn) {
    var nameEl = root.querySelector('#opName');
    var relEl = root.querySelector('#opRelation');
    var conEl = root.querySelector('#opConsent');
    var typeEl = root.querySelector('input[name="opType"]:checked');
    var name = nameEl ? nameEl.value.trim() : '';
    var rel = relEl ? relEl.value.trim() : '';
    var consent = !!(conEl && conEl.checked);
    var kind = typeEl ? typeEl.value : 'other_ai';
    if (!name) { VoiceUI.toast('请填写人物名称', 'error'); return; }
    if (!consent) { VoiceUI.toast('涉及他人信息，必须先勾选授权确认并留痕', 'error'); return; }
    try {
      if (btn) btn.disabled = true;
      var saved = await Persona.save({ id: ui.id || undefined, kind: kind, display_name: name, relation: rel, consent_confirmed: consent });
      try { if (window.VoiceSession && VoiceSession.refreshTarget) await VoiceSession.refreshTarget(); } catch (e) {}
      VoiceUI.toast(ui.id ? '已保存修改' : '人物已创建', 'ok');
      go('/' + encodeURIComponent(saved.id) + '/timeline');
    } catch (err) {
      if (btn) btn.disabled = false;
      VoiceUI.toast('保存失败：' + ((err && err.message) || err), 'error');
    }
  }

  async function onRootClick(e) {
    var el = e.target.closest ? e.target.closest('[data-oaction]') : null;
    if (!el) return;
    var action = el.getAttribute('data-oaction');
    if (action === 'new') { go('/new'); return; }
    if (action === 'open') { go('/' + encodeURIComponent(el.getAttribute('data-id'))); return; }
    if (action === 'unassigned') { go('/unassigned'); return; }
    if (action === 'back') {
      if (ui.screen === 'edit') { if (ui.id) go('/' + encodeURIComponent(ui.id) + '/timeline'); else go(''); }
      else go('');
      return;
    }
    if (action === 'save') { await savePersonFromForm(el); return; }
    if (action === 'edit') { go('/' + encodeURIComponent(ui.id) + '/edit'); return; }
    if (action === 'tab') { go('/' + encodeURIComponent(ui.id) + '/' + el.getAttribute('data-tab')); return; }
    if (action === 'revoke') {
      var ok = await VoiceUI.confirm({
        title: '撤销授权？',
        message: '撤销后，该人物的记忆、时间表与声音不会参与任何注入与使用（既有数据不会自动删除）；可随时重新编辑勾选授权恢复，或删除该人物。确定撤销？',
        okText: '撤销授权'
      });
      if (!ok) return;
      try {
        await Persona.revoke(ui.id);
        try { if (window.VoiceSession && VoiceSession.onPersonaChanged) await VoiceSession.onPersonaChanged(ui.id); } catch (e) {}
        VoiceUI.toast('已撤销授权', 'ok');
        await render();
      }
      catch (err) { VoiceUI.toast('撤销失败：' + ((err && err.message) || err), 'error'); }
      return;
    }
    if (action === 'unlink-shared') {
      var type = el.getAttribute('data-type');
      var recId = el.getAttribute('data-id');
      var ok = await VoiceUI.confirm({
        title: '解除共同经历关联？',
        message: '只从当前人物档案中解除关联；主记录仍保留在「我」中，不自动生成备注。',
        okText: '解除关联'
      });
      if (!ok) return;
      try {
        await VoiceDB.removeSharedLink(type, recId, ui.id);
        try { await VoiceDB.logDeletion('shared_unlink', recId); } catch (e) {}
        VoiceUI.toast('已解除关联，我的侧记录仍保留', 'ok');
        await render();
        try { document.dispatchEvent(new CustomEvent('vm2-data-changed', { detail: { ownerPersonaId: ui.id } })); } catch (e) {}
        var sp = await VoiceDB.getSelfPersona();
        if (sp) { try { document.dispatchEvent(new CustomEvent('vm2-data-changed', { detail: { ownerPersonaId: sp.id } })); } catch (e2) {} }
      } catch (err) {
        VoiceUI.toast('解除失败：' + ((err && err.message) || err), 'error');
      }
      return;
    }
    if (action === 'delete') {
      if (ui.deleteModal) return;
      ui.deleteModal = true;
      root.insertAdjacentHTML('beforeend', renderDeleteModalHtml());
      return;
    }
    if (action === 'delete-cancel') {
      ui.deleteModal = false;
      var m = root.querySelector('.op-delete'); if (m && m.parentNode) m.parentNode.removeChild(m);
      return;
    }
    if (action === 'modal-bg') {
      if (e.target === el) {
        ui.deleteModal = false;
        var m2 = root.querySelector('.op-delete'); if (m2 && m2.parentNode) m2.parentNode.removeChild(m2);
      }
      return;
    }
    if (action === 'delete-confirm') {
      var chk = root.querySelector('#opDeleteShared');
      var deleteShared = !!(chk && chk.checked);
      try {
        el.disabled = true;
        await VoiceDB.deletePersonaCascade(ui.id, { deleteShared: deleteShared });
        try { if (window.VoiceSession && VoiceSession.onPersonaChanged) await VoiceSession.onPersonaChanged(ui.id); } catch (e) {}
        ui.deleteModal = false;
        VoiceUI.toast('已删除人物及全部记忆，并写入删除审计', 'ok');
        var m3 = root.querySelector('.op-delete'); if (m3 && m3.parentNode) m3.parentNode.removeChild(m3);
        go('');
      } catch (err) {
        el.disabled = false;
        VoiceUI.toast('删除失败：' + ((err && err.message) || err), 'error');
      }
    }
  }

  async function refreshProfileCounts() {
    if (ui.screen !== 'profile' || !ui.id) return;
    try {
      var mem = await VoiceDB.listMemoryItemsForPersona(ui.id);
      var life = await VoiceDB.listLifeEntriesForPersona(ui.id);
      var shared = await VoiceDB.listSharedForPersona(ui.id);
      state.sharedCount = (shared || []).length;
      state.counts = { mem: mem.length, life: life.length };
      var el = document.getElementById('opProfileNote');
      if (el) el.textContent = '仅本机私有（is_public=0） · ' + life.length + ' 条时间表 · ' + mem.length + ' 条记忆 · ' + state.sharedCount + ' 条共同经历';
    } catch (e) {}
  }
  function init() {
    root = document.getElementById('othersApp');
    if (!root || bound) return;
    bound = true;
    root.addEventListener('click', function (e) { void onRootClick(e); });
    document.addEventListener('vm2-data-changed', function (e) {
      var d = e && e.detail; if (!d) return;
      if (ui.screen === 'profile' && ui.id && d.ownerPersonaId === ui.id) void refreshProfileCounts();
    });
  }
  async function refresh() { await render(); }
  window.OthersPage = { init: init, show: show, refresh: refresh };
})();
