/* 声伴 VoiceMate · 记忆模块（P0，基于 v2 数据层）
 * 支持：我的记忆（owner=self）、别人的记忆（owner=persona）、未归属池（owner=NULL，手动指定归属/删除）。
 * 手动录入为主；自动抽取待确认队列属 P3，本版不提供自动抽取入口。
 * 默认私有、仅保存在本机；未归属记忆不参与任何注入。
 */
(function () {
  'use strict';
  if (window.MemoryModule) return;

  var root = null;
  var mountSeq = 0;
  var pendingListenerBound = false;
  var ui = {
    ownerPersonaId: '', scope: 'self', mode: 'owner',
    modal: null, bound: false, embedded: false
  };
  var state = {
    owner: null, self: null, selfId: '', personas: [], memories: [], fmt: 'ymd', loading: false,
    shareMap: {}, pending: []
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function todayStr() { return TimeFmt.todayStr(); }
  function fmtDate(s) { return TimeFmt.formatDate(s, state.fmt || 'ymd', todayStr()); }
  function toast(msg, kind) { VoiceUI.toast(msg, kind); }
  function uid(prefix) { return VoiceDB.uid(prefix || 'm_'); }
  function emitDataChanged(ownerId) {
    try { document.dispatchEvent(new CustomEvent('vm2-data-changed', { detail: { type: 'memory', ownerPersonaId: ownerId === undefined ? (ui.mode === 'unassigned' ? null : ui.ownerPersonaId) : ownerId, scope: ui.scope } })); } catch (e) {}
  }
  function sourceLabel(s) { return s === 'extracted' ? '自动提取（已确认）' : s === 'imported' ? '导入' : '手动录入'; }
  function parseYMD(s) { return TimeFmt.parseYMD(s); }

  async function reload() {
    state.fmt = (await VoiceDB.getPreferences()).timeFormat || 'ymd';
    state.self = await VoiceDB.getSelfPersona();
    state.selfId = state.self ? state.self.id : '';
    state.personas = await VoiceDB.listPersonas();
    if (ui.mode === 'unassigned') {
      state.owner = null;
      state.memories = await VoiceDB.listUnassignedMemories();
    } else {
      state.owner = await VoiceDB.getPersona(ui.ownerPersonaId);
      state.memories = state.owner ? (ui.scope === 'self' ? await VoiceDB.listOwnedMemoryItems(ui.ownerPersonaId) : await VoiceDB.listMemoryItemsForPersona(ui.ownerPersonaId)) : [];
    }
    try {
      state.pending = await VoiceDB.listExtractionPending(ui.mode === 'unassigned' ? null : ui.ownerPersonaId);
    } catch (e) { state.pending = []; }
    state.shareMap = {};
    for (var i = 0; i < (state.memories || []).length; i++) {
      var lks = await VoiceDB.listLinksForTarget('memory_item', state.memories[i].id);
      state.shareMap[state.memories[i].id] = (lks || []).filter(function (l) { return l.role === 'participant'; }).map(function (l) { return l.persona_id; });
    }
    state.memories.sort(function (a, b) {
      if (b.importance !== a.importance) return b.importance - a.importance;
      if (a.occurred_at !== b.occurred_at) return a.occurred_at < b.occurred_at ? 1 : -1;
      return String(b.created_at).localeCompare(String(a.created_at));
    });
  }

  function memoryCard(m, opts) {
    opts = opts || {};
    var stars = '';
    for (var i = 1; i <= 5; i++) stars += '<span class="mm-star' + (i <= m.importance ? ' on' : '') + '">★</span>';
    var sharedMineInOther = ui.scope === 'other' && ui.mode === 'owner' && m.owner_persona_id && m.owner_persona_id === state.selfId;
    var badges = '';
    if (m.is_shared) badges += '<span class="mm-source shared">共同经历</span>';
    if (sharedMineInOther) badges += '<span class="mm-source shared">来自我的</span>';
    if (m.detached_note) badges += '<span class="mm-source note">备注</span>';
    return '<div class="mm-memory-card" data-memory-id="' + esc(m.id) + '">' +
      '<div class="mm-memory-meta-top"><span class="mm-memory-date">' + esc(fmtDate(m.occurred_at)) + '</span>' +
      '<span class="mm-source' + (m.source === 'extracted' ? ' ext' : '') + '">' + esc(sourceLabel(m.source)) + '</span>' + badges + '</div>' +
      '<div class="mm-memory-content">' + esc(m.content) + '</div>' +
      (m.detached_note ? '<div class="mm-note-line">备注：' + esc(m.detached_note) + '</div>' : '') +
      '<div class="mm-memory-meta"><span class="mm-importance" title="重要度">' + stars + '</span></div>' +
      '<div class="mm-memory-actions">' +
      (opts.showAssign ? '<button type="button" class="mm-btn tiny primary" data-action="assign-memory" data-id="' + esc(m.id) + '">归属到人物</button>' : '') +
      '<button type="button" class="mm-btn tiny ghost" data-action="edit-memory" data-id="' + esc(m.id) + '">编辑</button>' +
      '<button type="button" class="mm-btn tiny danger" data-action="delete-memory" data-id="' + esc(m.id) + '">' + (sharedMineInOther ? '解除关联' : '删除') + '</button></div></div>';
  }

  function ownerOptionsHtml(selectedId, includeUnassigned) {
    var h = includeUnassigned ? '<option value=""' + (!selectedId ? ' selected' : '') + '>保持未归属（不猜归属）</option>' : '';
    state.personas.forEach(function (p) {
      var ok = p.kind === 'self' || p.consent_confirmed === 1;
      var label = p.kind === 'self' ? '我的分身' : (p.display_name + (p.kind === 'other_real' ? '（真人）' : '（AI）') + (ok ? '' : ' · 授权已撤销'));
      h += '<option value="' + esc(p.id) + '"' + (selectedId === p.id ? ' selected' : '') + (ok ? '' : ' disabled') + '>' + esc(label) + '</option>';
    });
    return h;
  }
  function renderPendingSection() {
    var list = state.pending || [];
    var h = '<div class="mm-pending-box">';
    h += '<div class="mm-pending-head"><div><h4>待确认抽取 <span class="mm-pending-count">' + list.length + '</span></h4>' +
      '<p class="mm-hint">来自对话自动抽取；只保留高置信且有原话依据的候选，确认前不会写入记忆，也不会参与注入。归属不确定的保持未归属，不猜。</p></div>' +
      '<button type="button" class="mm-btn tiny ghost" data-action="scan-pending">扫描最近对话</button></div>';
    if (list.length) {
      h += '<div class="mm-pending-list">' + list.map(function (p) {
        var selectId = 'mmPendingOwner_' + p.id;
        var selected = p.owner_persona_id || '';
        return '<div class="mm-pending-card"><div class="mm-memory-meta-top">' +
          '<span class="mm-source ext">自动抽取候选</span>' +
          '<span>置信度 ' + Math.round((Number(p.confidence) || 0) * 100) + '%</span>' +
          '<span class="mm-mini-note">' + esc(fmtDate(p.occurred_at || todayStr())) + '</span></div>' +
          '<div class="mm-memory-content">' + esc(p.content) + '</div>' +
          '<div class="mm-pending-quote">原文依据：' + esc(p.quote || '') + '</div>' +
          '<div class="mm-pending-actions"><select class="mm-input" id="' + selectId + '" aria-label="归属人物">' + ownerOptionsHtml(selected, ui.mode === 'unassigned') + '</select>' +
          '<button type="button" class="mm-btn tiny primary" data-action="confirm-pending" data-id="' + esc(p.id) + '" data-select="' + selectId + '">确认入库</button>' +
          '<button type="button" class="mm-btn tiny danger" data-action="reject-pending" data-id="' + esc(p.id) + '">拒绝</button></div></div>';
      }).join('') + '</div>';
    } else {
      h += '<div class="mm-hint mm-pending-empty">暂无待确认候选。自动扫描只在高置信且有原文依据时加入，并遵守频率限制；也可以点击「扫描最近对话」立即扫描当前对话对象。</div>';
    }
    h += '</div>';
    return h;
  }

  function renderOwnerPanel() {
    var isSelf = ui.scope === 'self';
    var owner = state.owner;
    if (!owner) {
      if (isSelf) return '<div class="mm-empty">我的分身尚未创建，请稍后重试。</div>';
      return '<div class="mm-empty">人物不存在或已删除。</div>';
    }
    var revoked = !isSelf && owner.consent_confirmed !== 1;
    var h = '<div class="mm-panel">';
    h += '<div class="mm-panel-head"><div><h3>' + (isSelf ? '我的记忆' : '关于「' + esc(owner.display_name) + '」的记忆') + '</h3>' +
      '<p class="mm-hint">仅本机私有 · 手动录入与确认入库 · 未归属记忆不注入 · 涉及他人信息须已授权</p></div>' +
      '<button type="button" class="mm-btn tiny primary" data-action="new-memory"' + (revoked ? ' disabled' : '') + '>＋ 添加记忆</button></div>';
    if (revoked) {
      h += '<div class="mm-warn-box">该人物授权已撤销：不能新增或归属记忆，既有记忆不会参与任何注入，也不会自动删除。可重新授权或删除该人物。</div>';
    }
    h += renderPendingSection();
    if (state.memories.length) {
      h += '<div class="mm-memory-list">' + state.memories.map(function (m) { return memoryCard(m); }).join('') + '</div>';
    } else {
      h += '<div class="mm-empty">还没有记录' + (isSelf ? '我的' : '关于这位人物的') + '记忆。只记录你明确知道、或对方明确说过的事，不要写猜测。' +
        '<br><span class="mm-mini-note">对话中自动抽取的候选会先进入待确认队列，不会直接写入记忆。</span></div>';
    }
    h += '</div>';
    return h;
  }

  function renderUnassignedPanel() {
    var h = '<div class="mm-panel">';
    h += '<div class="mm-panel-head"><div>' + (ui.embedded ? '' : '<h3>未归属记忆</h3>') +
      '<p class="mm-hint">无法确定属于谁、或从抽取队列中未确认归属的记忆。未归属记忆不参与任何注入，不会自动猜测归属。</p></div>' +
      '<button type="button" class="mm-btn tiny ghost" data-action="new-memory">＋ 添加未归属记忆</button></div>';
    h += renderPendingSection();
    if (state.memories.length) {
      h += '<div class="mm-memory-list">' + state.memories.map(function (m) { return memoryCard(m, { showAssign: true }); }).join('') + '</div>';
    } else {
      h += '<div class="mm-empty">目前没有未归属的记忆。无法判断归属的内容会先进入这里，由你手动指定或删除；不会自动归到某个人物。</div>';
    }
    h += '</div>';
    return h;
  }

  function renderShareField(d) {
    var h = '';
    if (ui.scope === 'self') {
      var others = state.personas.filter(function (x) { return x.kind !== 'self'; });
      var linked = (d && d.shareIds) || [];
      h += '<div class="mm-field"><label>共同经历 <span class="mm-optional">（可选，勾选与谁一起经历）</span></label>';
      if (!others.length) {
        h += '<div class="mm-hint">还没有「别人」人物档案；添加并授权后可勾选一起经历。</div>';
      } else {
        h += '<div class="lm-share-pick">' + others.map(function (op) {
          var authed = op.consent_confirmed === 1;
          var checked = linked.indexOf(op.id) >= 0;
          return '<label class="lm-check"><input type="checkbox" name="mmShare" value="' + esc(op.id) + '"' + (checked ? ' checked' : '') + (!authed && !checked ? ' disabled' : '') + '><span>' + esc(op.display_name) + '（' + (op.kind === 'other_real' ? '真人' : 'AI') + (authed ? '' : ' · 授权已撤销') + '）</span></label>';
        }).join('') + '</div>';
      }
      h += '<div class="mm-hint">共同经历只保存一条主记录（在我的名下），双方看到同一条；不自动生成备注，不复制两份。</div></div>';
    } else {
      var blocked = ui.owner && ui.owner.consent_confirmed !== 1 && !(d && d.shareMine);
      h += '<div class="mm-field"><label class="lm-check"><input type="checkbox" id="mmShareMine"' + ((d && d.shareMine) ? ' checked' : '') + (blocked ? ' disabled' : '') + '><span>同时记入我的（共同经历）</span></label>' +
        '<div class="mm-hint">勾选后主记录保存在「我」名下并关联到当前人物，两边看到同一条；取消勾选或删除只解除关联，保留我的侧记录，不自动生成备注。' + (blocked ? ' 当前人物授权已撤销，不能新增关联。' : '') + '</div></div>';
    }
    return h;
  }

  function renderModal() {
    var m = ui.modal; if (!m) return '';
    var h = '<div class="mm-overlay" data-action="overlay"><div class="mm-sheet" role="dialog" aria-modal="true">';
    if (m.mode === 'assign') {
      var p = m.memory || {};
      var opts = '<option value="">请选择人物（必须已授权）</option>';
      state.personas.filter(function (x) { return x.kind !== 'self' && x.consent_confirmed === 1; }).forEach(function (x) {
        opts += '<option value="' + esc(x.id) + '">' + esc(x.display_name) + (x.kind === 'other_real' ? '（真人）' : '（AI）') + '</option>';
      });
      h += '<h3>归属到人物</h3><div class="mm-memory-preview">' + esc(p.content || '') + '</div>' +
        '<div class="mm-field"><label for="mmAssignPerson">归属人物（仅列出已授权人物）</label><select id="mmAssignPerson" class="mm-input">' + opts + '</select></div>' +
        '<div class="mm-hint">归属后记忆会进入所选人物的档案，参与后续（P3）注入；不会复制。未选择则保持未归属。</div>' +
        '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-action="modal-cancel">取消</button>' +
        '<button type="button" class="mm-btn tiny primary" data-action="assign-save" data-id="' + esc(m.id) + '">保存</button></div>';
    } else {
      var d = m.draft || {};
      var impOpts = '';
      for (var i = 1; i <= 5; i++) impOpts += '<option value="' + i + '"' + (i === (d.importance || 3) ? ' selected' : '') + '>' + i + (i === 5 ? ' · 很重要' : i === 1 ? ' · 不太重要' : '') + '</option>';
      h += '<h3>' + (m.mode === 'edit' ? '编辑记忆' : '添加记忆') + '</h3>' +
        '<div class="mm-field"><label for="mmMemContent">记忆内容</label><textarea id="mmMemContent" class="mm-textarea" rows="3" maxlength="800" placeholder="只记录你明确知道、或对方明确说过的事；不要写猜测或未确认的推断。">' + esc(d.content || '') + '</textarea></div>' +
        '<div class="mm-field-row"><div class="mm-field"><label for="mmMemDate">发生 / 相关日期</label><input id="mmMemDate" class="mm-input" type="date" value="' + esc(d.occurred_at || todayStr()) + '"></div>' +
        '<div class="mm-field"><label for="mmMemImp">重要度</label><select id="mmMemImp" class="mm-input">' + impOpts + '</select></div></div>' +
        (ui.mode === 'owner' ? renderShareField(d) : '') +
        '<div class="mm-hint">' + (m.mode === 'edit' ? '保留原归属/来源；修改仅保存本机。' : (ui.mode === 'unassigned' ? '先保存为未归属记忆，不指向任何人；之后可在未归属池中指定人物。' : '保存为当前人物的独立记忆，来源标记为「手动录入」。')) + '</div>' +
        '<div class="mm-hint">可见性：仅本机私有</div>' +
        '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-action="modal-cancel">取消</button>' +
        '<button type="button" class="mm-btn tiny primary" data-action="memory-save">保存</button></div>';
    }
    h += '</div></div>';
    return h;
  }

  function render() {
    if (!root) return;
    var body = ui.mode === 'unassigned' ? renderUnassignedPanel() : renderOwnerPanel();
    root.innerHTML = '<div class="mm-module mm-p0">' + body + '</div>' + renderModal();
  }

  function openNewMemory() {
    if (ui.mode !== 'unassigned' && ui.owner && ui.scope !== 'self' && ui.owner.consent_confirmed !== 1) {
      toast('该人物授权已撤销，不能新增记忆', 'error'); return;
    }
    ui.modal = { mode: 'new', draft: { content: '', occurred_at: todayStr(), importance: 3, shareIds: [], shareMine: false } };
    render();
    setTimeout(function () { var t = root && root.querySelector('#mmMemContent'); if (t) try { t.focus(); } catch (e) {} }, 30);
  }
  function openEditMemory(id) {
    var m = state.memories.filter(function (x) { return x.id === id; })[0]; if (!m) return;
    ui.modal = { mode: 'edit', id: id, draft: {
      content: m.content, occurred_at: m.occurred_at, importance: m.importance,
      shareIds: (state.shareMap[m.id] || []).slice(),
      shareMine: !!state.selfId && m.owner_persona_id === state.selfId
    } };
    render();
  }
  function openAssignMemory(id) {
    var m = state.memories.filter(function (x) { return x.id === id; })[0]; if (!m) return;
    var available = state.personas.filter(function (x) { return x.kind !== 'self' && x.consent_confirmed === 1; });
    if (!available.length) { toast('还没有已授权的人物，请先在「别人」中创建并勾选授权', 'error'); return; }
    ui.modal = { mode: 'assign', id: id, memory: m };
    render();
  }
  async function saveMemoryForm() {
    var modal = ui.modal; if (!modal || modal.mode === 'assign') return;
    var contentEl = root.querySelector('#mmMemContent');
    var dateEl = root.querySelector('#mmMemDate');
    var impEl = root.querySelector('#mmMemImp');
    var content = contentEl ? contentEl.value.trim() : '';
    var date = dateEl ? dateEl.value : '';
    var imp = parseInt(impEl ? impEl.value : 3, 10); if (!(imp >= 1 && imp <= 5)) imp = 3;
    if (!content) { toast('请填写记忆内容', 'error'); return; }
    if (!parseYMD(date)) { toast('请选择有效的日期', 'error'); return; }
    var prev = null;
    if (modal.mode === 'edit') {
      prev = state.memories.filter(function (x) { return x.id === modal.id; })[0] || null;
      if (!prev) { toast('记忆不存在', 'error'); ui.modal = null; render(); return; }
    }
    var isOwnerMode = ui.mode === 'owner';
    var isSelf = ui.scope === 'self';
    var wasSharedMain = isOwnerMode && !isSelf && prev && prev.owner_persona_id === state.selfId;
    var shareMine = isOwnerMode && !isSelf && modal.draft && !!modal.draft.shareMine;
    var shareIds = [];
    if (isOwnerMode && isSelf) {
      Array.prototype.forEach.call(root.querySelectorAll('input[name="mmShare"]'), function (inp) { if (inp.checked) shareIds.push(inp.value); });
    } else if (isOwnerMode && !isSelf) {
      var sm = root.querySelector('#mmShareMine');
      if (sm) shareMine = !!sm.checked;
    }
    var ownerId;
    if (!isOwnerMode) ownerId = null;
    else if (isSelf) ownerId = ui.ownerPersonaId;
    else if (shareMine || wasSharedMain) ownerId = state.selfId;
    else ownerId = prev ? prev.owner_persona_id : ui.ownerPersonaId;
    var payload = {
      id: modal.mode === 'edit' ? modal.id : uid('m_'),
      owner_persona_id: ownerId,
      content: content,
      occurred_at: date,
      importance: imp,
      source: prev ? prev.source : 'manual',
      is_shared: prev ? prev.is_shared : false,
      created_at: prev ? prev.created_at : new Date().toISOString()
    };
    try {
      var saved = await VoiceDB.saveMemoryItem(payload);
      if (!isOwnerMode) {
        // 未归属池：保持未归属；无共同经历
      } else if (isSelf) {
        await VoiceDB.syncSharedParticipants('memory_item', saved.id, shareIds);
      } else if (wasSharedMain && !shareMine) {
        await VoiceDB.removeSharedLink('memory_item', saved.id, ui.ownerPersonaId);
        try { await VoiceDB.logDeletion('shared_unlink', saved.id); } catch (e) {}
        ui.modal = null;
        await reload(); render();
        emitDataChanged(ui.ownerPersonaId); emitDataChanged(state.selfId);
        toast('已解除共同经历关联，我的侧记录仍保留', 'ok');
        return;
      } else if (shareMine) {
        var lks = await VoiceDB.listLinksForTarget('memory_item', saved.id);
        var pids = (lks || []).filter(function (l) { return l.role === 'participant'; }).map(function (l) { return l.persona_id; });
        if (pids.indexOf(ui.ownerPersonaId) < 0) pids.push(ui.ownerPersonaId);
        await VoiceDB.syncSharedParticipants('memory_item', saved.id, pids);
      }
      ui.modal = null;
      await reload();
      // 别人侧共享/转换会改变我的侧计数与列表
      if (isOwnerMode && !isSelf) { emitDataChanged(state.selfId); }
      render();
      emitDataChanged(isOwnerMode ? (isSelf ? ui.ownerPersonaId : (shareMine || wasSharedMain ? ui.ownerPersonaId : ownerId)) : null);
      if (isOwnerMode && !isSelf && shareMine) emitDataChanged(state.selfId);
      toast(modal.mode === 'edit' ? '已保存修改' : '已添加记忆', 'ok');
    } catch (err) {
      toast('保存失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function assignMemory() {
    var sel = root.querySelector('#mmAssignPerson');
    var pid = sel ? sel.value : '';
    if (!pid) { toast('请选择一个人物', 'error'); return; }
    try {
      var oldOwner = ui.modal.memory ? ui.modal.memory.owner_persona_id : null;
      await VoiceDB.assignMemoryOwner(ui.modal.id, pid);
      ui.modal = null;
      await reload();
      render();
      emitDataChanged(oldOwner);
      emitDataChanged(pid);
      toast('已归属到人物', 'ok');
    } catch (err) {
      toast('归属失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function deleteMemory(id) {
    var cur = state.memories.filter(function (x) { return x.id === id; })[0] || null;
    var sharedMineInOther = ui.scope === 'other' && ui.mode === 'owner' && cur && cur.owner_persona_id === state.selfId;
    var ok;
    if (sharedMineInOther) {
      ok = await VoiceUI.confirm({ title: '解除共同经历关联？', message: '记忆主档归属于「我」。解除后只从当前人物档案中移除关联，我的侧记录仍保留，不自动生成备注。', okText: '解除关联' });
    } else {
      ok = await VoiceUI.confirm({ title: '删除这条记忆？', message: '将物理删除这条记忆及它的关联，无法恢复。', okText: '删除' });
    }
    if (!ok) return;
    try {
      var delOwner = cur ? cur.owner_persona_id : null;
      if (sharedMineInOther) {
        await VoiceDB.removeSharedLink('memory_item', id, ui.ownerPersonaId);
        try { await VoiceDB.logDeletion('shared_unlink', id); } catch (e) {}
        await reload(); render();
        emitDataChanged(ui.ownerPersonaId); emitDataChanged(state.selfId);
        toast('已解除共同经历关联，我的侧记录仍保留', 'ok');
        return;
      }
      await VoiceDB.deleteMemoryItem(id);
      await reload();
      render();
      emitDataChanged(delOwner);
      if (ui.mode === 'owner') emitDataChanged(state.selfId);
      toast('已删除', 'ok');
    } catch (err) {
      toast('删除失败：' + ((err && err.message) || err), 'error');
    }
  }

  async function confirmPending(id, ownerId) {
    try {
      var rec = await VoiceDB.confirmExtractionPending(id, ownerId);
      await reload(); render();
      emitDataChanged(rec.owner_persona_id || null);
      if (ui.mode === 'owner') emitDataChanged(ui.scope === 'self' ? state.selfId : state.selfId);
      // 若待确认被归属到其他人物/未归属，刷新对应面板的计数
      if (ownerId && ownerId !== ui.ownerPersonaId) emitDataChanged(ownerId);
      toast(rec.owner_persona_id ? '已确认入库' : '已确认，归入未归属记忆', 'ok');
    } catch (err) {
      toast('确认失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function rejectPending(id) {
    var ok = await VoiceUI.confirm({ title: '拒绝这条候选？', message: '将从待确认队列物理删除，不会写入记忆。', okText: '拒绝' });
    if (!ok) return;
    try {
      var cur = (state.pending || []).filter(function (x) { return x.id === id; })[0];
      await VoiceDB.deleteExtractionPending(id);
      await reload(); render();
      emitDataChanged(cur ? (cur.owner_persona_id || null) : undefined);
      toast('已拒绝并删除候选', 'ok');
    } catch (err) { toast('删除失败：' + ((err && err.message) || err), 'error'); }
  }

  function onRootClick(e) {
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    var action = el.dataset.action;
    if (action === 'overlay') { if (e.target === el) { ui.modal = null; render(); } return; }
    if (action === 'new-memory') { openNewMemory(); return; }
    if (action === 'edit-memory') { openEditMemory(el.dataset.id); return; }
    if (action === 'assign-memory') { openAssignMemory(el.dataset.id); return; }
    if (action === 'modal-cancel') { ui.modal = null; render(); return; }
    if (action === 'memory-save') {
      var btn = el; if (btn.disabled) return; btn.disabled = true;
      void saveMemoryForm().then(function () { btn.disabled = false; }, function () { btn.disabled = false; });
      return;
    }
    if (action === 'assign-save') { el.disabled = true; void assignMemory().then(function () { el.disabled = false; }, function () { el.disabled = false; }); return; }
    if (action === 'delete-memory') { void deleteMemory(el.dataset.id); return; }
    if (action === 'scan-pending') {
      if (!window.VoiceExtraction || !VoiceExtraction.scanActive) { toast('自动抽取模块未加载', 'error'); return; }
      el.disabled = true;
      void VoiceExtraction.scanActive().finally(function () { try { el.disabled = false; } catch (e) {} });
      return;
    }
    if (action === 'confirm-pending') {
      var selEl = el.dataset.select ? document.getElementById(el.dataset.select) : (root && root.querySelector('#mmPendingOwner_' + el.dataset.id));
      var chosen = selEl ? selEl.value : '';
      el.disabled = true;
      void confirmPending(el.dataset.id, chosen || null).finally(function () { try { el.disabled = false; } catch (e) {} });
      return;
    }
    if (action === 'reject-pending') { void rejectPending(el.dataset.id); return; }
  }

  async function loadAndRender() {
    var token = ++mountSeq;
    try {
      await reload();
      if (token !== mountSeq) return;
      render();
    } catch (err) {
      if (token !== mountSeq) return;
      if (root) root.innerHTML = '<div class="mm-module mm-p0"><div class="mm-empty">加载失败：' + esc((err && err.message) || err) + '<br><button type="button" class="mm-btn tiny ghost" data-action="retry-load">重试</button></div></div>';
    }
  }
  async function mount(el, opts) {
    opts = opts || {};
    if (el) root = el;
    if (!root) return;
    if (!root.__mmBound) {
      root.addEventListener('click', function (e) {
        var el = e.target.closest ? e.target.closest('[data-action="retry-load"]') : null;
        if (el) { void loadAndRender(); return; }
        onRootClick(e);
      });
      root.__mmBound = true;
    }
    if (!pendingListenerBound) {
      pendingListenerBound = true;
      document.addEventListener('vm2-pending-changed', function () {
        try {
          if (ui.modal) return;
          if (!root || !document.body.contains(root) || root.offsetParent === null) return;
          reload().then(function () { render(); }).catch(function () {});
        } catch (e) {}
      });
    }
    ui.ownerPersonaId = opts.ownerPersonaId || '';
    ui.scope = opts.scope === 'self' ? 'self' : 'other';
    ui.mode = opts.mode === 'unassigned' ? 'unassigned' : 'owner';
    ui.embedded = !!opts.embedded;
    ui.modal = null;
    root.innerHTML = '<div class="mm-module mm-p0"><div class="mm-empty">加载中…</div></div>';
    await loadAndRender();
  }
  async function refresh() {
    if (!root) return;
    if (ui.modal) return;
    try { await reload(); render(); } catch (e) {}
  }
  window.MemoryModule = { mount: mount, refresh: refresh };
})();
