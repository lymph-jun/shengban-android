/*
 * 声伴 VoiceMate · 板块 B：对话记忆（独立模块）
 * 人物档案（AI 角色 / 真人）+ 对话记忆；手动录入为主，自动抽取为辅且须确认；
 * 默认私有、仅保存在本机；语音通话注入为可选增强，失败时静默降级。
 */
(function () {
  'use strict';
  if (window.MemoryModule) return;

  var IS_MOCK = /[?&]mock=1/.test(location.search);
  var LS_KEY = IS_MOCK ? 'voicemate_memory_mock_v1' : 'voicemate_memory_v1';
  var CONF_MIN = 0.6;

  var ui = {
    screen: 'home', personId: null, editId: null, draft: null,
    memoryForm: null, confirm: null, extract: null, init: false
  };
  var state = load();
  var root = null;
  var toastEl = null, toastTimer = null;

  /* ---------------- 基础工具 ---------------- */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function parseYMD(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1) return null;
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return { y: y, m: mo, d: d };
  }
  function utcOf(s) { var p = parseYMD(s); return p ? Date.UTC(p.y, p.m - 1, p.d) : null; }
  function daysBetween(a, b) {
    var ua = utcOf(a), ub = utcOf(b);
    if (ua == null || ub == null) return null;
    return Math.round((ub - ua) / 86400000);
  }
  function fmtCN(s) { var p = parseYMD(s); return p ? (p.y + '年' + p.m + '月' + p.d + '日') : (s || ''); }
  function nowISO() { return new Date().toISOString(); }
  function tsDate(ts) {
    if (!ts) return '';
    var d = new Date(ts); if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function clampImp(v) { v = parseInt(v, 10); if (!(v >= 1 && v <= 5)) v = 3; return v; }
  function normContent(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function normKey(s) { return normContent(s).toLowerCase(); }

  /* ---------------- 存储 ---------------- */
  function normPerson(p) {
    if (!p || typeof p !== 'object') return null;
    var name = String(p.display_name == null ? '' : p.display_name).trim().slice(0, 24);
    if (!name) return null;
    var type = p.person_type === 'real' ? 'real' : 'ai';
    return {
      id: typeof p.id === 'string' && p.id ? p.id : uid(),
      user_id: typeof p.user_id === 'string' && p.user_id ? p.user_id : (state && state.userId ? state.userId : 'local'),
      person_type: type,
      display_name: name,
      relation: String(p.relation == null ? '' : p.relation).trim().slice(0, 20),
      avatar_url: typeof p.avatar_url === 'string' && /^data:image\//.test(p.avatar_url) && p.avatar_url.length < 200000 ? p.avatar_url : '',
      consent_confirmed: !!p.consent_confirmed,
      visibility: 'private',
      created_at: typeof p.created_at === 'string' ? p.created_at : nowISO()
    };
  }
  function normMemory(m) {
    if (!m || typeof m !== 'object') return null;
    var content = normContent(m.content).slice(0, 800);
    if (!content) return null;
    return {
      id: typeof m.id === 'string' && m.id ? m.id : uid(),
      user_id: typeof m.user_id === 'string' && m.user_id ? m.user_id : (state && state.userId ? state.userId : 'local'),
      person_id: typeof m.person_id === 'string' && m.person_id ? m.person_id : null,
      content: content,
      occurred_at: parseYMD(m.occurred_at) ? m.occurred_at : todayStr(),
      importance: clampImp(m.importance),
      source: m.source === 'extracted' ? 'extracted' : 'manual',
      embedding: m.embedding == null ? null : m.embedding,
      created_at: typeof m.created_at === 'string' ? m.created_at : nowISO(),
      updated_at: typeof m.updated_at === 'string' ? m.updated_at : nowISO()
    };
  }
  function load() {
    var st = { version: 1, userId: uid(), people: [], memories: [], meta: { lastCall: {} } };
    try {
      var raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        st.userId = typeof raw.userId === 'string' && raw.userId ? raw.userId : st.userId;
        var seenP = {}, seenM = {};
        if (Array.isArray(raw.people)) {
          raw.people.forEach(function (p) {
            var np = normPerson(p);
            if (np && !seenP[np.id]) { if (!np.user_id || np.user_id === 'local') np.user_id = st.userId; seenP[np.id] = true; st.people.push(np); }
          });
        }
        if (Array.isArray(raw.memories)) {
          raw.memories.forEach(function (m) {
            var nm = normMemory(m);
            if (nm && !seenM[nm.id]) { if (!nm.user_id || nm.user_id === 'local') nm.user_id = st.userId; seenM[nm.id] = true; st.memories.push(nm); }
          });
        }
        if (raw.meta && typeof raw.meta === 'object' && raw.meta.lastCall && typeof raw.meta.lastCall === 'object') {
          Object.keys(raw.meta.lastCall).forEach(function (k) {
            if (typeof raw.meta.lastCall[k] === 'string') st.meta.lastCall[k] = raw.meta.lastCall[k];
          });
        }
      }
    } catch (e) {}
    // 清理指向已不存在人物的记忆归属（改为未归属，不删内容）
    var pids = {};
    st.people.forEach(function (p) { pids[p.id] = true; });
    st.memories.forEach(function (m) { if (m.person_id && !pids[m.person_id]) m.person_id = null; });
    return st;
  }
  function save() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      toast('保存失败：本地存储空间不足或被禁用', 'error');
      return false;
    }
  }

  /* ---------------- 查询辅助 ---------------- */
  function getPerson(id) {
    for (var i = 0; i < state.people.length; i++) if (state.people[i].id === id) return state.people[i];
    return null;
  }
  function memoriesOf(personId) {
    return state.memories.filter(function (m) { return personId ? m.person_id === personId : !m.person_id; });
  }
  function memoryCount(personId) {
    var n = 0;
    state.memories.forEach(function (m) { if (m.person_id === personId) n++; });
    return n;
  }
  function unassignedCount() {
    var n = 0;
    state.memories.forEach(function (m) { if (!m.person_id) n++; });
    return n;
  }

  /* ---------------- 提示 / 确认 ---------------- */
  function toast(msg, kind) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'mm-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = String(msg == null ? '' : msg);
    toastEl.className = 'mm-toast show' + (kind === 'error' ? ' error' : kind === 'ok' ? ' ok' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (toastEl) toastEl.className = 'mm-toast'; }, Math.min(6000, 1900 + String(msg).length * 35));
  }
  function askConfirm(title, message, okText, fn) {
    ui.confirm = { title: title, message: message, okText: okText || '确定', fn: fn };
    render();
  }
  function scrollMemoryTop() {
    try { var view = root ? root.closest('.view') : null; if (view) view.scrollTop = 0; } catch (e) {}
  }

  /* ---------------- 首页 ---------------- */
  function personCard(p) {
    var cnt = memoryCount(p.id);
    var typeLabel = p.person_type === 'ai' ? 'AI 角色' : '真人';
    return '<button type="button" class="mm-person-card" data-action="open-person" data-id="' + esc(p.id) + '">' +
      '<div class="mm-avatar' + (p.person_type === 'real' ? ' real' : '') + '">' + esc(Array.from(p.display_name)[0] || '?') + '</div>' +
      '<div class="mm-person-main"><div class="mm-person-name">' + esc(p.display_name) + '</div>' +
      '<div class="mm-person-meta"><span class="mm-badge ' + (p.person_type === 'real' ? 'real' : 'ai') + '">' + typeLabel + '</span>' +
      (p.relation ? '<span class="mm-relation">' + esc(p.relation) + '</span>' : '') +
      '<span class="mm-count">' + cnt + ' 条记忆</span></div></div>' +
      '<div class="mm-person-right">' + (p.consent_confirmed ? '<span class="mm-ok">已确认授权</span>' : '<span class="mm-warn">未确认授权</span>') + '<span class="mm-arrow">›</span></div></button>';
  }
  function renderHome() {
    var h = '';
    h += '<div class="mm-head"><div><h2>对话记忆</h2><p class="mm-sub">关于别人 · 默认私有 · 仅保存在本机</p></div>' +
      '<button type="button" class="mm-btn primary" data-action="new-person">＋ 人物</button></div>';
    h += '<div class="mm-note">以手动录入为主；自动抽取只从你明确写或说的内容中生成候选，须你逐条确认才入库，低置信度或没有原文依据的不会保存。语音通话只会在 AI 人物与对话人设同名时带入相关记忆。</div>';

    h += '<section class="mm-section"><div class="mm-sec-head"><h3>人物</h3><span class="mm-count">' + state.people.length + ' 位</span></div>';
    if (state.people.length) {
      h += '<div class="mm-people-list">' + state.people.map(personCard).join('') + '</div>';
    } else {
      h += '<div class="mm-empty">还没有人物档案。点击右上角「人物」添加一位 AI 角色或真人；所有内容只保存在本机，默认私有。</div>';
    }
    h += '</section>';

    if (unassignedCount() > 0) {
      h += '<button type="button" class="mm-unassigned-card" data-action="open-unassigned">' +
        '<div><b>未归属记忆</b><span>' + unassignedCount() + ' 条 · 无法确定属于谁，点击查看并处理</span></div><span class="mm-arrow">›</span></button>';
    }

    h += '<section class="mm-section mm-tools"><h3>整理</h3>' +
      '<button type="button" class="mm-btn ghost block" data-action="extract">从最近对话提取候选</button>' +
      '<p class="mm-hint">会把你最近发送的文字发给你在「设置」中配置的大模型服务，只生成候选，不会自动保存，也不会发到其他地方；需要你核对原文并勾选确认。</p>' +
      '<button type="button" class="mm-btn ghost block" data-action="new-person">添加一个人物</button>' +
      '</section>';

    h += '<div class="mm-foot"><button type="button" class="mm-btn link danger" data-action="ask-clear-all">删除全部人物与记忆</button></div>';
    h += '<div class="mm-foot-note">涉及他人信息请先确认你有权使用；仅用于本机私人记录，不公开传播。</div>';
    return h;
  }

  /* ---------------- 人物编辑 ---------------- */
  function openPersonEdit(id) {
    if (id) {
      var p = getPerson(id); if (!p) return;
      ui.draft = Object.assign({}, p);
      ui.editId = id;
    } else {
      ui.draft = { id: null, person_type: 'ai', display_name: '', relation: '', avatar_url: '', consent_confirmed: false, visibility: 'private', created_at: '' };
      ui.editId = null;
    }
    ui.screen = 'personEdit';
    render();
    scrollMemoryTop();
  }
  function renderPersonEdit() {
    var d = ui.draft; if (!d) { ui.screen = 'home'; return renderHome(); }
    var isNew = !d.id;
    var h = '';
    h += '<div class="mm-subhead"><button type="button" class="mm-back" data-action="back">‹ 返回</button><div class="mm-subhead-title">' + (isNew ? '新建人物' : '编辑人物') + '</div><div class="mm-subhead-actions"></div></div>';
    h += '<div class="mm-form-card">';
    h += '<div class="mm-field"><label for="mmName">名称 / 称呼</label><input id="mmName" class="mm-input" type="text" maxlength="24" autocomplete="off" placeholder="例如：小伴 / 妈妈 / 阿杰" value="' + esc(d.display_name) + '"></div>';
    h += '<div class="mm-field"><label>人物类型</label><div class="mm-radio-row">' +
      '<label class="mm-radio"><input type="radio" name="mmPersonType" value="ai"' + (d.person_type !== 'real' ? ' checked' : '') + '><span>AI 角色（语音通话里的 AI 伙伴）</span></label>' +
      '<label class="mm-radio"><input type="radio" name="mmPersonType" value="real"' + (d.person_type === 'real' ? ' checked' : '') + '><span>真人（现实中的对方）</span></label></div></div>';
    h += '<div class="mm-field"><label for="mmRelation">关系 <span class="mm-optional">（可不填）</span></label><input id="mmRelation" class="mm-input" type="text" maxlength="20" placeholder="例如：朋友 / 家人 / 伴侣 / 角色 / 同事" value="' + esc(d.relation) + '"></div>';
    h += '<div class="mm-field"><label class="mm-check mm-consent"><input id="mmConsent" type="checkbox"' + (d.consent_confirmed ? ' checked' : '') + '>' +
      '<span>我确认已获得该对象明确授权，或有权记录这些信息（真人对方须有权使用对方信息）；仅用于本机私人记录，不公开传播。</span></label>' +
      '<div class="mm-hint">授权确认会随人物档案一起留痕保存（勾选状态与创建日期）。</div></div>';
    h += '<div class="mm-private-row">可见性：<b>仅本机私有</b>（不会上传或公开）</div>';
    h += '<button type="button" class="mm-btn primary block" data-action="save-person">' + (isNew ? '保存人物' : '保存修改') + '</button>';
    h += '</div>';
    return h;
  }
  function savePerson() {
    if (!ui.draft) return;
    var nameEl = root.querySelector('#mmName');
    var relEl = root.querySelector('#mmRelation');
    var conEl = root.querySelector('#mmConsent');
    var typeEl = root.querySelector('input[name="mmPersonType"]:checked');
    var name = nameEl ? nameEl.value.trim() : '';
    if (!name) { toast('请填写人物名称', 'error'); return; }
    var consent = !!(conEl && conEl.checked);
    if (!consent) { toast('涉及他人信息，请先勾选授权确认', 'error'); return; }
    var now = nowISO();
    var type = typeEl && typeEl.value === 'real' ? 'real' : 'ai';
    var relation = relEl ? relEl.value.trim().slice(0, 20) : '';
    if (ui.editId) {
      var p = getPerson(ui.editId);
      if (!p) { toast('人物不存在', 'error'); ui.screen = 'home'; render(); return; }
      p.display_name = name.slice(0, 24); p.person_type = type; p.relation = relation; p.consent_confirmed = consent;
      if (!save()) return;
      ui.personId = p.id; ui.screen = 'profile';
      toast('已保存', 'ok');
    } else {
      var np = normPerson({
        id: uid(), user_id: state.userId, person_type: type, display_name: name.slice(0, 24),
        relation: relation, avatar_url: '', consent_confirmed: consent, visibility: 'private', created_at: now
      });
      if (!np) { toast('内容无效', 'error'); return; }
      state.people.push(np);
      if (!save()) { state.people.pop(); return; }
      ui.personId = np.id; ui.editId = null; ui.screen = 'profile';
      toast('人物已创建', 'ok');
    }
    render(); scrollMemoryTop();
  }

  /* ---------------- 人物档案 ---------------- */
  function memoryCard(m, opts) {
    opts = opts || {};
    var src = m.source === 'extracted' ? '自动提取（已确认）' : '手动录入';
    var stars = '';
    for (var i = 1; i <= 5; i++) stars += '<span class="mm-star' + (i <= m.importance ? ' on' : '') + '">★</span>';
    return '<div class="mm-memory-card">' +
      '<div class="mm-memory-content">' + esc(m.content) + '</div>' +
      '<div class="mm-memory-meta"><span class="mm-memory-date">' + esc(m.occurred_at || '') + '</span>' +
      '<span class="mm-importance" title="重要度">' + stars + '</span>' +
      '<span class="mm-source' + (m.source === 'extracted' ? ' ext' : '') + '">' + src + '</span></div>' +
      '<div class="mm-memory-actions">' +
      (opts.showAssign ? '<button type="button" class="mm-btn tiny ghost" data-action="assign-memory" data-id="' + esc(m.id) + '">归属到人物</button>' : '') +
      '<button type="button" class="mm-btn tiny ghost" data-action="edit-memory" data-id="' + esc(m.id) + '">编辑</button>' +
      '<button type="button" class="mm-btn tiny danger" data-action="ask-delete-memory" data-id="' + esc(m.id) + '">删除</button></div></div>';
  }
  function renderProfile() {
    var p = getPerson(ui.personId);
    if (!p) { ui.screen = 'home'; return renderHome(); }
    var mems = memoriesOf(p.id).slice().sort(function (a, b) {
      return (b.importance - a.importance) || (b.occurred_at < a.occurred_at ? -1 : b.occurred_at > a.occurred_at ? 1 : 0) || (b.created_at < a.created_at ? -1 : 1);
    });
    var h = '';
    h += '<div class="mm-subhead"><button type="button" class="mm-back" data-action="back">‹ 返回</button><div class="mm-subhead-title">人物档案</div><div class="mm-subhead-actions"><button type="button" class="mm-btn tiny ghost" data-action="edit-person" data-id="' + esc(p.id) + '">编辑</button></div></div>';
    h += '<div class="mm-profile-card">' +
      '<div class="mm-profile-top"><div class="mm-avatar big' + (p.person_type === 'real' ? ' real' : '') + '">' + esc(Array.from(p.display_name)[0] || '?') + '</div>' +
      '<div class="mm-profile-main"><div class="mm-profile-name">' + esc(p.display_name) + '</div>' +
      '<div class="mm-person-meta"><span class="mm-badge ' + (p.person_type === 'real' ? 'real' : 'ai') + '">' + (p.person_type === 'ai' ? 'AI 角色' : '真人') + '</span>' +
      (p.relation ? '<span class="mm-relation">' + esc(p.relation) + '</span>' : '') + '</div></div></div>' +
      '<div class="mm-consent-line ' + (p.consent_confirmed ? 'ok' : 'bad') + '">' +
      (p.consent_confirmed ? '已确认有权使用该对象信息（留痕：' + esc(String(p.created_at || '').slice(0, 10)) + '）' : '未确认授权：请编辑人物勾选授权，或删除该人物') + '</div>' +
      '<div class="mm-profile-note">可见性：仅本机私有 · ' + memoriesOf(p.id).length + ' 条记忆</div>' +
      (p.person_type === 'ai' ? '<div class="mm-profile-tip">语音通话：把「对话」页的 AI 名字设为「' + esc(p.display_name) + '」，通话时会自动带入与 TA 相关的记忆；没有同名 AI 人物时不会注入，也不影响正常对话。</div>' :
        '<div class="mm-profile-note">真人对方：本模块仅做本机私人记录，当前版本不会把真人记忆注入 AI 语音通话。</div>') +
      '</div>';
    h += '<section class="mm-section"><div class="mm-sec-head"><h3>关于 ' + esc(p.display_name) + ' 的记忆</h3>' +
      '<button type="button" class="mm-btn tiny primary" data-action="add-memory" data-id="' + esc(p.id) + '">＋ 添加记忆</button></div>';
    if (mems.length) {
      h += '<div class="mm-memory-list">' + mems.map(function (m) { return memoryCard(m); }).join('') + '</div>';
    } else {
      h += '<div class="mm-empty">还没有记录关于这位人物的记忆。可以手动「添加记忆」，或回到首页从最近对话提取候选后确认归属；只保存你明确知道的内容。</div>';
    }
    h += '</section>';
    h += '<div class="mm-foot"><button type="button" class="mm-btn link danger" data-action="ask-delete-person" data-id="' + esc(p.id) + '">删除该人物及其全部记忆</button></div>';
    return h;
  }

  /* ---------------- 未归属 ---------------- */
  function renderUnassigned() {
    var mems = memoriesOf(null).slice().sort(function (a, b) {
      return (b.importance - a.importance) || (b.occurred_at < a.occurred_at ? -1 : 1);
    });
    var h = '';
    h += '<div class="mm-subhead"><button type="button" class="mm-back" data-action="back">‹ 返回</button><div class="mm-subhead-title">未归属记忆</div><div class="mm-subhead-actions"></div></div>';
    h += '<div class="mm-note">这些记忆无法确定属于谁，或自动抽取时未确认归属。你可以逐条指定人物，或保留为未归属；未归属记忆不会注入语音通话。</div>';
    if (mems.length) {
      h += '<div class="mm-memory-list">' + mems.map(function (m) { return memoryCard(m, { showAssign: true }); }).join('') + '</div>';
    } else {
      h += '<div class="mm-empty">目前没有未归属的记忆。</div>';
    }
    return h;
  }

  /* ---------------- 记忆表单 ---------------- */
  function openMemoryForm(opts) {
    opts = opts || {};
    if (opts.id) {
      var m = null;
      for (var i = 0; i < state.memories.length; i++) if (state.memories[i].id === opts.id) { m = state.memories[i]; break; }
      if (!m) return;
      ui.memoryForm = { mode: 'edit', id: m.id, content: m.content, occurred_at: m.occurred_at, importance: m.importance, person_id: m.person_id || '', source: m.source, assignOnly: !!opts.assignOnly };
    } else {
      ui.memoryForm = { mode: 'new', id: null, content: '', occurred_at: todayStr(), importance: 3, person_id: opts.person_id || '', source: 'manual', assignOnly: false };
    }
    render();
  }
  function renderMemoryForm() {
    var f = ui.memoryForm; if (!f) return '';
    var peopleOpts = '<option value="">未归属（先不指定人物）</option>' + state.people.map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === f.person_id ? ' selected' : '') + '>' + esc(p.display_name) + (p.person_type === 'real' ? '（真人）' : '（AI）') + '</option>';
    }).join('');
    var impOpts = '';
    for (var i = 1; i <= 5; i++) impOpts += '<option value="' + i + '"' + (i === f.importance ? ' selected' : '') + '>' + i + (i === 5 ? ' · 很重要' : i === 1 ? ' · 不太重要' : '') + '</option>';
    var h = '<div class="mm-overlay" data-action="overlay"><div class="mm-sheet" role="dialog" aria-modal="true">';
    if (f.assignOnly) {
      h += '<h3>归属到人物</h3><div class="mm-memory-preview">' + esc(f.content) + '</div>' +
        '<div class="mm-field"><label for="mmMemPerson">归属人物</label><select id="mmMemPerson" class="mm-input">' + peopleOpts + '</select></div>' +
        '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-action="close-memory-form">取消</button>' +
        '<button type="button" class="mm-btn tiny primary" data-action="save-memory">保存</button></div>';
    } else {
      h += '<h3>' + (f.mode === 'edit' ? '编辑记忆' : '添加记忆') + '</h3>' +
        '<div class="mm-field"><label for="mmMemContent">记忆内容</label><textarea id="mmMemContent" class="mm-textarea" rows="3" maxlength="800" placeholder="只记录你明确知道、或对方明确说过的事；不要写猜测或未确认的推断。">' + esc(f.content) + '</textarea></div>' +
        '<div class="mm-field-row"><div class="mm-field"><label for="mmMemDate">发生 / 相关日期</label><input id="mmMemDate" class="mm-input" type="date" value="' + esc(f.occurred_at) + '"></div>' +
        '<div class="mm-field"><label for="mmMemImp">重要度</label><select id="mmMemImp" class="mm-input">' + impOpts + '</select></div></div>' +
        '<div class="mm-field"><label for="mmMemPerson">归属人物</label><select id="mmMemPerson" class="mm-input">' + peopleOpts + '</select></div>' +
        '<div class="mm-hint">' + (f.mode === 'edit' && f.source === 'extracted' ? '这条来自自动抽取（已确认）。' : '手动录入，来源会标记为「手动录入」。') + '仅保存在本机。</div>' +
        '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-action="close-memory-form">取消</button>' +
        '<button type="button" class="mm-btn tiny primary" data-action="save-memory">保存</button></div>';
    }
    h += '</div></div>';
    return h;
  }
  function saveMemory() {
    var f = ui.memoryForm; if (!f) return;
    var personSel = root.querySelector('#mmMemPerson');
    var personId = personSel ? (personSel.value || null) : null;
    if (personId && !getPerson(personId)) personId = null;
    if (f.assignOnly) {
      var target = null;
      for (var k = 0; k < state.memories.length; k++) if (state.memories[k].id === f.id) { target = state.memories[k]; break; }
      if (!target) { ui.memoryForm = null; render(); return; }
      target.person_id = personId; target.updated_at = nowISO();
      if (!save()) return;
      ui.memoryForm = null;
      toast(personId ? ('已归属到「' + (getPerson(personId) || {}).display_name + '」') : '已保留为未归属', 'ok');
      render(); return;
    }
    var cEl = root.querySelector('#mmMemContent');
    var content = cEl ? cEl.value.trim() : '';
    if (!content) { toast('请填写记忆内容', 'error'); return; }
    if (content.length > 800) content = content.slice(0, 800);
    var dEl = root.querySelector('#mmMemDate');
    var date = dEl ? dEl.value : '';
    if (!parseYMD(date)) { toast('请选择有效的日期', 'error'); return; }
    var iEl = root.querySelector('#mmMemImp');
    var imp = clampImp(iEl ? iEl.value : 3);
    var now = nowISO();
    if (f.mode === 'edit') {
      var existing = null;
      for (var j = 0; j < state.memories.length; j++) if (state.memories[j].id === f.id) { existing = state.memories[j]; break; }
      if (!existing) { ui.memoryForm = null; render(); return; }
      existing.content = normContent(content); existing.occurred_at = date; existing.importance = imp; existing.person_id = personId; existing.updated_at = now;
      if (!save()) return;
      toast('已保存修改', 'ok');
    } else {
      var nm = normMemory({ id: uid(), user_id: state.userId, person_id: personId, content: content, occurred_at: date, importance: imp, source: 'manual', embedding: null, created_at: now, updated_at: now });
      if (!nm) { toast('内容无效', 'error'); return; }
      state.memories.push(nm);
      if (!save()) { state.memories.pop(); return; }
      toast('已添加记忆', 'ok');
    }
    ui.memoryForm = null;
    render();
  }
  function deleteMemory(id) {
    var idx = -1;
    for (var i = 0; i < state.memories.length; i++) if (state.memories[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    var removed = state.memories.splice(idx, 1)[0];
    if (!save()) { state.memories.splice(idx, 0, removed); return; }
    toast('已删除这条记忆', 'ok');
    render();
  }
  function deletePersonCascade(id) {
    var p = getPerson(id); if (!p) return;
    var beforePeople = state.people.slice();
    var beforeMemories = state.memories.slice();
    state.people = state.people.filter(function (x) { return x.id !== id; });
    state.memories = state.memories.filter(function (m) { return m.person_id !== id; });
    if (state.meta.lastCall) delete state.meta.lastCall[id];
    if (!save()) { state.people = beforePeople; state.memories = beforeMemories; return; }
    ui.personId = null; ui.screen = 'home';
    toast('已删除人物「' + p.display_name + '」及其全部记忆', 'ok');
    render(); scrollMemoryTop();
  }
  function clearAll(silent) {
    state = { version: 1, userId: uid(), people: [], memories: [], meta: { lastCall: {} } };
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    save();
    ui.screen = 'home'; ui.personId = null; ui.editId = null; ui.draft = null; ui.memoryForm = null; ui.extract = null; ui.confirm = null;
    render();
    if (!silent) toast('已删除全部人物与记忆', 'ok');
  }

  /* ---------------- 自动抽取（候选，须确认） ---------------- */
  var EXTRACT_PROMPT = [
    '你是一个严格的信息抽取器。',
    '只能从下面【用户本人发送的消息】中，提取用户明确说出的、关于“别人”（不是用户自己）的事实性内容，例如：对方的姓名或称呼、关系、喜好和厌恶、经历、约定、重要日期、近况等。',
    '绝对禁止推断、猜测、补充或编造。消息里没有明确写出的内容，一律不要输出。',
    '每条候选必须提供 source_quote：必须是下面某条用户消息中逐字出现的连续原文片段，不得改写、不得拼接。',
    '每条候选还必须给出 confidence（0~1，越不确定越低）；不确定就低于 0.6，系统会丢弃低置信度候选。',
    'person_hint 只填消息中明确提到的对方称呼；消息没有提到具体是谁就填空字符串。',
    'occurred_at 填消息里明确提到的日期（YYYY-MM-DD）；没有提到就填该消息的日期。',
    'importance 填 1~5 的整数，按“对记住这个人有多重要”评估，不要全部填 5。',
    '只输出一个 JSON 数组（不要 Markdown 代码块、不要解释），没有可提取内容时输出 []。每个元素格式：',
    '{"content":"简洁的第三人称事实","person_hint":"对方称呼或空字符串","occurred_at":"YYYY-MM-DD","importance":3,"confidence":0.8,"source_quote":"逐字原文片段"}',
    '最多输出 12 条。'
  ].join('\n');

  function matchPeopleForCandidate(hint, content, quote) {
    var ids = [], seen = {};
    function add(id) { if (id && !seen[id]) { seen[id] = true; ids.push(id); } }
    var h = String(hint || '').trim().toLowerCase();
    if (h) {
      state.people.forEach(function (p) {
        if (p.display_name.trim().toLowerCase() === h) add(p.id);
      });
    }
    if (ids.length === 0) {
      var hay = (String(content || '') + '\n' + String(quote || '')).toLowerCase();
      state.people.forEach(function (p) {
        var nm = p.display_name.trim().toLowerCase();
        if (nm.length >= 2 && hay.indexOf(nm) >= 0) add(p.id);
      });
    }
    return ids;
  }
  function lastMessageDate(msgs) {
    for (var i = msgs.length - 1; i >= 0; i--) {
      var d = tsDate(msgs[i].ts);
      if (d) return d;
    }
    return todayStr();
  }
  async function runExtract() {
    if (ui.extract && ui.extract.loading) return;
    var cfg = null, msgs = [];
    try {
      var br = window.VoiceMateBridge;
      if (br && typeof br.getLlmConfig === 'function') cfg = br.getLlmConfig();
      if (br && typeof br.getRecentUserMessages === 'function') msgs = br.getRecentUserMessages(30) || [];
    } catch (e) { cfg = null; msgs = []; }
    if (!cfg || !cfg.baseUrl || !cfg.apiKey || !cfg.model) {
      toast('请先在「设置」配置大模型 API（地址、Key、模型）后再自动抽取', 'error');
      return;
    }
    msgs = msgs.filter(function (m) { return m && typeof m.content === 'string' && m.content.trim(); }).slice(-30);
    if (!msgs.length) { toast('最近没有你发送的文字消息，无法自动提取；可以手动添加记忆', 'error'); return; }
    if (!window.VoiceAPI || typeof window.VoiceAPI.chat !== 'function') {
      toast('自动抽取当前不可用，请手动添加记忆', 'error');
      return;
    }
    var lines = msgs.map(function (m, i) {
      var d = tsDate(m.ts) || todayStr();
      return '[' + (i + 1) + '] 日期:' + d + ' 内容:' + String(m.content).slice(0, 600);
    }).join('\n');
    var peopleNote = state.people.length ? ('已知人物（仅供 person_hint 参考，不要凭此编造）：' + state.people.map(function (p) { return p.display_name + '（' + (p.person_type === 'ai' ? 'AI角色' : '真人') + (p.relation ? '/' + p.relation : '') + '）'; }).join('、')) : '还没有已知人物。';
    ui.extract = { loading: true, candidates: [], ignored: 0, error: '' };
    render();
    try {
      var reply = await window.VoiceAPI.chat({
        baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model,
        messages: [
          { role: 'system', content: EXTRACT_PROMPT },
          { role: 'user', content: peopleNote + '\n\n以下为用户本人发送的最近消息：\n' + lines }
        ],
        temperature: 0.1
      });
      var text = String(reply || '').trim();
      var a = text.indexOf('['), b = text.lastIndexOf(']');
      if (a < 0 || b < a) throw new Error('模型返回格式无法解析');
      var arr;
      try { arr = JSON.parse(text.slice(a, b + 1)); } catch (e) { throw new Error('模型返回的不是有效 JSON'); }
      if (!Array.isArray(arr)) throw new Error('模型返回格式无法解析');
      var allText = msgs.map(function (m) { return String(m.content); }).join('\n');
      var defDate = lastMessageDate(msgs);
      var out = [], ignored = 0, seenC = {};
      arr.slice(0, 30).forEach(function (c) {
        if (!c || typeof c !== 'object') return;
        var content = normContent(c.content).slice(0, 600);
        if (!content || content.length < 2) return;
        var conf = Number(c.confidence);
        if (!isFinite(conf) || conf < CONF_MIN) { ignored++; return; }
        var quote = String(c.source_quote || '').trim();
        if (!quote || allText.indexOf(quote) < 0) { ignored++; return; }
        var key = normKey(content);
        if (seenC[key]) { ignored++; return; }
        var occurred = parseYMD(c.occurred_at) ? c.occurred_at : defDate;
        var imp = clampImp(c.importance);
        var hint = String(c.person_hint || '').trim();
        var matched = matchPeopleForCandidate(hint, content, quote);
        // 与已有记忆去重（同人物或同未归属、内容相同）
        var dup = state.memories.some(function (m) {
          if (normKey(m.content) !== key) return false;
          if (matched.length === 1) return m.person_id === matched[0];
          if (matched.length === 0) return !m.person_id;
          return false;
        });
        if (dup) { ignored++; return; }
        seenC[key] = true;
        out.push({
          content: content, occurred_at: occurred, importance: imp, source_quote: quote.slice(0, 300),
          person_id: matched.length === 1 ? matched[0] : '',
          candidates: matched.slice(), ambiguous: matched.length > 1, confidence: conf
        });
        if (out.length >= 12) return;
      });
      ui.extract = { loading: false, candidates: out.slice(0, 12), ignored: ignored, error: '' };
      render();
    } catch (err) {
      ui.extract = { loading: false, candidates: [], ignored: 0, error: (err && err.message) || String(err) };
      render();
    }
  }
  function renderExtract() {
    var ex = ui.extract; if (!ex) return '';
    var h = '<div class="mm-overlay top" data-action="overlay"><div class="mm-sheet wide" role="dialog" aria-modal="true">';
    h += '<h3>从最近对话提取候选</h3>';
    if (ex.loading) {
      h += '<p class="mm-sheet-sub">正在调用你配置的大模型提取候选……不会自动保存任何内容。</p>';
      h += '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-action="close-extract">关闭</button></div>';
    } else if (ex.error) {
      h += '<p class="mm-error">自动提取失败：' + esc(ex.error) + '。未保存任何内容，可以手动添加记忆。</p>';
      h += '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-action="close-extract">关闭</button></div>';
    } else if (!ex.candidates.length) {
      h += '<p class="mm-sheet-sub">没有可确认入库的候选。' + (ex.ignored ? '已忽略 ' + ex.ignored + ' 条低置信度、无原文依据或重复的候选。' : '') + '未保存任何内容。</p>';
      h += '<div class="mm-sheet-actions"><span class="mm-spacer"></span><button type="button" class="mm-btn tiny ghost" data-action="close-extract">关闭</button></div>';
    } else {
      h += '<p class="mm-sheet-sub">以下候选只来自你最近发送的文字，并已核对原文片段。请逐条核对；不勾选或取消都不会保存。' + (ex.ignored ? '另有 ' + ex.ignored + ' 条低置信度、无原文依据或重复候选已被忽略。' : '') + '</p>';
      h += '<div class="mm-extract-list">';
      ex.candidates.forEach(function (c, i) {
        var opts = '<option value="">未归属（先不指定人物）</option>' + state.people.map(function (p) {
          return '<option value="' + esc(p.id) + '"' + (p.id === c.person_id ? ' selected' : '') + '>' + esc(p.display_name) + (p.person_type === 'real' ? '（真人）' : '（AI）') + '</option>';
        }).join('');
        var impOpts = '';
        for (var k = 1; k <= 5; k++) impOpts += '<option value="' + k + '"' + (k === c.importance ? ' selected' : '') + '>' + k + '</option>';
        var ambig = '';
        if (c.ambiguous) {
          var names = c.candidates.map(function (id) { var pp = getPerson(id); return pp ? pp.display_name : ''; }).filter(Boolean);
          ambig = '<div class="mm-warn-line">可能涉及：' + esc(names.join('、')) + '，请确认归属（不选则保存为未归属）。</div>';
        }
        h += '<div class="mm-extract-item" data-extract-idx="' + i + '">' +
          '<label class="mm-extract-check"><input type="checkbox" data-ext-check checked><span>确认入库</span></label>' +
          '<textarea class="mm-textarea" data-ext-content rows="2" maxlength="600">' + esc(c.content) + '</textarea>' +
          '<div class="mm-quote">原文：' + esc(c.source_quote) + '</div>' + ambig +
          '<div class="mm-extract-row"><input type="date" class="mm-input" data-ext-date value="' + esc(c.occurred_at) + '">' +
          '<select class="mm-input" data-ext-imp>' + impOpts + '</select>' +
          '<select class="mm-input" data-ext-person>' + opts + '</select></div></div>';
      });
      h += '</div>';
      h += '<div class="mm-sheet-actions"><span class="mm-spacer"></span>' +
        '<button type="button" class="mm-btn tiny ghost" data-action="close-extract">取消</button>' +
        '<button type="button" class="mm-btn tiny primary" data-action="confirm-extract">确认入库所选</button></div>';
    }
    h += '</div></div>';
    return h;
  }
  function confirmExtract() {
    var ex = ui.extract; if (!ex || !ex.candidates || !ex.candidates.length) { ui.extract = null; render(); return; }
    var items = root.querySelectorAll('[data-extract-idx]');
    var added = 0, skipped = 0, now = nowISO();
    var toAdd = [];
    Array.prototype.forEach.call(items, function (item) {
      var idx = parseInt(item.getAttribute('data-extract-idx'), 10);
      var c = ex.candidates[idx]; if (!c) return;
      var cb = item.querySelector('[data-ext-check]');
      if (!cb || !cb.checked) { skipped++; return; }
      var content = item.querySelector('[data-ext-content]');
      content = content ? normContent(content.value).slice(0, 600) : '';
      if (!content) { skipped++; return; }
      var dateEl = item.querySelector('[data-ext-date]');
      var date = dateEl && parseYMD(dateEl.value) ? dateEl.value : c.occurred_at;
      var impEl = item.querySelector('[data-ext-imp]');
      var imp = clampImp(impEl ? impEl.value : c.importance);
      var pSel = item.querySelector('[data-ext-person]');
      var pid = pSel ? (pSel.value || null) : null; if (pid && !getPerson(pid)) pid = null;
      var key = normKey(content);
      var dup = state.memories.concat(toAdd).some(function (m) {
        if (normKey(m.content) !== key) return false;
        if (pid) return m.person_id === pid;
        return !m.person_id;
      });
      if (dup) { skipped++; return; }
      var nm = normMemory({ id: uid(), user_id: state.userId, person_id: pid, content: content, occurred_at: date, importance: imp, source: 'extracted', embedding: null, created_at: now, updated_at: now });
      if (!nm) { skipped++; return; }
      toAdd.push(nm);
      added++;
    });
    if (!added) { toast('没有勾选可入库的候选', 'error'); return; }
    var before = state.memories.slice();
    state.memories = state.memories.concat(toAdd);
    if (!save()) { state.memories = before; return; }
    ui.extract = null;
    toast('已入库 ' + added + ' 条记忆' + (skipped ? '（跳过 ' + skipped + ' 条）' : ''), 'ok');
    render();
  }

  /* ---------------- 语音通话记忆注入 ---------------- */
  function isRecent7(m) {
    var t = todayStr();
    if (parseYMD(m.occurred_at)) {
      var d = daysBetween(m.occurred_at, t);
      if (d != null && d >= 0 && d <= 7) return true;
    }
    if (m.created_at) {
      var cd = String(m.created_at).slice(0, 10);
      if (parseYMD(cd)) { var dc = daysBetween(cd, t); if (dc != null && dc >= 0 && dc <= 7) return true; }
    }
    return false;
  }
  function isNearAnniversary(m) {
    var p = parseYMD(m.occurred_at); if (!p) return false;
    var t = parseYMD(todayStr()); if (!t) return false;
    // 仅对距离今天超过 30 天的旧记录，按每年同月同日 ±3 天视为临近纪念日
    var dOld = daysBetween(m.occurred_at, todayStr());
    if (dOld == null || dOld < 30) return false;
    for (var y = t.y; y <= t.y + 1; y++) {
      var dt = new Date(y, p.m - 1, p.d);
      var cand = dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
      var dd = daysBetween(todayStr(), cand);
      if (dd != null && dd >= 0 && dd <= 3) return true;
    }
    return false;
  }
  function buildCallContext(personaName) {
    try {
      var name = String(personaName || '').trim();
      if (!name) return '';
      var matches = state.people.filter(function (p) {
        return p.person_type === 'ai' && p.display_name.trim().toLowerCase() === name.toLowerCase();
      });
      if (matches.length !== 1) return '';
      var person = matches[0];
      var today = todayStr();
      var prev = state.meta.lastCall ? state.meta.lastCall[person.id] : null;
      var prevDays = null;
      if (prev) {
        var pd = String(prev).slice(0, 10);
        if (parseYMD(pd)) { prevDays = daysBetween(pd, today); if (prevDays != null && prevDays < 0) prevDays = null; }
      }
      var mems = state.memories.filter(function (m) { return m.person_id === person.id && m.content && m.content.trim(); });
      var scored = mems.map(function (m) {
        var imp = clampImp(m.importance);
        var score = imp;
        if (isRecent7(m)) score += 5;
        if (imp >= 4) score += 3;
        if (isNearAnniversary(m)) score += 4;
        var occ = m.occurred_at || (m.created_at ? String(m.created_at).slice(0, 10) : '');
        var age = occ ? daysBetween(occ, today) : null;
        if (age != null && age >= 0) score += Math.max(0, 2 - age / 180);
        return { m: m, score: score };
      }).sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        var da = a.m.occurred_at || '', db = b.m.occurred_at || '';
        return da < db ? 1 : da > db ? -1 : 0;
      });
      var header = '【通话记忆｜仅本机记录】\n当前日期：' + today + '。\n';
      if (prevDays !== null) header += '距上次与「' + person.display_name + '」通话：' + prevDays + ' 天。\n';
      else header += '这是记录中第一次与「' + person.display_name + '」通话。\n';
      var rules = '以下内容来自用户此前明确记录的信息：只可引用这些事实，不得编造、猜测或补充未提及的细节；未提及就如实说不记得；引用保持克制、真实、不煽情；统一称呼对方为「' + person.display_name + '」。\n';
      var budget = Math.max(80, 400 - (header + rules).length);
      var lines = [], used = 0, seen = {};
      for (var i = 0; i < scored.length; i++) {
        var m = scored[i].m;
        var c = normContent(m.content);
        var key = normKey(c);
        if (seen[key]) continue;
        seen[key] = true;
        var date = parseYMD(m.occurred_at) ? m.occurred_at : (m.created_at ? String(m.created_at).slice(0, 10) : '');
        var line = '- ' + (date ? '[' + date + '] ' : '') + c;
        if (lines.length >= 8) break;
        if (used + line.length + 1 > budget) {
          if (line.length > 30) {
            var room = budget - used - 1;
            if (room > 24) { line = line.slice(0, room - 1) + '…'; lines.push(line); used += line.length + 1; }
          }
          break;
        }
        lines.push(line); used += line.length + 1;
      }
      var body = lines.length ? lines.join('\n') : '（暂无相关记忆，请勿编造任何内容）';
      var text = header + rules + body;
      if (text.length > 400) text = text.slice(0, 399) + '…';
      // 记录本次通话时间（仅在找到匹配人物时）
      if (!state.meta.lastCall) state.meta.lastCall = {};
      state.meta.lastCall[person.id] = nowISO();
      save();
      return text;
    } catch (e) {
      return '';
    }
  }

  /* ---------------- 事件处理 ---------------- */
  function openProfile(id) {
    if (!getPerson(id)) return;
    ui.personId = id; ui.screen = 'profile'; render(); scrollMemoryTop();
  }
  function onRootClick(e) {
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    var action = el.dataset.action;
    if (action === 'overlay') {
      if (e.target === el) {
        if (ui.confirm) ui.confirm = null;
        else if (ui.extract) ui.extract = null;
        else ui.memoryForm = null;
        render();
      }
      return;
    }
    if (action === 'new-person') { openPersonEdit(null); return; }
    if (action === 'open-person') { openProfile(el.dataset.id); return; }
    if (action === 'open-unassigned') { ui.screen = 'unassigned'; render(); scrollMemoryTop(); return; }
    if (action === 'back') {
      if (ui.screen === 'personEdit') {
        ui.screen = ui.editId && getPerson(ui.editId) ? 'profile' : 'home';
        ui.editId = null; ui.draft = null;
      } else if (ui.screen === 'profile') {
        ui.screen = 'home'; ui.personId = null;
      } else {
        ui.screen = 'home';
      }
      render(); scrollMemoryTop(); return;
    }
    if (action === 'edit-person') { openPersonEdit(el.dataset.id); return; }
    if (action === 'save-person') { savePerson(); return; }
    if (action === 'add-memory') { openMemoryForm({ person_id: ui.personId || '' }); return; }
    if (action === 'edit-memory') { openMemoryForm({ id: el.dataset.id }); return; }
    if (action === 'assign-memory') { openMemoryForm({ id: el.dataset.id, assignOnly: true }); return; }
    if (action === 'close-memory-form') { ui.memoryForm = null; render(); return; }
    if (action === 'save-memory') { saveMemory(); return; }
    if (action === 'ask-delete-memory') {
      var mid = el.dataset.id;
      askConfirm('删除这条记忆？', '删除后无法恢复。', '删除', function () { deleteMemory(mid); });
      return;
    }
    if (action === 'ask-delete-person') {
      var pid = el.dataset.id; var pp = getPerson(pid); if (!pp) return;
      askConfirm('删除人物「' + pp.display_name + '」？', '将同时删除关于该人物的全部 ' + memoryCount(pid) + ' 条记忆，且无法恢复。', '一并删除', function () { deletePersonCascade(pid); });
      return;
    }
    if (action === 'ask-clear-all') {
      askConfirm('删除全部人物与记忆？', '将删除所有人物档案、全部对话记忆以及通话时间记录，且无法恢复。', '全部删除', function () { clearAll(false); });
      return;
    }
    if (action === 'extract') { void runExtract(); return; }
    if (action === 'close-extract') { if (ui.extract && ui.extract.loading) return; ui.extract = null; render(); return; }
    if (action === 'confirm-extract') { confirmExtract(); return; }
    if (action === 'confirm-cancel') { ui.confirm = null; render(); return; }
    if (action === 'confirm-ok') {
      var fn = ui.confirm && ui.confirm.fn; ui.confirm = null;
      if (typeof fn === 'function') fn(); else render();
      return;
    }
  }

  /* ---------------- 渲染 ---------------- */
  function renderModals() {
    var h = '';
    if (ui.memoryForm) h += renderMemoryForm();
    if (ui.extract) h += renderExtract();
    if (ui.confirm) {
      h += '<div class="mm-overlay top" data-action="overlay"><div class="mm-sheet" role="dialog" aria-modal="true">' +
        '<h3>' + esc(ui.confirm.title) + '</h3><p class="mm-sheet-sub">' + esc(ui.confirm.message) + '</p>' +
        '<div class="mm-sheet-actions"><span class="mm-spacer"></span>' +
        '<button type="button" class="mm-btn tiny ghost" data-action="confirm-cancel">取消</button>' +
        '<button type="button" class="mm-btn tiny danger" data-action="confirm-ok">' + esc(ui.confirm.okText) + '</button></div></div></div>';
    }
    return h;
  }
  function render() {
    if (!root) root = document.getElementById('memoryApp');
    if (!root) return;
    var body;
    if (ui.screen === 'personEdit') body = renderPersonEdit();
    else if (ui.screen === 'profile') body = renderProfile();
    else if (ui.screen === 'unassigned') body = renderUnassigned();
    else body = renderHome();
    root.innerHTML = '<div class="mm-module">' + body + '</div>' + renderModals();
  }
  function onShow() { render(); }
  function init() {
    if (ui.init) return;
    root = document.getElementById('memoryApp');
    if (!root) return;
    ui.init = true;
    root.addEventListener('click', onRootClick);
    render();
  }
  window.MemoryModule = {
    init: init, clearAll: clearAll, onShow: onShow,
    buildCallContext: buildCallContext
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
