/* 声伴 VoiceMate · 设置页 v2 扩展（P0）：时间格式 / 记忆注入开关 / 清空我的/别人/全部 / 删除审计 */
(function () {
  'use strict';
  if (window.SettingsV2) return;
  var root = null, bound = false;
  var C = window.VoiceConst;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function scopeLabel(scope) {
    var m = { persona: '删除人物（级联）', self_data: '清空我的数据', other_data: '清空别人数据', all: '清空全部数据', life_entry: '删除时间表记录', memory_item: '删除记忆', voice_profile: '删除声音档案', shared_unlink: '解除共同经历关联' };
    return m[scope] || scope;
  }
  async function render() {
    if (!root) root = document.getElementById('settingsV2');
    if (!root) return;
    var prefs = {};
    try { prefs = await VoiceDB.getPreferences(); } catch (e) {}
    var fmt = prefs.timeFormat || 'ymd';
    var logs = [];
    try { logs = await VoiceDB.listDeletionLogs(30); } catch (e) {}
    var injLogs = [], personas = [];
    try { injLogs = await VoiceDB.listInjectionLogs(25); } catch (e) {}
    try { personas = await VoiceDB.listPersonas(); } catch (e) {}
    var personaMap = {};
    (personas || []).forEach(function (p) { personaMap[p.id] = p.kind === 'self' ? '我的分身' : p.display_name; });
    var injection = prefs.memoryInjection !== false;
    var extractionEnabled = prefs.extractionEnabled !== false;
    var warnings = [];
    try { warnings = JSON.parse((await VoiceDB.getMeta('migration_v2_warnings')) || '[]') || []; } catch (e) {}
    warnings = (warnings || []).filter(function (w) { return String(w).indexOf('userId') < 0; });
    var fmtOpts = C.TIME_FORMATS.map(function (f) { return '<option value="' + f.id + '"' + (f.id === fmt ? ' selected' : '') + '>' + esc(f.label) + '</option>'; }).join('');
    var auditHtml;
    if (!logs.length) auditHtml = '<div class="mm-empty">暂无删除记录。</div>';
    else {
      auditHtml = '<ul class="v2-audit-list">' + logs.map(function (l) {
        var dt = l.deleted_at ? String(l.deleted_at).slice(0, 10) : '';
        return '<li><span class="v2-audit-scope">' + esc(scopeLabel(l.scope)) + '</span>' +
          '<span class="v2-audit-target">' + esc(l.target_id || '—') + '</span>' +
          '<span class="v2-audit-time">' + esc(TimeFmt.formatAbs(dt, 'ymd_week')) + '</span></li>';
      }).join('') + '</ul>';
    }
    function injStatusLabel(st) {
      return ({ ok: '已注入', empty: '无可注入', timeout: '超时静默降级', error: '失败静默降级', disabled: '已关闭', blocked: '授权已撤销/跳过' })[st] || st || '—';
    }
    var injAuditHtml;
    if (!injLogs.length) injAuditHtml = '<div class="mm-empty">暂无注入记录（关闭记忆注入时不记录）。</div>';
    else {
      injAuditHtml = '<ul class="v2-audit-list">' + injLogs.map(function (l) {
        var dt = l.created_at ? String(l.created_at).slice(0, 10) : '';
        var mode = l.mode === 'call' ? '通话' : '聊天';
        var detail = (l.char_count || 0) + ' 字 · ' + (l.memory_count || 0) + ' 记忆 · ' + (l.entry_count || 0) + ' 时间表';
        return '<li><span class="v2-audit-scope">' + esc(injStatusLabel(l.status)) + ' · ' + esc(mode) + '</span>' +
          '<span class="v2-audit-target">' + esc(personaMap[l.persona_id] || l.persona_id || '—') + ' · ' + esc(detail) + '</span>' +
          '<span class="v2-audit-time">' + esc(dt ? TimeFmt.formatAbs(dt, 'ymd_week') : '') + '</span></li>';
      }).join('') + '</ul>';
    }
    var warnHtml = '';
    if (warnings && warnings.length) {
      warnHtml = '<div class="v2-warn">旧数据迁移提示：' + esc(warnings.slice(0, 3).join('；')) + (warnings.length > 3 ? ' …' : '') + '</div>';
    }
    root.innerHTML =
      '<section class="card v2-card">' +
        '<div class="card-head"><div><h2>时间与记忆</h2><p class="sub">统一控制时间表显示与记忆注入</p></div></div>' +
        '<label class="field"><span>时间显示格式</span><select id="v2TimeFormat">' + fmtOpts + '</select></label>' +
        '<p class="hint">全局唯一开关：年月日 / 年月周天 / 年月 / 月日 / 仅天数 / 科幻紧凑。过去事件显示「已过去 X」，未来倒计时显示「距还有 X」；2/29 在平年按 2/28 处理；点击卡片不切换格式。</p>' +
        '<label class="v2-check-row"><input type="checkbox" id="v2MemoryInjection"' + (injection ? ' checked' : '') + '><span>在对话/语音通话中注入已记录的记忆、时间表与共同经历（≤400 字；超时静默降级；关闭后不注入、不记录注入日志）</span></label>' +
        '<label class="v2-check-row"><input type="checkbox" id="v2ExtractionEnabled"' + (extractionEnabled ? ' checked' : '') + '><span>对话后自动抽取记忆候选（低置信度/无原文依据不存；只进入待确认队列，不直接写入记忆；默认开启，可随时关闭以节省调用）</span></label>' +
      '</section>' +
      '<section class="card v2-card">' +
        '<div class="card-head"><div><h2>数据与删除</h2><p class="sub">物理删除 + 删除审计，无法恢复</p></div></div>' +
        '<p class="hint">「清空我的」删除我的时间表、记忆、声音档案与人物资料；「清空别人」删除所有其他人物及其独立数据、未归属池，我的侧共同经历保留并解除关联；「清空全部」删除全部业务数据与设置/API Key/聊天记录，仅保留删除审计。</p>' +
        '<div class="row gap wrap v2-data-btns">' +
          '<button type="button" class="btn ghost small" data-v2-action="clear-my">清空我的数据</button>' +
          '<button type="button" class="btn ghost small" data-v2-action="clear-others">清空别人数据</button>' +
          '<button type="button" class="btn danger small" data-v2-action="clear-all">清空全部数据</button>' +
        '</div>' + warnHtml +
        '<div class="v2-audit"><h3>删除审计</h3>' + auditHtml + '</div>' +
        '<div class="v2-audit"><h3>注入审计</h3>' + injAuditHtml + '</div>' +
      '</section>';
  }
  async function onRootClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-v2-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-v2-action');
    if (action === 'clear-my') {
      if (!await VoiceUI.confirm({ title: '清空我的数据？', message: '将物理删除我的时间表、记忆、声音档案与人物资料，并写入删除审计；设置/API Key/聊天记录与别人数据保留。无法恢复。', okText: '清空我的' })) return;
      btn.disabled = true;
      try { await VoiceAdmin.clearMy(); VoiceUI.toast('已清空我的数据', 'ok'); setTimeout(function () { location.reload(); }, 500); }
      catch (err) { btn.disabled = false; VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error'); }
    } else if (action === 'clear-others') {
      if (!await VoiceUI.confirm({ title: '清空别人数据？', message: '将物理删除所有其他人物及其独立时间表、记忆、声音档案、未归属池与待确认队列，并解除共同经历关联（我的侧主记录保留，不自动生成备注）；写入删除审计。无法恢复。', okText: '清空别人' })) return;
      btn.disabled = true;
      try { await VoiceAdmin.clearOthers(); VoiceUI.toast('已清空别人数据', 'ok'); setTimeout(function () { location.reload(); }, 500); }
      catch (err) { btn.disabled = false; VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error'); }
    } else if (action === 'clear-all') {
      if (!await VoiceUI.confirm({ title: '清空全部数据？', message: '将物理删除全部人物、时间表、记忆、关联、声音档案、待确认队列、注入日志、设置/API Key/聊天记录与旧版备份，仅保留删除审计。无法恢复。', okText: '清空全部' })) return;
      btn.disabled = true;
      try { await VoiceAdmin.clearAll(); VoiceUI.toast('已清空全部数据', 'ok'); setTimeout(function () { location.reload(); }, 600); }
      catch (err) { btn.disabled = false; VoiceUI.toast('清空失败：' + ((err && err.message) || err), 'error'); }
    }
  }
  async function onRootChange(e) {
    var el = e.target; if (!el) return;
    if (el.id === 'v2TimeFormat') {
      try {
        await VoiceDB.setPreferences({ timeFormat: el.value });
        VoiceUI.toast('已切换时间显示格式', 'ok');
        try { await LifeModule.refresh(); } catch (x) {}
        try { await MemoryModule.refresh(); } catch (x) {}
      } catch (err) { VoiceUI.toast('保存失败：' + ((err && err.message) || err), 'error'); }
    } else if (el.id === 'v2MemoryInjection') {
      try {
        await VoiceDB.setPreferences({ memoryInjection: !!el.checked });
        VoiceUI.toast(el.checked ? '已开启记忆注入' : '已关闭记忆注入', 'ok');
      } catch (err) { VoiceUI.toast('保存失败：' + ((err && err.message) || err), 'error'); }
    } else if (el.id === 'v2ExtractionEnabled') {
      try {
        await VoiceDB.setPreferences({ extractionEnabled: !!el.checked });
        VoiceUI.toast(el.checked ? '已开启自动抽取（仅进入待确认队列）' : '已关闭自动抽取', 'ok');
      } catch (err) { VoiceUI.toast('保存失败：' + ((err && err.message) || err), 'error'); }
    }
  }
  function init() {
    root = document.getElementById('settingsV2');
    if (!root || bound) { if (root && !bound) render(); return; }
    bound = true;
    root.addEventListener('click', function (e) { void onRootClick(e); });
    root.addEventListener('change', function (e) { void onRootChange(e); });
    void render();
  }
  async function refresh() { try { await render(); } catch (e) {} }
  window.SettingsV2 = { init: init, refresh: refresh };
})();
