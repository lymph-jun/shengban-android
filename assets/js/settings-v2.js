/* 声伴 VoiceMate · 设置页 v2
 * 设置文件夹体系：一级文件夹（API 与模型 / 人设与对话 / 记忆与自动化 / 数据与隐私）→ 二级文件夹 → 设置项卡片。
 * 记忆注入/抽取开关、可恢复快照回收站、完整备份、删除/恢复/彻底删除/注入审计。
 * 注意：时间显示格式设置已移除；时间差统一由时间表显示为 X年X月X日。
 */
(function () {
  'use strict';
  if (window.SettingsV2) return;
  var viewRoot = null, memoryRoot = null, dataRoot = null, bound = false;
  var folderBound = false, folderHome = null, folderNav = null, folderBody = null, subIndexEl = null;
  var folderState = { folder: null, sub: null };
  var modalsEl = null, lifeExcelPreview = null, lifeExcelBusy = false;
  var FOLDER_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function scopeLabel(scope) {
    var m = {
      persona: '删除人物（级联）', self_data: '清空我的数据', other_data: '清空别人数据', all: '清空全部数据',
      life_entry: '时间表记录', memory_item: '删除记忆', voice_profile: '删除声音档案',
      pending_item: '拒绝抽取候选', shared_unlink: '解除共同经历关联',
      restore: '恢复快照', permanent_delete: '彻底删除快照', pre_import: '导入备份前自动快照'
    };
    return m[scope] || scope;
  }
  function storeLabel(k) {
    return ({ persona: '人物', persona_profile: '人物档案', life_entry: '时间表', memory_item: '记忆', entry_persona_link: '共同经历关联', voice_profile: '声音档案', extraction_pending: '待确认候选', injection_log: '注入记录', chat_message: '聊天记录' })[k] || k;
  }
  function timeText(iso) {
    if (!iso) return '—';
    var dt = String(iso).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(dt) ? TimeFmt.formatAbs(dt, 'ymd') : String(iso);
  }
  function snapSummaryText(s) {
    var sm = s.summary || {};
    var parts = [];
    Object.keys(sm.counts || {}).forEach(function (k) { parts.push(storeLabel(k) + ' ' + sm.counts[k]); });
    var text = parts.length ? parts.join(' · ') : ('共 ' + (sm.totalRecords || 0) + ' 条');
    if (sm.targetName) text = '「' + sm.targetName + '」 · ' + text;
    if (sm.name) text = '「' + sm.name + '」 · ' + text;
    if (sm.title) text += ' · ' + sm.title;
    if (sm.preview) text += ' · ' + sm.preview;
    if (sm.deleteShared) text += ' · 含共同经历主记录';
    return text;
  }
  function snapshotHtml(s) {
    var sm = s.summary || {};
    var restored = s.restored_count ? ('已恢复 ' + s.restored_count + ' 次' + (s.last_restored_at ? '（最近 ' + timeText(s.last_restored_at) + '）' : '')) : '未恢复';
    return '<div class="v2-snapshot-card" data-snapshot-id="' + esc(s.id) + '">' +
      '<div class="v2-snap-head"><b>批次 ' + esc(s.batch_id || s.id) + '</b><span class="v2-snap-scope">' + esc(scopeLabel(s.scope)) + '</span></div>' +
      '<div class="v2-snap-summary">' + esc(snapSummaryText(s)) + ' · 共 ' + esc(sm.totalRecords || 0) + ' 条</div>' +
      '<div class="v2-snap-meta">删除时间：' + esc(timeText(s.deleted_at)) + ' · ' + esc(restored) + '</div>' +
      '<div class="v2-snap-actions">' +
        '<button type="button" class="btn ghost small" data-v2-action="restore-snapshot" data-id="' + esc(s.id) + '">恢复</button>' +
        '<button type="button" class="btn danger small" data-v2-action="hard-delete-snapshot" data-id="' + esc(s.id) + '">彻底删除</button>' +
      '</div></div>';
  }
  function auditListHtml(logs, emptyText, kind) {
    if (!logs || !logs.length) return '<div class="mm-empty">' + esc(emptyText) + '</div>';
    return '<ul class="v2-audit-list">' + logs.map(function (l) {
      var label = scopeLabel(l.scope);
      var extra = '';
      if (l.mode === 'auto_prune') extra = '（自动裁剪）';
      else if (l.mode === 'manual') extra = '（手动彻底删除）';
      else if (l.mode === 'soft') extra = '（软删除，可恢复）';
      else if (l.mode === 'import') extra = '（导入备份）';
      var target = l.target_id || '—';
      if (l.scope === 'restore' && l.target_id === 'import') target = '导入备份';
      if (l.snapshot_scope) target += ' · ' + scopeLabel(l.snapshot_scope);
      return '<li><span class="v2-audit-scope">' + esc(label + extra) + '</span>' +
        '<span class="v2-audit-target">' + esc(target) + '</span>' +
        '<span class="v2-audit-time">' + esc(timeText(l.deleted_at)) + '</span></li>';
    }).join('') + '</ul>';
  }

  /* ---------------- 设置文件夹导航（一级 / 二级） ---------------- */
  function allFolders() {
    if (!folderBody) return [];
    return Array.prototype.slice.call(folderBody.querySelectorAll('.sf-folder[data-sf-folder]'));
  }
  function metaOf(el, prefix) {
    return {
      id: el.getAttribute(prefix === 'sub' ? 'data-sf-subfolder' : 'data-sf-folder') || '',
      title: el.getAttribute(prefix === 'sub' ? 'data-sf-title' : 'data-sf-title') || '文件夹',
      desc: el.getAttribute(prefix === 'sub' ? 'data-sf-desc' : 'data-sf-desc') || ''
    };
  }
  function directSubfolders(folderEl) {
    if (!folderEl) return [];
    return Array.prototype.slice.call(folderEl.children).filter(function (el) {
      return el && el.classList && el.classList.contains('sf-subfolder');
    });
  }
  function folderCardHtml(id, title, desc, actionAttr, actionVal, icon) {
    return '<button type="button" class="sf-card" ' + actionAttr + '="' + esc(actionVal) + '">' +
      '<span class="sf-card-icon">' + (icon || FOLDER_SVG) + '</span>' +
      '<span class="sf-card-main"><b>' + esc(title) + '</b>' + (desc ? '<span>' + esc(desc) + '</span>' : '') + '</span>' +
      '<span class="sf-card-arrow">›</span></button>';
  }
  function renderFolderHome() {
    folderState = { folder: null, sub: null };
    if (!folderBody || !folderHome) return;
    folderBody.hidden = true;
    folderHome.hidden = false;
    folderHome.innerHTML = '<div class="sf-home-head"><h2>全部设置</h2><p class="sub">按文件夹整理的本地设置；需要 API Key 的配置统一在「API 与模型」中。</p></div>' +
      '<div class="sf-card-list">' + allFolders().map(function (f) {
        var m = metaOf(f, 'folder');
        return folderCardHtml('folder', m.title, m.desc, 'data-sf-folder-open', m.id, f.getAttribute('data-sf-icon-html') || FOLDER_SVG);
      }).join('') + '</div>';
    if (folderNav) folderNav.innerHTML = '<span class="sf-crumb-current">设置</span>';
    scrollSettingsTop();
  }
  function renderSubfolderIndex(folderEl) {
    var folderMeta = metaOf(folderEl, 'folder');
    var subs = directSubfolders(folderEl);
    subIndexEl.hidden = false;
    subIndexEl.innerHTML = '<div class="sf-home-head"><h2>' + esc(folderMeta.title) + '</h2>' + (folderMeta.desc ? '<p class="sub">' + esc(folderMeta.desc) + '</p>' : '') + '</div>' +
      '<div class="sf-card-list">' + subs.map(function (s) {
        var m = metaOf(s, 'sub');
        return folderCardHtml('sub', m.title, m.desc, 'data-sf-subfolder-open', m.id, s.getAttribute('data-sf-icon-html') || FOLDER_SVG);
      }).join('') + '</div>';
  }
  function renderBreadcrumb(folderEl, subEl) {
    if (!folderNav) return;
    var m = folderEl ? metaOf(folderEl, 'folder') : null;
    var sm = subEl ? metaOf(subEl, 'sub') : null;
    var hasSubs = folderEl ? directSubfolders(folderEl).length > 0 : false;
    var h = '<button type="button" class="sf-crumb" data-sf-nav-root="1">设置</button>';
    if (m) h += '<span class="sf-crumb-sep">›</span><button type="button" class="sf-crumb" data-sf-nav-folder="1">' + esc(m.title) + '</button>';
    if (sm) h += '<span class="sf-crumb-sep">›</span><span class="sf-crumb-current">' + esc(sm.title) + '</span>';
    else if (m && hasSubs) h += '<span class="sf-crumb-sep">›</span><span class="sf-crumb-current">全部</span>';
    folderNav.innerHTML = h;
  }
  function syncFolderView() {
    if (!folderBody || !folderHome) return;
    if (!folderState.folder) { renderFolderHome(); return; }
    var folders = allFolders();
    var folderEl = folders.filter(function (f) { return f.getAttribute('data-sf-folder') === folderState.folder; })[0];
    if (!folderEl) { renderFolderHome(); return; }
    var subs = directSubfolders(folderEl);
    folderHome.hidden = true;
    folderBody.hidden = false;
    var chooseSub = null;
    if (subs.length) {
      if (folderState.sub) {
        chooseSub = subs.filter(function (s) { return s.getAttribute('data-sf-subfolder') === folderState.sub; })[0] || null;
        if (!chooseSub) folderState.sub = null;
      }
      if (chooseSub) {
        subIndexEl.hidden = true;
        folderEl.hidden = false;
        subs.forEach(function (s) { s.hidden = s !== chooseSub; });
      } else {
        subIndexEl.hidden = false;
        folderEl.hidden = true;
        renderSubfolderIndex(folderEl);
      }
    } else {
      subIndexEl.hidden = true;
      folderEl.hidden = false;
    }
    folders.forEach(function (f) { if (f !== folderEl) f.hidden = true; });
    renderBreadcrumb(folderEl, chooseSub);
  }
  function openFolder(id) {
    folderState.folder = id || null; folderState.sub = null;
    syncFolderView(); scrollSettingsTop();
  }
  function openSubfolder(folderId, subId) {
    folderState.folder = folderId || folderState.folder; folderState.sub = subId || null;
    syncFolderView(); scrollSettingsTop();
  }
  function scrollSettingsTop() {
    try { var v = document.getElementById('view-settings'); if (v) v.scrollTop = 0; } catch (e) {}
  }
  function bindFolders() {
    if (folderBound || !viewRoot) return;
    folderBound = true;
    viewRoot.addEventListener('click', function (e) {
      var target = e.target;
      if (!target || !target.closest) return;
      var fo = target.closest('[data-sf-folder-open]');
      if (fo) { openFolder(fo.getAttribute('data-sf-folder-open')); return; }
      var su = target.closest('[data-sf-subfolder-open]');
      if (su) { openSubfolder(folderState.folder, su.getAttribute('data-sf-subfolder-open')); return; }
      var nr = target.closest('[data-sf-nav-root]');
      if (nr) { renderFolderHome(); return; }
      var nf = target.closest('[data-sf-nav-folder]');
      if (nf) { openFolder(folderState.folder); return; }
    });
    renderFolderHome();
  }

  /* ---------------- 内容渲染 ---------------- */
  async function render() {
    if (!memoryRoot) memoryRoot = document.getElementById('settingsMemoryRoot');
    if (!dataRoot) dataRoot = document.getElementById('settingsDataRoot');
    if (!memoryRoot || !dataRoot) return;
    var prefs = {};
    try { prefs = await VoiceDB.getPreferences(); } catch (e) {}
    var allLogs = [];
    try { allLogs = await VoiceDB.listDeletionLogs(400); } catch (e) {}
    var deletionLogs = (allLogs || []).filter(function (l) { return l.scope !== 'restore' && l.scope !== 'permanent_delete'; }).slice(0, 25);
    var restoreLogs = (allLogs || []).filter(function (l) { return l.scope === 'restore'; }).slice(0, 25);
    var hardLogs = (allLogs || []).filter(function (l) { return l.scope === 'permanent_delete'; }).slice(0, 25);
    var snapshots = [];
    try { snapshots = await VoiceDB.listRecycleSnapshots(); } catch (e) {}
    var injLogs = [], personas = [];
    try { injLogs = await VoiceDB.listInjectionLogs(25); } catch (e) {}
    try { personas = await VoiceDB.listPersonas(); } catch (e) {}
    var personaMap = {};
    (personas || []).forEach(function (p) { personaMap[p.id] = p.kind === 'self' ? '我的分身' : p.display_name; });
    var injection = prefs.memoryInjection !== false;
    var extractionEnabled = prefs.extractionEnabled !== false;
    var limit = parseInt(prefs.recycleLimit, 10); if (!(limit >= 1)) limit = 10;
    var warnings = [];
    try { warnings = JSON.parse((await VoiceDB.getMeta('migration_v2_warnings')) || '[]') || []; } catch (e) {}
    warnings = (warnings || []).filter(function (w) { return String(w).indexOf('userId') < 0; });
    var warnHtml = '';
    if (warnings && warnings.length) {
      warnHtml = '<div class="v2-warn">旧数据迁移提示：' + esc(warnings.slice(0, 3).join('；')) + (warnings.length > 3 ? ' …' : '') + '</div>';
    }
    function injStatusLabel(st) {
      return ({ ok: '已注入', empty: '无可注入', timeout: '超时静默降级', error: '失败静默降级', disabled: '已关闭', blocked: '授权已撤销/跳过' })[st] || st || '—';
    }
    var injAuditHtml;
    if (!injLogs.length) injAuditHtml = '<div class="mm-empty">暂无注入记录（关闭记忆注入时不记录）。</div>';
    else {
      injAuditHtml = '<ul class="v2-audit-list">' + injLogs.map(function (l) {
        var mode = l.mode === 'call' ? '通话' : '聊天';
        var detail = (l.char_count || 0) + ' 字 · ' + (l.memory_count || 0) + ' 记忆 · ' + (l.entry_count || 0) + ' 时间表';
        return '<li><span class="v2-audit-scope">' + esc(injStatusLabel(l.status) + ' · ' + mode) + '</span>' +
          '<span class="v2-audit-target">' + esc((personaMap[l.persona_id] || l.persona_id || '—') + ' · ' + detail) + '</span>' +
          '<span class="v2-audit-time">' + esc(l.created_at ? timeText(l.created_at) : '') + '</span></li>';
      }).join('') + '</ul>';
    }
    var recycleHtml = snapshots.length
      ? snapshots.map(snapshotHtml).join('')
      : '<div class="mm-empty">回收站是空的。清空数据、删除人物/记录/记忆/声音档案或拒绝抽取候选时，会自动在这里生成可恢复快照。</div>';

    memoryRoot.innerHTML =
      '<section class="card v2-card">' +
        '<div class="card-head"><div><h2>记忆与抽取</h2><p class="sub">上下文注入与自动抽取（纯本地处理）</p></div></div>' +
        '<label class="v2-check-row"><input type="checkbox" id="v2MemoryInjection"' + (injection ? ' checked' : '') + '><span>在对话/语音通话中注入已记录的记忆、时间表与共同经历（按当前对话对象；≤400 字；250ms 超时静默降级；关闭后不注入、不记录注入日志）</span></label>' +
        '<label class="v2-check-row"><input type="checkbox" id="v2ExtractionEnabled"' + (extractionEnabled ? ' checked' : '') + '><span>对话后自动抽取记忆候选（低置信度/无原文依据不存；未归属不猜；只进入待确认队列，默认开启，可随时关闭以节省调用）</span></label>' +
      '</section>';

    dataRoot.innerHTML =
      '<section class="card v2-card">' +
        '<div class="card-head"><div><h2>数据与删除</h2><p class="sub">软删除 + 本地快照回收站 + 完整备份</p></div></div>' +
        '<p class="hint">「清空我的」「清空别人」「清空全部」以及删除人物/时间表/记忆/声音档案/抽取候选时，会先自动创建本地快照移入回收站（记录批次、时间、范围与摘要），并写入删除审计。只有点击「彻底删除」并二次确认后才会物理抹除快照；默认保留最近 10 批，可配置 1–100 批。清空「我的」仍保留聊天记录与设置/API Key；清空「别人」会删除别人的聊天记录；清空「全部」会删除全部业务数据与设置/API Key/聊天记录，但保留回收站快照与审计。</p>' +
        '<div class="row gap wrap v2-data-btns">' +
          '<button type="button" class="btn ghost small" data-v2-action="clear-my">清空我的数据</button>' +
          '<button type="button" class="btn ghost small" data-v2-action="clear-others">清空别人数据</button>' +
          '<button type="button" class="btn danger small" data-v2-action="clear-all">清空全部数据</button>' +
        '</div>' + warnHtml +
        '<div class="v2-recycle">' +
          '<div class="v2-recycle-head"><h3>回收站 / 可恢复快照 <span class="v2-count">' + snapshots.length + '</span></h3>' +
          '<label class="v2-limit">保留批次 <input id="v2RecycleLimit" class="v2-number" type="number" min="1" max="100" value="' + limit + '"> 批</label></div>' +
          '<p class="hint">快照仅保存在本机 IndexedDB（包含时间表配图/声音档案元数据等大对象，不挤占 localStorage）；恢复不会删除快照，只有彻底删除或超过保留批次自动裁剪才物理抹除。</p>' +
          '<div class="v2-snap-list">' + recycleHtml + '</div>' +
        '</div>' +
        '<div class="v2-backup">' +
          '<h3>完整备份 / 导入恢复</h3>' +
          '<p class="hint">导出会把完整备份（人物、时间表、记忆、共同经历关联、声音档案元数据、聊天记录、回收站快照、审计与偏好）保存到本机文件（下载/VoiceMate-backups 或浏览器下载）。<b>备份不包含 API Key/Token</b>，也不含原始录音/音频；仅本机生成，不上传网络。导入会用备份替换当前本机数据，并在导入前自动为当前数据创建快照；本机当前已填写的 API Key 会保留。</p>' +
          '<div class="row gap wrap v2-data-btns">' +
            '<button type="button" class="btn ghost small" data-v2-action="export-backup">导出完整备份</button>' +
            '<button type="button" class="btn ghost small" data-v2-action="import-backup">导入备份恢复</button>' +
            '<input type="file" id="v2ImportFile" accept=".json,application/json" hidden>' +
          '</div>' +
        '</div>' +
        '<div class="v2-audit"><h3>删除审计</h3>' + auditListHtml(deletionLogs, '暂无删除记录。', 'deletion') + '</div>' +
        '<div class="v2-audit"><h3>恢复审计</h3>' + auditListHtml(restoreLogs, '暂无恢复记录。', 'restore') + '</div>' +
        '<div class="v2-audit"><h3>彻底删除审计</h3>' + auditListHtml(hardLogs, '暂无彻底删除记录。', 'hard') + '</div>' +
        '<div class="v2-audit"><h3>注入审计</h3>' + injAuditHtml + '</div>' +
      '</section>';

    syncFolderView();
    renderLifeExcelModals();
  }

  /* ---------------- 时间线 Excel 导入导出 ---------------- */
  function setLifeExcelStatus(msg) {
    try { var el = document.getElementById('lifeExcelStatus'); if (el) el.textContent = String(msg || ''); } catch (e) {}
  }
  function renderLifeExcelModals() {
    if (!modalsEl) modalsEl = document.getElementById('settingsModals');
    if (!modalsEl) return;
    if (!lifeExcelPreview) { modalsEl.innerHTML = ''; return; }
    var p = lifeExcelPreview;
    var events = p.events || [];
    var skipped = p.skipped || [];
    var listHtml = events.slice(0, 20).map(function (e) {
      var timeText = '';
      try { timeText = window.LifeExcel ? LifeExcel.formatEntryLabel(e) : ''; } catch (err) {}
      return '<li><b>' + esc(e.title || '') + '</b><span>' + esc(timeText) + '</span></li>';
    }).join('');
    var skipHtml = '';
    if (skipped.length) {
      skipHtml = '<div class="lifeexcel-preview-skip">跳过 ' + skipped.length + ' 行：' +
        skipped.slice(0, 6).map(function (s) { return '第 ' + s.row + ' 行（' + s.reason + '）'; }).join('；') +
        (skipped.length > 6 ? ' …' : '') + '</div>';
    }
    var moreHtml = events.length > 20 ? '<div class="lm-hint">仅预览前 20 条，共 ' + events.length + ' 条事件。</div>' : '';
    modalsEl.innerHTML =
      '<div class="vm2-overlay lifeexcel-overlay" role="dialog" aria-modal="true">' +
        '<div class="vm2-dialog lifeexcel-dialog">' +
          '<h3>确认导入时间线事件</h3>' +
          '<p>文件：' + esc(p.name || '未命名表格') + '　·　识别到 <b>' + events.length + '</b> 条人生事件' +
            (p.emptyRows ? '　·　空白行 ' + p.emptyRows : '') + '</p>' +
          skipHtml +
          (events.length ? '<ul class="lifeexcel-preview-list">' + listHtml + '</ul>' + moreHtml : '<div class="mm-empty">没有可导入的事件。</div>') +
          '<p class="lm-hint">追加：保留现有时间线记录并新增；覆盖：仅替换现有「人生事件」，倒计时与正计时保持不变；覆盖前会自动创建可恢复快照。导入后自动同步时间线与人生年历。</p>' +
          '<div class="vm2-dialog-actions">' +
            '<button type="button" class="vm2-btn ghost" data-v2-action="life-import-cancel"' + (lifeExcelBusy ? ' disabled' : '') + '>取消</button>' +
            '<button type="button" class="vm2-btn primary" data-v2-action="life-import-append"' + (lifeExcelBusy || !events.length ? ' disabled' : '') + '>追加导入</button>' +
            '<button type="button" class="vm2-btn danger" data-v2-action="life-import-overwrite"' + (lifeExcelBusy || !events.length ? ' disabled' : '') + '>覆盖现有时间线事件</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }
  async function startLifeExcelImport() {
    if (lifeExcelBusy) return;
    if (!window.VoiceMateNative || typeof window.VoiceMateNative.pickSpreadsheet !== 'function') {
      VoiceUI.toast('Excel 导入仅支持在声伴 Android App 中使用', 'error'); return;
    }
    lifeExcelBusy = true;
    setLifeExcelStatus('正在打开系统文件选择器…');
    try {
      var res = String(window.VoiceMateNative.pickSpreadsheet() || '');
      if (res.indexOf('ERROR:') === 0) {
        lifeExcelBusy = false;
        setLifeExcelStatus('打开失败：' + res.slice(6));
        VoiceUI.toast('无法打开文件选择器：' + res.slice(6), 'error');
      }
    } catch (err) {
      lifeExcelBusy = false;
      setLifeExcelStatus('打开失败：' + ((err && err.message) || err));
      VoiceUI.toast('无法打开文件选择器', 'error');
    }
  }
  async function startLifeExcelExport() {
    if (lifeExcelBusy) return;
    if (!window.VoiceMateNative || typeof window.VoiceMateNative.exportSpreadsheet !== 'function') {
      VoiceUI.toast('Excel 导出仅支持在声伴 Android App 中使用', 'error'); return;
    }
    if (!window.LifeExcel) { VoiceUI.toast('Excel 模块未加载', 'error'); return; }
    lifeExcelBusy = true;
    setLifeExcelStatus('正在准备导出数据…');
    try {
      var rows = await LifeExcel.exportRows();
      var d = new Date();
      var stamp = d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
      var filename = 'VoiceMate-timeline-' + stamp + '.xlsx';
      var res = String(window.VoiceMateNative.exportSpreadsheet(filename, JSON.stringify(rows)) || '');
      if (res.indexOf('ERROR:') === 0) {
        lifeExcelBusy = false;
        setLifeExcelStatus('导出失败：' + res.slice(6));
        VoiceUI.toast('导出失败：' + res.slice(6), 'error');
      } else {
        setLifeExcelStatus('正在打开系统保存选择器…');
      }
    } catch (err) {
      lifeExcelBusy = false;
      setLifeExcelStatus('导出失败：' + ((err && err.message) || err));
      VoiceUI.toast('导出失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function runLifeImport(mode) {
    if (lifeExcelBusy || !lifeExcelPreview || !window.LifeExcel) return;
    lifeExcelBusy = true;
    renderLifeExcelModals();
    setLifeExcelStatus('正在导入 ' + (lifeExcelPreview.events || []).length + ' 条事件…');
    try {
      var result = await LifeExcel.importEvents(lifeExcelPreview.events, mode === 'overwrite' ? 'overwrite' : 'append');
      var msg = '已导入 ' + result.imported + ' 条人生事件' + (result.deleted ? '（覆盖了 ' + result.deleted + ' 条旧事件，已创建可恢复快照）' : '') + (result.failed ? '，失败 ' + result.failed + ' 条' : '');
      lifeExcelPreview = null;
      lifeExcelBusy = false;
      setLifeExcelStatus(msg);
      VoiceUI.toast(msg, result.failed ? 'error' : 'ok');
      await render();
      renderLifeExcelModals();
    } catch (err) {
      lifeExcelBusy = false;
      renderLifeExcelModals();
      setLifeExcelStatus('导入失败：' + ((err && err.message) || err));
      VoiceUI.toast('导入失败：' + ((err && err.message) || err), 'error');
    }
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function handleNativeImportResult(payload) {
    lifeExcelBusy = false;
    if (!payload) { setLifeExcelStatus('导入已取消'); return; }
    if (payload.cancelled) { setLifeExcelStatus('已取消导入'); return; }
    if (!payload.ok) {
      var err = payload.error || '解析失败';
      setLifeExcelStatus(err);
      VoiceUI.toast(err, 'error');
      return;
    }
    if (!window.LifeExcel) { setLifeExcelStatus('Excel 模块未加载'); VoiceUI.toast('Excel 模块未加载', 'error'); return; }
    var parsed = LifeExcel.parseRows(payload.rows || []);
    if (!parsed.events.length) {
      var skippedText = (parsed.skipped || []).slice(0, 3).map(function (s) { return '第 ' + s.row + ' 行（' + s.reason + '）'; }).join('；');
      var msg = '没有识别到可导入的事件' + (skippedText ? '；跳过：' + skippedText : '');
      setLifeExcelStatus(msg);
      VoiceUI.toast(msg, 'error');
      return;
    }
    lifeExcelPreview = {
      name: payload.name || '未命名表格',
      events: parsed.events,
      skipped: parsed.skipped,
      emptyRows: parsed.emptyRows,
      totalRows: parsed.totalRows,
      mode: parsed.mode
    };
    setLifeExcelStatus('识别到 ' + parsed.events.length + ' 条事件' + ((parsed.skipped || []).length ? '，跳过 ' + parsed.skipped.length + ' 行' : '') + '，请确认导入方式');
    renderLifeExcelModals();
  }
  function handleNativeExportResult(payload) {
    lifeExcelBusy = false;
    if (!payload) { setLifeExcelStatus('导出已取消'); return; }
    if (payload.cancelled) { setLifeExcelStatus('已取消导出'); return; }
    if (!payload.ok) {
      var err = payload.error || '导出失败';
      setLifeExcelStatus(err);
      VoiceUI.toast(err, 'error');
      return;
    }
    var msg = '已导出 Excel：' + (payload.filename || '') + '（共 ' + (payload.rows || 0) + ' 行，含表头）';
    setLifeExcelStatus(msg);
    VoiceUI.toast(msg, 'ok');
  }

  async function onRootClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-v2-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-v2-action');
    if (action === 'import-life-excel') { void startLifeExcelImport(); return; }
    if (action === 'export-life-excel') { void startLifeExcelExport(); return; }
    if (action === 'life-import-cancel') {
      if (lifeExcelBusy) return;
      lifeExcelPreview = null; renderLifeExcelModals(); setLifeExcelStatus('已取消导入'); return;
    }
    if (action === 'life-import-append') { void runLifeImport('append'); return; }
    if (action === 'life-import-overwrite') { void runLifeImport('overwrite'); return; }
    if (action === 'clear-my') {
      if (!await VoiceUI.confirm({ title: '清空我的数据？', message: '将先自动创建可恢复快照移入回收站，再清空我的时间表、记忆、声音档案与人物资料，并写入删除审计；设置/API Key/聊天记录与别人数据保留。之后可在回收站恢复。', okText: '清空我的' })) return;
      btn.disabled = true;
      try { await VoiceAdmin.clearMy(); VoiceUI.toast('已移入回收站，可恢复', 'ok'); setTimeout(function () { location.reload(); }, 600); }
      catch (err) { btn.disabled = false; VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error'); }
    } else if (action === 'clear-others') {
      if (!await VoiceUI.confirm({ title: '清空别人数据？', message: '将先自动创建可恢复快照移入回收站，再清空所有其他人物及其独立时间表、记忆、声音档案、未归属池、待确认队列与别人聊天记录，并解除共同经历关联（我的侧主记录保留，不自动生成备注）。之后可在回收站恢复。', okText: '清空别人' })) return;
      btn.disabled = true;
      try { await VoiceAdmin.clearOthers(); VoiceUI.toast('已移入回收站，可恢复', 'ok'); setTimeout(function () { location.reload(); }, 600); }
      catch (err) { btn.disabled = false; VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error'); }
    } else if (action === 'clear-all') {
      if (!await VoiceUI.confirm({ title: '清空全部数据？', message: '将先自动创建可恢复快照移入回收站，再清空全部人物、时间表、记忆、关联、声音档案、待确认队列、注入日志、设置/API Key/聊天记录与旧版备份；回收站快照与审计保留。之后可在回收站恢复。', okText: '清空全部' })) return;
      btn.disabled = true;
      try { await VoiceAdmin.clearAll(); VoiceUI.toast('已移入回收站，可恢复', 'ok'); setTimeout(function () { location.reload(); }, 600); }
      catch (err) { btn.disabled = false; VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error'); }
    } else if (action === 'restore-snapshot') {
      var sid = btn.getAttribute('data-id');
      var snap = null;
      try {
        var list = await VoiceDB.listRecycleSnapshots();
        snap = (list || []).filter(function (x) { return x.id === sid; })[0] || null;
      } catch (err2) {}
      var scope = snap ? snap.scope : '';
      var msg = '恢复后会把该快照中的数据写回本机';
      if (scope === 'all' || scope === 'pre_import') msg = '该快照是全量快照，恢复后将用快照替换当前全部业务数据；当前数据不会被自动备份，请确认是否继续';
      else if (scope === 'other_data') msg = '将恢复其他人物及其独立数据、未归属池、别人聊天记录与共同经历关联；当前我的侧数据保留';
      else if (scope === 'self_data') msg = '将恢复我的时间表、记忆、声音档案与人物资料；当前我的侧其他改动可能被快照覆盖';
      msg += '。快照仍会保留在回收站中，可再次恢复或彻底删除。';
      if (!await VoiceUI.confirm({ title: '恢复这个可恢复快照？', message: msg, okText: '恢复' })) return;
      btn.disabled = true;
      try {
        await VoiceDB.restoreRecycleSnapshot(sid);
        VoiceUI.toast('已从快照恢复数据，正在重新加载…', 'ok');
        setTimeout(function () { location.reload(); }, 700);
      } catch (err) { btn.disabled = false; VoiceUI.toast('恢复失败：' + ((err && err.message) || err), 'error'); }
    } else if (action === 'hard-delete-snapshot') {
      var hid = btn.getAttribute('data-id');
      if (!await VoiceUI.confirm({ title: '彻底删除这个快照？', message: '这是二次确认：彻底删除会永久物理抹除该快照中的全部数据，之后无法恢复，并写入彻底删除审计。确定继续？', okText: '彻底删除' })) return;
      btn.disabled = true;
      try {
        await VoiceDB.permanentlyDeleteSnapshot(hid);
        VoiceUI.toast('已彻底删除该快照', 'ok');
        await render();
      } catch (err) { btn.disabled = false; VoiceUI.toast('彻底删除失败：' + ((err && err.message) || err), 'error'); }
    } else if (action === 'export-backup') {
      if (!window.Backup) { VoiceUI.toast('备份模块未加载', 'error'); return; }
      try { btn.disabled = true; await Backup.exportNow(); } finally { try { btn.disabled = false; } catch (e) {} }
    } else if (action === 'import-backup') {
      var input = document.getElementById('v2ImportFile');
      if (input) input.click();
    }
  }
  async function onRootChange(e) {
    var el = e.target; if (!el) return;
    if (el.id === 'v2MemoryInjection') {
      try {
        await VoiceDB.setPreferences({ memoryInjection: !!el.checked });
        VoiceUI.toast(el.checked ? '已开启记忆注入' : '已关闭记忆注入', 'ok');
      } catch (err) { VoiceUI.toast('保存失败：' + ((err && err.message) || err), 'error'); }
    } else if (el.id === 'v2ExtractionEnabled') {
      try {
        await VoiceDB.setPreferences({ extractionEnabled: !!el.checked });
        VoiceUI.toast(el.checked ? '已开启自动抽取（仅进入待确认队列）' : '已关闭自动抽取', 'ok');
      } catch (err) { VoiceUI.toast('保存失败：' + ((err && err.message) || err), 'error'); }
    } else if (el.id === 'v2RecycleLimit') {
      try {
        var n = parseInt(el.value, 10);
        await VoiceDB.setRecycleLimit(n);
        VoiceUI.toast('已设置回收站保留 ' + n + ' 批快照', 'ok');
        await render();
      } catch (err) { VoiceUI.toast('设置失败：' + ((err && err.message) || err), 'error'); await render(); }
    } else if (el.id === 'v2ImportFile') {
      var file = el.files && el.files[0];
      el.value = '';
      if (!file) return;
      if (!window.Backup) { VoiceUI.toast('备份模块未加载', 'error'); return; }
      await Backup.importFile(file);
    }
  }
  function init() {
    viewRoot = document.getElementById('view-settings');
    memoryRoot = document.getElementById('settingsMemoryRoot');
    dataRoot = document.getElementById('settingsDataRoot');
    folderHome = document.getElementById('settingsFolderHome');
    folderNav = document.getElementById('settingsFolderNav');
    folderBody = document.getElementById('settingsFolderBody');
    subIndexEl = document.getElementById('settingsFolderSubIndex');
    modalsEl = document.getElementById('settingsModals');
    window.VoiceSpreadsheet = {
      onImportResult: function (jsonStr) {
        try { handleNativeImportResult(JSON.parse(jsonStr)); }
        catch (err) { lifeExcelBusy = false; VoiceUI.toast('读取导入结果失败', 'error'); }
      },
      onExportResult: function (jsonStr) {
        try { handleNativeExportResult(JSON.parse(jsonStr)); }
        catch (err) { lifeExcelBusy = false; VoiceUI.toast('读取导出结果失败', 'error'); }
      }
    };
    if (!viewRoot) return;
    if (!bound) {
      bound = true;
      viewRoot.addEventListener('click', function (e) { void onRootClick(e); });
      viewRoot.addEventListener('change', function (e) { void onRootChange(e); });
    }
    if (!folderBody) return;
    bindFolders();
    void render();
  }
  async function refresh() { try { await render(); } catch (e) {} }
  function handleBack() {
    if (lifeExcelPreview) {
      if (lifeExcelBusy) return true;
      lifeExcelPreview = null; renderLifeExcelModals(); setLifeExcelStatus('已取消导入'); return true;
    }
    if (!folderBody) return false;
    if (folderState.sub) { folderState.sub = null; syncFolderView(); return true; }
    if (folderState.folder) { renderFolderHome(); return true; }
    return false;
  }
  window.SettingsV2 = { init: init, refresh: refresh, handleBack: handleBack };
})();
