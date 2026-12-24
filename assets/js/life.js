/*
 * 声伴 VoiceMate · 板块 A：人生时间表（独立模块）
 * 数据默认私有、仅保存在本机；不依赖主流程；存储/图片失败时给出提示并保留当前内容。
 */
(function () {
  'use strict';
  if (window.LifeModule) return;

  var TYPES = {
    countdown: { label: '倒计时', hint: '填目标日期，显示还有多少天' },
    elapsed: { label: '正计时', hint: '填起点日期，显示至今多少天' },
    event: { label: '人生事件', hint: '发生的事；也可以填未来的计划或心愿' }
  };

  var ui = {
    view: 'countdown', screen: 'home', id: null, draft: null,
    confirm: null, birthOpen: false, imgBusy: false,
    ownerPersonaId: '', scope: 'self', theme: 'normal', fmt: 'ymd'
  };
  var state = { userId: '', birthDate: '', entries: [], ownerPersonaId: '', scope: 'self', ownerName: '', ownerConsent: true, selfId: '', personas: [], shareMap: {} };
  var root = null;
  var mountSeq = 0;
  var toastEl = null, toastTimer = null;

  /* ---------------- 基础工具 ---------------- */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function pad2(n) { return TimeFmt.pad2(n); }
  function todayStr() { return TimeFmt.todayStr(); }
  function parseYMD(s) { return TimeFmt.parseYMD(s); }
  function daysBetween(a, b) { return TimeFmt.daysBetween(a, b); }
  function nowISO() { return new Date().toISOString(); }
  function emitDataChanged() {
    try { document.dispatchEvent(new CustomEvent('vm2-data-changed', { detail: { type: 'life', ownerPersonaId: state.ownerPersonaId, scope: ui.scope } })); } catch (e) {}
  }
  function fmtCurrent() { return 'ymd'; }
  function fmtCN(s) { return TimeFmt.formatYMD(s) || (s || ''); }
  function fmtDate(s) { return fmtCN(s); }
  function relativePhrase(s, today) { return TimeFmt.diffPhrase(s, today || todayStr()); }
  function periodText(fromStr, toStr) { return TimeFmt.formatPeriod(TimeFmt.periodBetween(fromStr, toStr)); }
  function lunarLabel(e) { try { return window.LunarCal ? LunarCal.label(e.lunar_month, e.lunar_day, !!e.lunar_is_leap) : ''; } catch (err) { return ''; } }
  function lunarNextForEntry(e, fromYmd) { try { return window.LunarCal ? LunarCal.nextLunarOccurrence({ month: e.lunar_month, day: e.lunar_day, isLeap: !!e.lunar_is_leap, fromYmd: fromYmd || todayStr() }) : null; } catch (err) { return null; } }
  function lunarPrevForEntry(e, beforeYmd) { try { return window.LunarCal ? LunarCal.prevLunarOccurrence({ month: e.lunar_month, day: e.lunar_day, isLeap: !!e.lunar_is_leap, beforeYmd: beforeYmd || todayStr() }) : null; } catch (err) { return null; } }
  function lunarPreviewText(d) {
    if (!window.LunarCal) return '农历模块未加载';
    var lm = parseInt(d.lunar_month, 10); var ld = parseInt(d.lunar_day, 10);
    if (!(lm >= 1 && lm <= 12) || !(ld >= 1 && ld <= 30)) return '请选择农历月份与日期';
    var nx = LunarCal.nextLunarOccurrence({ month: lm, day: ld, isLeap: !!d.lunar_is_leap, fromYmd: todayStr() });
    if (!nx) return '无法换算该农历日期（可能超出 1900–2100 支持范围，或该闰月在支持范围内不存在）';
    var note = nx.clamped ? '（该年农历小月无三十，按廿九处理）' : '';
    return '农历' + LunarCal.monthLabel(lm, !!d.lunar_is_leap) + LunarCal.dayLabel(ld) + ' · 下次对应的阳历日期：' + fmtCN(nx.solar) + note + '（农历' + nx.lunar.year + '年' + LunarCal.monthLabel(nx.lunar.month, nx.lunar.isLeap) + LunarCal.dayLabel(nx.lunar.day) + '）';
  }
  function lunarEditHint(d) {
    var nx = window.LunarCal ? LunarCal.nextLunarOccurrence({ month: parseInt(d.lunar_month, 10), day: parseInt(d.lunar_day, 10), isLeap: !!d.lunar_is_leap, fromYmd: todayStr() }) : null;
    return nx ? nx : null;
  }
  function yearProgress(today) {
    var p = parseYMD(today || todayStr()); if (!p) return 0;
    var start = Date.UTC(p.y, 0, 1), end = Date.UTC(p.y + 1, 0, 1), now = Date.UTC(p.y, p.m - 1, p.d);
    return Math.max(0, Math.min(1, (now - start) / Math.max(1, end - start)));
  }
  function nextOccurrence(dateStr) { return TimeFmt.nextYearly(dateStr, todayStr()); }
  function parseJsonArr(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') { try { var a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch (e) {} }
    return [];
  }
  async function reloadData() {
    state.userId = await VoiceDB.getUserId();
    ui.fmt = 'ymd';
    state.ownerPersonaId = ui.ownerPersonaId;
    state.scope = ui.scope;
    var selfP = await VoiceDB.getSelfPersona();
    state.selfId = selfP ? selfP.id : '';
    state.personas = (await VoiceDB.listPersonas()).filter(function (p) { return p.kind !== 'self'; });
    var rows = ui.scope === 'self' ? await VoiceDB.listOwnedLifeEntries(ui.ownerPersonaId) : await VoiceDB.listLifeEntriesForPersona(ui.ownerPersonaId);
    state.shareMap = {};
    for (var li = 0; li < rows.length; li++) {
      var lks = await VoiceDB.listLinksForTarget('life_entry', rows[li].id);
      state.shareMap[rows[li].id] = (lks || []).filter(function (l) { return l.role === 'participant'; }).map(function (l) { return l.persona_id; });
    }
    state.entries = rows.map(function (r) {
      return Object.assign({}, r, {
        media_urls: parseJsonArr(r.media_urls),
        tags: parseJsonArr(r.tags),
        repeat_yearly: !!r.repeat_yearly,
        is_shared: !!r.is_shared,
        calendar_type: r.calendar_type === 'lunar' ? 'lunar' : 'solar',
        lunar_month: r.lunar_month || null,
        lunar_day: r.lunar_day || null,
        lunar_is_leap: !!r.lunar_is_leap
      });
    });
    if (ui.scope === 'self') {
      state.ownerName = '我'; state.ownerConsent = true;
      var prof = await VoiceDB.getPersonaProfile(ui.ownerPersonaId);
      state.birthDate = (prof && prof.birth_date) || '';
    } else {
      state.birthDate = '';
      var op = await VoiceDB.getPersona(ui.ownerPersonaId);
      state.ownerName = op ? op.display_name : '';
      state.ownerConsent = !!(op && op.consent_confirmed === 1);
    }
  }
  function getEntry(id) {
    for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === id) return state.entries[i];
    return null;
  }
  function convertedSourceMap() {
    var map = {};
    state.entries.forEach(function (e) { if (e.converted_from) map[e.converted_from] = e.id; });
    return map;
  }
  function linkedEventFor(countdownId) {
    for (var i = 0; i < state.entries.length; i++) {
      if (state.entries[i].converted_from === countdownId) return state.entries[i];
    }
    return null;
  }
  function countdownInfo(e) {
    var today = todayStr();
    if (e.entry_type === 'event' && e.repeat_yearly && parseYMD(e.occurred_at)) {
      var nx = nextOccurrence(e.occurred_at);
      if (!nx) return null;
      var total = daysBetween(nx.prev, nx.date);
      var passed = daysBetween(nx.prev, today);
      return { targetDate: nx.date, days: nx.days, overdue: false, repeat: true, progress: total > 0 ? Math.max(0, Math.min(1, passed / total)) : 0, anniversary: true };
    }
    if (e.entry_type !== 'countdown') return null;
    var isLunar = e.calendar_type === 'lunar';
    if (isLunar && e.repeat_yearly) {
      if (!window.LunarCal) return null;
      var nxL = lunarNextForEntry(e, today);
      if (!nxL) return null;
      var prevL = lunarPrevForEntry(e, today);
      var prevDate = prevL ? prevL.solar : null;
      var totL = prevDate ? daysBetween(prevDate, nxL.solar) : 0;
      var pasL = prevDate ? daysBetween(prevDate, today) : 0;
      return {
        targetDate: nxL.solar, days: nxL.days, overdue: false, repeat: true,
        progress: (totL > 0 && pasL >= 0) ? Math.max(0, Math.min(1, pasL / totL)) : 0,
        lunar: nxL.lunar, lunarClamped: nxL.clamped
      };
    }
    if (!parseYMD(e.target_date)) return null;
    if (e.repeat_yearly) {
      var ny = nextOccurrence(e.target_date);
      if (!ny) return null;
      var tot = daysBetween(ny.prev, ny.date);
      var pas = daysBetween(ny.prev, today);
      return { targetDate: ny.date, days: ny.days, overdue: false, repeat: true, progress: tot > 0 ? Math.max(0, Math.min(1, pas / tot)) : 0 };
    }
    var days = daysBetween(today, e.target_date);
    if (days == null) return null;
    var start = e.created_at ? String(e.created_at).slice(0, 10) : today;
    if (!parseYMD(start)) start = today;
    var total2 = daysBetween(start, e.target_date);
    var passed2 = daysBetween(start, today);
    var prog = total2 > 0 ? Math.max(0, Math.min(1, passed2 / total2)) : (days <= 0 ? 1 : 0);
    return { targetDate: e.target_date, days: days, overdue: days < 0, repeat: false, progress: prog };
  }
  function elapsedDays(e) {
    if (!parseYMD(e.occurred_at)) return null;
    return daysBetween(e.occurred_at, todayStr());
  }
  function upcomingItems() {
    var conv = convertedSourceMap();
    var list = [];
    state.entries.forEach(function (e) {
      if (e.entry_type === 'countdown') {
        if (conv[e.id]) return;
        var info = countdownInfo(e); if (!info || info.overdue) return;
        list.push({ e: e, info: info, kind: 'countdown' });
      } else if (e.entry_type === 'event' && e.repeat_yearly) {
        var info2 = countdownInfo(e); if (!info2) return;
        list.push({ e: e, info: info2, kind: 'anniversary' });
      }
    });
    list.sort(function (a, b) { return (a.info.days - b.info.days) || a.e.title.localeCompare(b.e.title); });
    return list;
  }
  function expiredCountdowns() {
    var conv = convertedSourceMap();
    var list = [];
    state.entries.forEach(function (e) {
      if (e.entry_type !== 'countdown' || e.repeat_yearly || conv[e.id]) return;
      var info = countdownInfo(e); if (!info || !info.overdue) return;
      list.push({ e: e, info: info });
    });
    list.sort(function (a, b) { return b.info.days - a.info.days; });
    return list;
  }

  /* ---------------- 轻 UI ---------------- */
  function toast(msg, kind) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'lm-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = String(msg == null ? '' : msg);
    toastEl.className = 'lm-toast show' + (kind === 'error' ? ' error' : kind === 'ok' ? ' ok' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (toastEl) toastEl.className = 'lm-toast'; }, Math.min(6000, 1900 + String(msg).length * 35));
  }
  function askConfirm(title, message, okText, fn) {
    ui.confirm = { title: title, message: message, okText: okText || '确定', fn: fn };
    render();
  }
  function scrollLifeTop() {
    try {
      var view = root ? root.closest('.view') : null;
      if (view) view.scrollTop = 0;
    } catch (e) {}
  }
  function ring(pct) {
    pct = Math.max(0, Math.min(1, Number(pct) || 0));
    var r = 42, c = 2 * Math.PI * r;
    var off = c * (1 - pct);
    return '<svg class="lm-ring" viewBox="0 0 100 100" aria-hidden="true">' +
      '<circle class="lm-ring-bg" cx="50" cy="50" r="' + r + '" fill="none" stroke-width="6"></circle>' +
      '<circle class="lm-ring-fg" cx="50" cy="50" r="' + r + '" fill="none" stroke-width="6" stroke-linecap="round" ' +
      'stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 50 50)"></circle></svg>';
  }

  /* ---------------- 倒计时首页 ---------------- */
  function renderHeroCard(x) {
    var e = x.e, info = x.info;
    var today = todayStr();
    var phrase = relativePhrase(info.targetDate, today);
    var isLunarCountdown = e.entry_type === 'countdown' && e.calendar_type === 'lunar';
    var sub = '';
    if (isLunarCountdown) {
      sub = lunarLabel(e);
      if (info.lunar && parseInt(e.lunar_day, 10) !== info.lunar.day) sub += '（下次按' + LunarCal.dayLabel(info.lunar.day) + '）';
      sub += ' · 下次阳历 ' + fmtCN(info.targetDate);
    } else if (info.anniversary || info.repeat) {
      sub = '每年 ' + TimeFmt.formatAbs(e.entry_type === 'event' ? e.occurred_at : e.target_date, 'md') + ' · 下次 ' + fmtCN(info.targetDate);
    } else {
      sub = fmtCN(info.targetDate);
    }
    var ringWord = info.days === 0 ? '当天' : (info.anniversary ? '纪念日' : '倒计时');
    var kind = info.anniversary ? '纪念日（每年重复）' : (info.repeat ? (isLunarCountdown ? '农历倒计时（每年重复）' : '倒计时（每年重复）') : (isLunarCountdown ? '农历倒计时' : '倒计时'));
    return '<button type="button" class="lm-hero-card" data-action="open-entry" data-id="' + esc(e.id) + '">' +
      '<div class="lm-hero-ring">' + ring(info.progress) +
      '<div class="lm-ring-center"><b class="lm-ring-word">' + ringWord + '</b></div></div>' +
      '<div class="lm-hero-info"><div class="lm-hero-title">' + esc(e.title) + '</div>' +
      '<div class="lm-hero-label lm-hero-period">' + esc(phrase) + '</div>' +
      '<div class="lm-hero-sub">' + esc(sub) + '</div>' +
      '<div class="lm-hero-kind">' + kind + '</div></div>' +
      '</button>';
  }
  function renderBirthCard() {
    if (ui.scope !== 'self') return '';
    var today = todayStr();
    var b = state.birthDate;
    if (b && parseYMD(b)) {
      var days = daysBetween(b, today);
      var pct = yearProgress(today);
      if (days == null || days < 0) days = 0;
      var phrase = relativePhrase(b, today);
      return '<div class="lm-birth-card">' +
        '<div class="lm-birth-left"><div class="lm-birth-kicker">出生至今</div>' +
        '<div class="lm-birth-days lm-birth-period">' + esc(phrase) + '</div>' +
        '<div class="lm-birth-sub">' + esc(fmtCN(b)) + ' · 今年已过 ' + Math.round(pct * 100) + '%</div></div>' +
        '<div class="lm-birth-right">' + ring(pct) + '</div>' +
        '<button type="button" class="lm-mini-link" data-action="open-birth">修改</button></div>';
    }
    return '<div class="lm-birth-card lm-birth-empty">' +
      '<div><div class="lm-birth-kicker">出生至今</div><div class="lm-birth-sub">设置出生日期后，按「已过去 X年X月X日」显示你来到世界的时间；只保存在本机。</div></div>' +
      '<button type="button" class="lm-btn tiny ghost" data-action="open-birth">设置出生日期</button></div>';
  }
  function renderCountdownView() {
    var today = todayStr();
    var up = upcomingItems();
    var ex = expiredCountdowns();
    var elapsed = state.entries.filter(function (e) { return e.entry_type === 'elapsed' && elapsedDays(e) != null; });
    elapsed.sort(function (a, b) { return (elapsedDays(b) - elapsedDays(a)) || a.title.localeCompare(b.title); });
    var conv = convertedSourceMap();
    var archived = state.entries.filter(function (e) { return e.entry_type === 'countdown' && conv[e.id] && linkedEventFor(e.id); });
    var h = '';
    h += renderBirthCard();
    h += '<section class="lm-section"><div class="lm-sec-head"><h3>倒计时与纪念日</h3><span class="lm-count">' + up.length + ' 个进行中</span></div>';
    if (up.length) {
      h += '<div class="lm-hero-scroll">' + up.map(renderHeroCard).join('') + '</div>';
    } else {
      h += '<div class="lm-empty small">还没有进行中的倒计时或纪念日。点击右上角「新建」创建一个。</div>';
    }
    h += '</section>';

    if (ex.length) {
      h += '<section class="lm-section"><div class="lm-sec-head"><h3>已到期</h3><span class="lm-count">' + ex.length + ' 个</span></div><div class="lm-list">';
      ex.forEach(function (x) {
        var e = x.e;
        h += '<div class="lm-card lm-card-row">' +
          '<button type="button" class="lm-card-main" data-action="open-entry" data-id="' + esc(e.id) + '">' +
          '<div class="lm-row-title">' + esc(e.title) + '</div>' +
          '<div class="lm-row-sub">' + esc(relativePhrase(e.target_date, today)) + ' · 目标 ' + esc(fmtCN(e.target_date)) + (e.calendar_type === 'lunar' ? ' · ' + esc(lunarLabel(e)) : '') + '</div></button>' +
          '<button type="button" class="lm-btn tiny primary" data-action="convert" data-id="' + esc(e.id) + '">转为事件</button></div>';
      });
      h += '</div></section>';
    }

    if (elapsed.length) {
      h += '<section class="lm-section"><div class="lm-sec-head"><h3>正计时</h3><span class="lm-count">' + elapsed.length + ' 个</span></div><div class="lm-elapsed-list">';
      elapsed.forEach(function (e) {
        var phrase = relativePhrase(e.occurred_at, today);
        h += '<button type="button" class="lm-elapsed-card" data-action="open-entry" data-id="' + esc(e.id) + '">' +
          '<div class="lm-elapsed-main"><div class="lm-row-title">' + esc(e.title) + '</div>' +
          '<div class="lm-row-sub">起点 ' + esc(fmtCN(e.occurred_at)) + '</div></div>' +
          '<div class="lm-elapsed-num lm-elapsed-period">' + esc(phrase) + '</div></button>';
      });
      h += '</div></section>';
    }

    if (archived.length) {
      h += '<section class="lm-section"><details class="lm-archive"><summary>已转为事件的原倒计时（' + archived.length + '，记录已保留）</summary><div class="lm-list">';
      archived.forEach(function (e) {
        var ev = linkedEventFor(e.id);
        h += '<button type="button" class="lm-card lm-card-row lm-archive-row" data-action="open-entry" data-id="' + esc(e.id) + '">' +
          '<div><div class="lm-row-title">' + esc(e.title) + '</div><div class="lm-row-sub">原目标 ' + esc(fmtCN(e.target_date)) + ' → 已转为事件' + (ev ? '「' + esc(ev.title) + '」' : '') + '</div></div></button>';
      });
      h += '</div></details></section>';
    }
    h += '<div class="lm-foot-note">所有内容仅保存在本机 · 默认私有 · 可随时删除</div>';
    return h;
  }

  /* ---------------- 时间线视图 ---------------- */
  function timelineItems() {
    var today = todayStr();
    var conv = convertedSourceMap();
    var items = [];
    state.entries.forEach(function (e) {
      if (e.entry_type === 'event') {
        if (!parseYMD(e.occurred_at)) return;
        items.push({ e: e, date: e.occurred_at, kind: 'event', year: e.occurred_at.slice(0, 4), future: daysBetween(today, e.occurred_at) > 0 });
      } else if (e.entry_type === 'elapsed') {
        if (!parseYMD(e.occurred_at)) return;
        items.push({ e: e, date: e.occurred_at, kind: 'elapsed', year: e.occurred_at.slice(0, 4), future: daysBetween(today, e.occurred_at) > 0 });
      } else if (e.entry_type === 'countdown') {
        if (conv[e.id]) return;
        var nx = countdownInfo(e); if (!nx) return;
        var d = nx.targetDate;
        // 非每年重复且已过期的目标仍按目标日显示在时间线；每年重复显示下一次日期
        items.push({ e: e, date: d, kind: 'countdown', year: d.slice(0, 4), future: daysBetween(today, d) >= 0 || nx.days > 0, info: nx });
      }
    });
    // 非每年重复已过期目标的 future 修正
    items.forEach(function (it) {
      if (it.kind === 'countdown' && it.e.entry_type === 'countdown' && !it.e.repeat_yearly) {
        it.future = daysBetween(today, it.e.target_date) > 0;
      }
    });
    items.sort(function (a, b) {
      if (a.date < b.date) return -1;
      if (a.date > b.date) return 1;
      var ca = a.e.created_at || '', cb = b.e.created_at || '';
      return ca < cb ? -1 : ca > cb ? 1 : 0;
    });
    return items;
  }
  function timelineCard(it) {
    var e = it.e, today = todayStr();
    var badges = [];
    var mainDate = it.date;
    var extra = relativePhrase(mainDate, today);
    var dateText = TimeFmt.formatYMD(mainDate) || mainDate;
    var rel = relativePhrase(mainDate, today);
    if (it.kind === 'event') {
      badges.push(it.future ? '计划 / 心愿' : '人生事件');
      if (e.repeat_yearly) badges.push('每年重复');
      extra = rel;
    } else if (it.kind === 'elapsed') {
      badges.push('正计时');
      extra = rel;
    } else if (it.kind === 'countdown') {
      badges.push(e.calendar_type === 'lunar' ? '农历倒计时' : '倒计时');
      if (e.repeat_yearly) badges.push('每年重复');
      extra = rel;
    }
    if (e.is_shared) badges.push('共同记录');
    if (e.detached_note) badges.push('有备注');
    var media = '';
    if (e.media_urls && e.media_urls.length) {
      media = '<div class="lm-card-media"><img src="' + esc(e.media_urls[0]) + '" alt="配图" loading="lazy"></div>';
    }
    var meta = '';
    if (e.emotion) meta += '<span class="lm-chip">' + esc(e.emotion) + '</span>';
    (e.tags || []).slice(0, 4).forEach(function (t) { meta += '<span class="lm-tag">#' + esc(t) + '</span>'; });
    return '<button type="button" class="lm-tl-card" data-action="open-entry" data-id="' + esc(e.id) + '">' +
      '<div class="lm-tl-date">' + esc(dateText) + (e.repeat_yearly ? '<span>每年</span>' : '') + '</div>' +
      '<div class="lm-tl-body"><div class="lm-tl-badges">' + badges.map(function (b) { return '<span class="lm-badge">' + esc(b) + '</span>'; }).join('') +
      (extra ? '<span class="lm-tl-extra">' + esc(extra) + '</span>' : '') + '</div>' +
      '<div class="lm-tl-title">' + esc(e.title) + '</div>' +
      (e.content ? '<div class="lm-tl-content">' + esc(e.content) + '</div>' : '') +
      media + (meta ? '<div class="lm-meta">' + meta + '</div>' : '') + '</div></button>';
  }
  function renderTimelineView() {
    var items = timelineItems();
    if (!items.length) {
      return '<div class="lm-empty">时间线还是空的。<br>记录过去的事、一个纪念日，或写下未来的计划与心愿；所有内容只保存在本机。</div>';
    }
    var counts = {};
    items.forEach(function (it) { counts[it.year] = (counts[it.year] || 0) + 1; });
    var today = todayStr();
    var nowP = parseYMD(today);
    var nowLabel = '今天 · ' + (nowP ? (nowP.y + '年' + nowP.m + '月' + nowP.d + '日') : today);
    var html = '';
    var curYear = null, curOpen = false, dividerDone = false;
    function closeYear() { if (curOpen) { html += '</div></section>'; curOpen = false; curYear = null; } }
    function openYear(y) {
      html += '<section class="lm-year"><div class="lm-year-head"><b>' + esc(y) + '</b><span>' + counts[y] + ' 条记录</span></div><div class="lm-axis">';
      curYear = y; curOpen = true;
    }
    items.forEach(function (it) {
      if (!dividerDone && it.future) {
        if (curOpen && curYear === it.year) {
          html += '<div class="lm-now-divider"><span>' + esc(nowLabel) + '</span></div>';
          dividerDone = true;
        } else {
          closeYear();
          html += '<div class="lm-now-divider standalone"><span>' + esc(nowLabel) + '</span></div>';
          dividerDone = true;
        }
      }
      if (!curOpen || curYear !== it.year) { closeYear(); openYear(it.year); }
      html += timelineCard(it);
    });
    closeYear();
    if (!dividerDone) html += '<div class="lm-now-divider standalone"><span>' + esc(nowLabel) + '</span></div>';
    return '<div class="lm-timeline">' + html + '</div>';
  }

  /* ---------------- 详情页 ---------------- */
  function renderDetailHero(e) {
    var today = todayStr();
    if (e.entry_type === 'countdown') {
      var info = countdownInfo(e);
      if (!info) return '';
      var isLunar = e.calendar_type === 'lunar';
      var phrase = relativePhrase(info.targetDate, today);
      var ringWord = info.days === 0 ? '当天' : (isLunar ? '农历' : '倒计时');
      var lunarNote = '';
      if (isLunar) {
        lunarNote = ' · ' + lunarLabel(e);
        if (info.lunar && parseInt(e.lunar_day, 10) !== info.lunar.day) lunarNote += '（下次按' + LunarCal.dayLabel(info.lunar.day) + '）';
      }
      return '<div class="lm-detail-hero"><div class="lm-detail-ring">' + ring(info.progress) +
        '<div class="lm-detail-hero-center"><b class="lm-ring-word">' + ringWord + '</b></div></div>' +
        '<div class="lm-detail-hero-sub lm-detail-period">' + esc(phrase) + '</div>' +
        '<div class="lm-detail-hero-date">目标 ' + esc(fmtCN(info.targetDate)) + lunarNote + (info.repeat ? ' · 每年重复' : '') + '</div></div>';
    }
    if (e.entry_type === 'elapsed') {
      var phrase2 = relativePhrase(e.occurred_at, today);
      return '<div class="lm-detail-hero plain"><div class="lm-detail-elapsed lm-detail-period">' + esc(phrase2) + '</div>' +
        '<div class="lm-detail-hero-sub">起点 ' + esc(fmtCN(e.occurred_at)) + '</div>' +
        '<div class="lm-detail-hero-date">起点 ' + esc(fmtCN(e.occurred_at)) + '</div></div>';
    }
    var dd = daysBetween(today, e.occurred_at);
    var sub = dd == null ? '人生事件' : relativePhrase(e.occurred_at, today);
    if (dd != null && dd > 0) sub = '未来计划 · ' + sub;
    if (e.repeat_yearly) {
      var nx = nextOccurrence(e.occurred_at);
      if (nx) sub += ' · 每年重复' + (nx.days === 0 ? ' · 当天' : ' · 下次 ' + fmtCN(nx.date));
    }
    return '<div class="lm-detail-hero date"><div class="lm-detail-date">' + esc(fmtDate(e.occurred_at)) + '</div>' +
      '<div class="lm-detail-hero-sub">' + esc(sub) + '</div></div>';
  }
  function renderDetail() {
    var e = getEntry(ui.id);
    if (!e) { ui.screen = 'home'; return renderHome(); }
    var convEv = e.entry_type === 'countdown' ? linkedEventFor(e.id) : null;
    var source = e.converted_from ? getEntry(e.converted_from) : null;
    var typeLabel = TYPES[e.entry_type].label + (e.repeat_yearly && e.entry_type !== 'elapsed' ? ' · 每年重复' : '');
    var tags = (e.tags || []).map(function (t) { return '<span class="lm-tag">#' + esc(t) + '</span>'; }).join('');
    var media = '';
    if (e.media_urls && e.media_urls.length) {
      media = '<div class="lm-detail-media">' + e.media_urls.map(function (src) { return '<img src="' + esc(src) + '" alt="配图">'; }).join('') + '</div>';
    }
    var h = '';
    h += '<div class="lm-subhead"><button type="button" class="lm-back" data-action="back">‹ 返回</button>' +
      '<div class="lm-subhead-actions"><button type="button" class="lm-btn tiny ghost" data-action="edit" data-id="' + esc(e.id) + '">编辑</button>' +
      '<button type="button" class="lm-btn tiny danger" data-action="ask-delete" data-id="' + esc(e.id) + '">' + ((ui.scope === 'other' && e.owner_persona_id === state.selfId) ? '解除共同记录' : '删除') + '</button></div></div>';
    h += renderDetailHero(e);
    h += '<div class="lm-detail-card">';
    h += '<div class="lm-detail-badges"><span class="lm-badge accent">' + esc(typeLabel) + '</span>' +
      (e.is_shared ? '<span class="lm-badge">共同记录</span>' : '') +
      (e.converted_from ? '<span class="lm-badge">由倒计时转为事件</span>' : '') +
      (e.converted_from ? (source ? '<button type="button" class="lm-inline-link" data-action="open-entry" data-id="' + esc(source.id) + '">查看原倒计时</button>' : '<span class="lm-mini-note">原倒计时记录已删除</span>') : '') +
      '</div>';
    h += '<h2 class="lm-detail-title">' + esc(e.title) + '</h2>';
    var detailDateInfo = e.entry_type === 'countdown' ? countdownInfo(e) : null;
    var detailDate = e.entry_type === 'countdown' ? (detailDateInfo ? detailDateInfo.targetDate : e.target_date) : e.occurred_at;
    h += '<div class="lm-detail-date-line">' + (e.entry_type === 'countdown' ? ('目标日期：' + esc(fmtCN(detailDate))) : ('记录日期：' + esc(fmtCN(e.occurred_at)))) +
      (e.calendar_type === 'lunar' && e.entry_type === 'countdown' ? ' · ' + esc(lunarLabel(e)) : '') +
      (e.repeat_yearly && e.entry_type !== 'elapsed' ? ' · 每年重复' : '') + '</div>';
    if (e.content) h += '<div class="lm-detail-content">' + esc(e.content) + '</div>';
    h += media;
    if (e.detached_note) h += '<div class="lm-hint">备注：' + esc(e.detached_note) + '</div>';
    if (e.emotion || tags) h += '<div class="lm-meta">' + (e.emotion ? '<span class="lm-chip">' + esc(e.emotion) + '</span>' : '') + tags + '</div>';
    h += '<div class="lm-detail-meta">仅本机 · 私有　·　创建于 ' + esc(String(e.created_at || '').slice(0, 10)) + (e.updated_at && e.updated_at !== e.created_at ? '　·　更新于 ' + esc(String(e.updated_at).slice(0, 10)) : '') + '</div>';
    if (e.entry_type === 'countdown') {
      if (convEv) {
        h += '<div class="lm-convert-box"><div>已转为事件：<b>' + esc(convEv.title) + '</b></div>' +
          '<button type="button" class="lm-btn tiny ghost" data-action="open-entry" data-id="' + esc(convEv.id) + '">查看事件</button></div>';
      } else {
        h += '<div class="lm-convert-box"><div>目标到了之后，可以把它保留为一段人生事件；原倒计时记录不会删除。</div>' +
          '<button type="button" class="lm-btn primary" data-action="convert" data-id="' + esc(e.id) + '">转为事件</button></div>';
      }
    }
    h += '</div>';
    return h;
  }

  /* ---------------- 新建 / 编辑 ---------------- */
  function blankDraft() {
    return {
      id: null, entry_type: 'event', title: '', content: '', occurred_at: todayStr(), target_date: '',
      repeat_yearly: false, media_urls: [], emotion: '', tags: [], created_at: '', updated_at: '', converted_from: null,
      shareMine: false, shareWanted: false,
      calendar_type: 'solar', lunar_month: 1, lunar_day: 1, lunar_is_leap: false
    };
  }
  function openEdit(id) {
    if (id) {
      var e = getEntry(id); if (!e) return;
      ui.draft = Object.assign({}, e, {
        media_urls: e.media_urls.slice(), tags: e.tags.slice(),
        shareIds: (state.shareMap[e.id] || []).slice(),
        shareWanted: (state.shareMap[e.id] || []).length > 0,
        shareMine: !!state.selfId && e.owner_persona_id === state.selfId,
        calendar_type: e.calendar_type === 'lunar' ? 'lunar' : 'solar',
        lunar_month: e.lunar_month || 1, lunar_day: e.lunar_day || 1, lunar_is_leap: !!e.lunar_is_leap
      });
      ui.id = id;
    } else {
      ui.draft = blankDraft();
      ui.id = null;
    }
    ui.screen = 'edit';
    render();
    scrollLifeTop();
  }
  function renderEdit() {
    var d = ui.draft; if (!d) { ui.screen = 'home'; return renderHome(); }
    var isNew = !d.id;
    var type = d.entry_type;
    var dateVal = type === 'countdown' ? d.target_date : d.occurred_at;
    var hint = '';
    if (type === 'event') hint = '可以是过去发生的事，也可以是将来的计划或心愿；填将来的日期会显示在时间线的「未来」部分。';
    if (type === 'countdown') hint = '选择阳历或农历并填写日期；农历会自动换算成下一次对应的阳历日期；支持每年重复（如生日、纪念日）。到期后可一键转为人生事件。';
    if (type === 'elapsed') hint = '填起点日期（例如入职、出发、开始某件事的那天）；显示从那天至今的 X年X月X日。';
    var h = '';
    h += '<div class="lm-subhead"><button type="button" class="lm-back" data-action="back">‹ 返回</button><div class="lm-subhead-title">' + (isNew ? '新建记录' : '编辑记录') + '</div><div class="lm-subhead-actions"></div></div>';
    h += '<div class="lm-form-card">';
    h += '<div class="lm-field"><label>类型</label><div class="lm-type-seg">';
    ['elapsed', 'countdown', 'event'].forEach(function (t) {
      h += '<button type="button" class="lm-type-btn' + (t === type ? ' active' : '') + '" data-action="set-type" data-type="' + t + '">' + TYPES[t].label + '</button>';
    });
    h += '</div><div class="lm-hint">' + esc(hint) + '</div></div>';
    h += '<div class="lm-field"><label for="lmTitle">标题</label><input id="lmTitle" class="lm-input" type="text" maxlength="60" placeholder="' + (type === 'event' ? '例如：第一次去看海' : type === 'countdown' ? '例如：生日 / 纪念日 / 出发日' : '例如：开始学画画') + '" value="' + esc(d.title) + '"></div>';
    var isLunar = type === 'countdown' && d.calendar_type === 'lunar';
    if (type === 'countdown') {
      h += '<div class="lm-field"><label>日期类型</label><div class="lm-type-seg lm-cal-seg">' +
        '<button type="button" class="lm-type-btn' + (!isLunar ? ' active' : '') + '" data-action="set-calendar" data-calendar="solar">阳历</button>' +
        '<button type="button" class="lm-type-btn' + (isLunar ? ' active' : '') + '" data-action="set-calendar" data-calendar="lunar">农历（阴历）</button></div></div>';
    }
    if (isLunar) {
      var lmOpts = '', ldOpts = '';
      var curLm = parseInt(d.lunar_month, 10) || 1, curLd = parseInt(d.lunar_day, 10) || 1;
      for (var mi = 1; mi <= 12; mi++) lmOpts += '<option value="' + mi + '"' + (curLm === mi ? ' selected' : '') + '>' + LunarCal.monthLabel(mi, false) + '</option>';
      for (var di = 1; di <= 30; di++) ldOpts += '<option value="' + di + '"' + (curLd === di ? ' selected' : '') + '>' + LunarCal.dayLabel(di) + '</option>';
      var previewText = '农历模块未加载';
      try { previewText = lunarPreviewText(d); } catch (err) {}
      h += '<div class="lm-field"><label>农历日期</label><div class="lm-lunar-row">' +
        '<select id="lmLunarMonth" class="lm-input">' + lmOpts + '</select>' +
        '<select id="lmLunarDay" class="lm-input">' + ldOpts + '</select></div>' +
        '<label class="lm-check"><input id="lmLunarLeap" type="checkbox"' + (d.lunar_is_leap ? ' checked' : '') + '><span>闰月（仅在该农历年存在此闰月时出现）</span></label>' +
        '<div id="lmLunarPreview" class="lm-hint lm-lunar-preview">' + esc(previewText) + '</div>' +
        '<div class="lm-hint">支持农历大小月与闰月；每年重复时若某年农历小月无三十，按廿九处理；不勾选闰月按正常月份换算；勾选闰月后仅在有该闰月的年份出现；界面显示下次对应的阳历日期。</div></div>';
    } else {
      h += '<div class="lm-field"><label for="lmDate">' + (type === 'countdown' ? '目标日期' : type === 'elapsed' ? '起点日期' : '发生时间') + '</label>' +
        '<input id="lmDate" class="lm-input" type="date" value="' + esc(dateVal || '') + '"></div>';
    }
    if (type !== 'elapsed') {
      h += '<label class="lm-check"><input id="lmRepeat" type="checkbox"' + (d.repeat_yearly ? ' checked' : '') + '><span>' + (isLunar ? '每年重复（农历生日 / 纪念日，每年按农历换算下次阳历日期）' : '每年重复（生日 / 相识日 / 纪念日）') + '</span></label>';
    }
    // 共同记录：直接放在时间表中，关联某个人物（只保存一条主记录）
    if (ui.scope === 'self') {
      var others = state.personas.filter(function (p) { return p.kind !== 'self'; });
      var linkedIds = d.shareIds || [];
      var sharedChecked = linkedIds.length > 0;
      var selectedShare = linkedIds.length ? linkedIds[0] : '';
      h += '<div class="lm-field"><label class="lm-check"><input id="lmSharedToggle" type="checkbox"' + (sharedChecked ? ' checked' : '') + (others.length ? '' : ' disabled') + '><span>共同记录（关联某个人物）</span></label>';
      if (!others.length) {
        h += '<div class="lm-hint">还没有「别人」人物档案。可在「别人」页添加人物并授权后，再把这条记录设为共同记录。</div>';
      } else {
        h += '<select id="lmSharedPerson" class="lm-input lm-share-select"><option value="">请选择关联人物</option>' + others.map(function (op) {
          var authed = op.consent_confirmed === 1;
          var sel = op.id === selectedShare;
          var disabled = !authed && !sel;
          return '<option value="' + esc(op.id) + '"' + (sel ? ' selected' : '') + (disabled ? ' disabled' : '') + '>' + esc(op.display_name) + '（' + (op.kind === 'other_real' ? '真人' : 'AI') + (authed ? '' : ' · 授权已撤销') + '）</option>';
        }).join('') + '</select>';
        if (linkedIds.length > 1) h += '<div class="lm-hint">这条记录原关联了多个人物；保存共同记录时只保留所选的一位。</div>';
      }
      h += '<div class="lm-hint">勾选后只保存一条主记录（在我的名下），双方在各自时间表中看到同一条；不勾选则只是我的独立记录。取消勾选或对方删除只解除关联，不自动生成备注，不复制两份；未授权人物不可关联。</div></div>';
    } else {
      var blockedShare = !state.ownerConsent && !d.shareMine;
      h += '<div class="lm-field"><label class="lm-check"><input id="lmShareMine" type="checkbox"' + (d.shareMine ? ' checked' : '') + (blockedShare ? ' disabled' : '') + '><span>共同记录（同时记入我的时间表，关联当前人物）</span></label>' +
        '<div class="lm-hint">勾选后主记录保存在「我」名下并关联当前人物，两边时间表看到同一条；取消勾选或删除只解除关联，保留我的侧记录，不自动生成备注。' + (blockedShare ? ' 当前人物授权已撤销，不能新增关联。' : '') + '</div></div>';
    }
    h += '<div class="lm-field"><label for="lmContent">心得 / 记录 <span class="lm-optional">（可不填）</span></label><textarea id="lmContent" class="lm-textarea" rows="4" maxlength="4000" placeholder="写几句当时的感受，或想对未来的自己说的话…">' + esc(d.content) + '</textarea></div>';
    h += '<div class="lm-field-row"><div class="lm-field"><label for="lmEmotion">心情 <span class="lm-optional">（可不填）</span></label><input id="lmEmotion" class="lm-input" type="text" maxlength="16" placeholder="如：平静 / 开心 / 怀念" value="' + esc(d.emotion) + '"></div>' +
      '<div class="lm-field"><label for="lmTags">标签 <span class="lm-optional">（逗号分隔）</span></label><input id="lmTags" class="lm-input" type="text" maxlength="120" placeholder="如：旅行, 家人" value="' + esc((d.tags || []).join('，')) + '"></div></div>';
    h += '<div class="lm-field"><label>配图 <span class="lm-optional">（最多 2 张，仅保存在本机）</span></label><div class="lm-media-grid">';
    (d.media_urls || []).forEach(function (src, i) {
      h += '<div class="lm-media-thumb"><img src="' + esc(src) + '" alt="配图"><button type="button" class="lm-media-del" data-action="rm-media" data-idx="' + i + '" aria-label="删除配图">×</button></div>';
    });
    if ((d.media_urls || []).length < 2) {
      h += '<label class="lm-media-add">' + (ui.imgBusy ? '处理中…' : '＋ 添加配图') + '<input type="file" accept="image/*" multiple data-action="file" hidden></label>';
    }
    h += '</div></div>';
    h += '<div class="lm-private-row">可见性：<b>仅本机私有</b>（记录只保存在这台设备的 App 本地存储中）</div>';
    h += '<button type="button" class="lm-btn primary block" data-action="save">' + (isNew ? '保存记录' : '保存修改') + '</button>';
    h += '</div>';
    return h;
  }
  function collectForm() {
    if (!ui.draft || !root) return;
    var d = ui.draft;
    var t = root.querySelector('#lmTitle'); if (t) d.title = t.value;
    var dt = root.querySelector('#lmDate'); if (dt) { if (d.entry_type === 'countdown') d.target_date = dt.value; else d.occurred_at = dt.value; }
    if (d.entry_type === 'countdown') {
      var lmEl = root.querySelector('#lmLunarMonth'); if (lmEl) d.lunar_month = parseInt(lmEl.value, 10);
      var ldEl = root.querySelector('#lmLunarDay'); if (ldEl) d.lunar_day = parseInt(ldEl.value, 10);
      var llEl = root.querySelector('#lmLunarLeap'); if (llEl) d.lunar_is_leap = !!llEl.checked;
    } else {
      d.calendar_type = 'solar';
    }
    var rp = root.querySelector('#lmRepeat'); if (rp) d.repeat_yearly = !!rp.checked;
    var c = root.querySelector('#lmContent'); if (c) d.content = c.value;
    var em = root.querySelector('#lmEmotion'); if (em) d.emotion = em.value;
    var tg = root.querySelector('#lmTags'); if (tg) {
      d.tags = String(tg.value || '').split(/[,，、;；\s]+/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8);
    }
    if (ui.scope === 'self') {
      var st = root.querySelector('#lmSharedToggle');
      var sp = root.querySelector('#lmSharedPerson');
      d.shareWanted = !!(st && st.checked);
      d.shareIds = d.shareWanted ? (sp && sp.value ? [sp.value] : []) : [];
    } else {
      var sm = root.querySelector('#lmShareMine');
      if (sm) d.shareMine = !!sm.checked;
    }
  }
  function setType(t) {
    if (!ui.draft || ['countdown', 'elapsed', 'event'].indexOf(t) < 0) return;
    collectForm();
    var d = ui.draft;
    var oldDate = d.entry_type === 'countdown' ? d.target_date : d.occurred_at;
    d.entry_type = t;
    if (t === 'countdown') {
      if (!d.target_date) d.target_date = oldDate || todayStr();
      if (d.calendar_type !== 'lunar') d.calendar_type = 'solar';
      if (!d.lunar_month) d.lunar_month = 1;
      if (!d.lunar_day) d.lunar_day = 1;
    } else {
      if (!d.occurred_at) d.occurred_at = oldDate || todayStr();
      d.calendar_type = 'solar';
    }
    if (t === 'elapsed') d.repeat_yearly = false;
    render();
  }
  async function saveEntry() {
    collectForm();
    var d = ui.draft; if (!d) return;
    var title = String(d.title || '').trim();
    if (!title) { toast('请填写标题', 'error'); return; }
    var now = nowISO();
    var isLunarCountdown = d.entry_type === 'countdown' && d.calendar_type === 'lunar';
    var targetDate = d.target_date;
    var lunarMonth = null, lunarDay = null, lunarLeap = 0;
    if (isLunarCountdown) {
      if (!window.LunarCal) { toast('农历换算模块未加载', 'error'); return; }
      lunarMonth = parseInt(d.lunar_month, 10); lunarDay = parseInt(d.lunar_day, 10);
      if (!(lunarMonth >= 1 && lunarMonth <= 12)) { toast('请选择农历月份', 'error'); return; }
      if (!(lunarDay >= 1 && lunarDay <= 30)) { toast('请选择农历日期', 'error'); return; }
      var nxL = LunarCal.nextLunarOccurrence({ month: lunarMonth, day: lunarDay, isLeap: !!d.lunar_is_leap, fromYmd: todayStr() });
      if (!nxL) { toast('无法换算该农历日期（可能超出 1900–2100 支持范围或该闰月不存在）', 'error'); return; }
      targetDate = nxL.solar; lunarLeap = d.lunar_is_leap ? 1 : 0;
    } else {
      var dateVal = d.entry_type === 'countdown' ? d.target_date : d.occurred_at;
      if (!parseYMD(dateVal)) { toast('请选择有效的' + (d.entry_type === 'countdown' ? '目标日期' : d.entry_type === 'elapsed' ? '起点日期' : '发生日期'), 'error'); return; }
    }
    var isOtherScope = ui.scope === 'other';
    if (!isOtherScope && d.shareWanted && (!d.shareIds || !d.shareIds.length)) {
      toast('请选择要关联的人物，或取消「共同记录」', 'error'); return;
    }
    var wasSharedMain = isOtherScope && !!d.id && d.owner_persona_id === state.selfId;
    var shareMine = isOtherScope && !!d.shareMine;
    var ownerId;
    if (!isOtherScope) ownerId = state.ownerPersonaId;
    else if (shareMine || wasSharedMain) ownerId = state.selfId;
    else ownerId = d.id ? d.owner_persona_id : state.ownerPersonaId;
    var payload = {
      id: d.id || undefined,
      owner_persona_id: ownerId,
      entry_type: d.entry_type,
      title: title.slice(0, 60),
      content: String(d.content || '').slice(0, 4000),
      occurred_at: d.entry_type === 'countdown' ? null : d.occurred_at,
      target_date: d.entry_type === 'countdown' ? (isLunarCountdown ? targetDate : d.target_date) : null,
      calendar_type: isLunarCountdown ? 'lunar' : 'solar',
      lunar_month: isLunarCountdown ? lunarMonth : null,
      lunar_day: isLunarCountdown ? lunarDay : null,
      lunar_is_leap: isLunarCountdown ? lunarLeap : 0,
      repeat_yearly: d.entry_type === 'elapsed' ? false : !!d.repeat_yearly,
      media_urls: (d.media_urls || []).slice(0, 2),
      emotion: String(d.emotion || '').trim().slice(0, 16),
      tags: (d.tags || []).slice(0, 8),
      visibility: 'private',
      converted_from: d.converted_from || null,
      is_shared: d.is_shared ? 1 : 0,
      detached_note: d.detached_note || null,
      created_at: d.created_at || now
    };
    try {
      var saved = await VoiceDB.saveLifeEntry(payload);
      if (!isOtherScope) {
        await VoiceDB.syncSharedParticipants('life_entry', saved.id, d.shareIds || []);
        await reloadData(); emitDataChanged();
        ui.id = saved.id; ui.screen = 'detail';
        toast(d.id ? '已保存修改' : '已保存', 'ok');
        render(); scrollLifeTop();
      } else if (wasSharedMain && !shareMine) {
        await VoiceDB.removeSharedLink('life_entry', saved.id, state.ownerPersonaId);
        try { await VoiceDB.logDeletion('shared_unlink', saved.id); } catch (e) {}
        await reloadData(); emitDataChanged(); emitDataChanged(state.selfId);
        ui.id = null; ui.screen = 'home';
        toast('已解除共同记录关联，我的侧记录仍保留', 'ok');
        render(); scrollLifeTop();
      } else if (shareMine) {
        var links = await VoiceDB.listLinksForTarget('life_entry', saved.id);
        var pids = (links || []).filter(function (l) { return l.role === 'participant'; }).map(function (l) { return l.persona_id; });
        if (pids.indexOf(state.ownerPersonaId) < 0) pids.push(state.ownerPersonaId);
        await VoiceDB.syncSharedParticipants('life_entry', saved.id, pids);
        await reloadData(); emitDataChanged(); emitDataChanged(state.selfId);
        ui.id = saved.id; ui.screen = 'detail';
        toast('已创建共同记录，同时显示在我的时间表中', 'ok');
        render(); scrollLifeTop();
      } else {
        await reloadData(); emitDataChanged();
        ui.id = saved.id; ui.screen = 'detail';
        toast(d.id ? '已保存修改' : '已保存', 'ok');
        render(); scrollLifeTop();
      }
    } catch (err) {
      toast('保存失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function convertCountdown(id) {
    var e = getEntry(id);
    if (!e || e.entry_type !== 'countdown') return;
    if (linkedEventFor(e.id)) { toast('这个倒计时已经转为事件了'); ui.id = e.id; ui.screen = 'detail'; render(); return; }
    var when = e.target_date;
    var repeatForEvent = !!e.repeat_yearly;
    if (e.calendar_type === 'lunar' && e.repeat_yearly) {
      var nxL = lunarNextForEntry(e, todayStr());
      if (nxL) when = nxL.solar;
      repeatForEvent = false;
    } else if (e.repeat_yearly) {
      var nx = nextOccurrence(e.target_date);
      if (nx) when = nx.date;
    }
    if (!parseYMD(when)) { toast('目标日期无效，无法转换', 'error'); return; }
    var now = nowISO();
    var ev = {
      id: uid(), owner_persona_id: e.owner_persona_id, entry_type: 'event', title: e.title, content: e.content,
      occurred_at: when, target_date: null, calendar_type: 'solar', lunar_month: null, lunar_day: null, lunar_is_leap: 0,
      repeat_yearly: repeatForEvent,
      media_urls: (e.media_urls || []).slice(0, 2), emotion: e.emotion,
      tags: (e.tags || []).slice(0, 8), visibility: 'private', converted_from: e.id,
      is_shared: e.is_shared ? 1 : 0, detached_note: null, created_at: now
    };
    try {
      await VoiceDB.saveLifeEntry(ev);
      try {
        if (ev.owner_persona_id === state.selfId) {
          var srcLinks = await VoiceDB.listLinksForTarget('life_entry', e.id);
          var pids = (srcLinks || []).filter(function (l) { return l.role === 'participant'; }).map(function (l) { return l.persona_id; });
          if (pids.length) await VoiceDB.syncSharedParticipants('life_entry', ev.id, pids);
        }
      } catch (e2) {}
      await reloadData();
      emitDataChanged();
      ui.id = ev.id; ui.screen = 'detail';
      toast('已转为人生事件，原倒计时记录已保留', 'ok');
      render(); scrollLifeTop();
    } catch (err) {
      toast('转换失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function deleteEntry(id) {
    try {
      var cur = getEntry(id);
      if (ui.scope === 'other' && cur && cur.owner_persona_id === state.selfId) {
        await VoiceDB.removeSharedLink('life_entry', id, state.ownerPersonaId);
        try { await VoiceDB.logDeletion('shared_unlink', id); } catch (e) {}
        await reloadData(); emitDataChanged(); emitDataChanged(state.selfId);
        ui.screen = 'home'; ui.id = null;
        toast('已解除共同记录关联，我的侧记录仍保留', 'ok');
        render(); scrollLifeTop();
        return;
      }
      await VoiceDB.deleteLifeEntry(id);
      await reloadData();
      emitDataChanged(); emitDataChanged(state.selfId);
      ui.screen = 'home'; ui.id = null;
      toast('已移入回收站，可恢复', 'ok');
      render(); scrollLifeTop();
    } catch (err) {
      toast('删除失败：' + ((err && err.message) || err), 'error');
    }
  }

  /* ---------------- 图片 ---------------- */
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || '')) { reject(new Error('仅支持图片文件')); return; }
      if (file.size > 15 * 1024 * 1024) { reject(new Error('图片过大（请小于 15MB）')); return; }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('读取图片失败')); };
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            function draw(maxDim, quality) {
              var w = img.naturalWidth || img.width || 1, h = img.naturalHeight || img.height || 1;
              var scale = Math.min(1, maxDim / Math.max(w, h));
              var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
              var canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
              var ctx = canvas.getContext('2d');
              ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, cw, ch);
              ctx.drawImage(img, 0, 0, cw, ch);
              return canvas.toDataURL('image/jpeg', quality);
            }
            var data = draw(720, 0.72);
            if (data.length > 320000) data = draw(560, 0.62);
            if (data.length > 360000) data = draw(420, 0.55);
            if (data.length > 380000) { reject(new Error('图片压缩后仍过大，请换一张更简单的图片')); return; }
            resolve(data);
          } catch (e) { reject(new Error('图片处理失败')); }
        };
        img.onerror = function () { reject(new Error('图片格式不支持')); };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function addImages(files) {
    if (!ui.draft || !files || !files.length || ui.imgBusy) return;
    var remain = 2 - (ui.draft.media_urls || []).length;
    if (remain <= 0) { toast('每条记录最多 2 张配图'); return; }
    var arr = Array.prototype.slice.call(files, 0, remain);
    collectForm();
    ui.imgBusy = true;
    Promise.all(arr.map(function (f) { return compressImage(f).catch(function (err) { return { error: err }; }); }))
      .then(function (results) {
        var added = 0, errMsg = '';
        results.forEach(function (r) {
          if (r && r.error) { errMsg = r.error.message || '图片处理失败'; }
          else if (typeof r === 'string' && (ui.draft.media_urls || []).length < 2) { ui.draft.media_urls.push(r); added++; }
        });
        if (errMsg) toast('部分图片未添加：' + errMsg, 'error');
        else if (added) toast('已添加配图（仅保存在本机）', 'ok');
      })
      .then(function () {
        ui.imgBusy = false;
        if (ui.screen === 'edit') { collectForm(); render(); }
      });
  }

  /* ---------------- 渲染入口 ---------------- */
  function renderHome() {
    var h = '';
    var isSelf = ui.scope === 'self';
    var title = isSelf ? '人生时间表' : (esc(state.ownerName) + '的时间表');
    var sub = isSelf ? '关于你自己 · 仅本机私有' : ('关于「' + esc(state.ownerName || '该人物') + '」· 仅本机私有');
    h += '<div class="lm-head"><div><h2>' + title + '</h2><p class="lm-sub">' + sub + '</p></div>' +
      '<button type="button" class="lm-btn primary" data-action="new"' + (!isSelf && !state.ownerConsent ? ' disabled' : '') + '>＋ 新建</button></div>';
    if (!isSelf && !state.ownerConsent) h += '<div class="lm-empty small">该人物授权已撤销：不能新增或编辑记录；既有记录保留，但不参与任何注入/使用。</div>';
    h += '<div class="lm-segbar" role="tablist">' +
      '<button type="button" class="lm-seg' + (ui.view === 'countdown' ? ' active' : '') + '" data-action="view" data-view="countdown">倒计时</button>' +
      '<button type="button" class="lm-seg' + (ui.view === 'timeline' ? ' active' : '') + '" data-action="view" data-view="timeline">时间线</button></div>';
    h += ui.view === 'timeline' ? renderTimelineView() : renderCountdownView();
    h += '<div class="lm-foot"><button type="button" class="lm-btn link danger" data-action="ask-clear-all">' + (isSelf ? '清空我的时间表' : '清空 TA 的时间表') + '</button></div>';
    return h;
  }
  function renderModals() {
    var h = '';
    if (ui.birthOpen) {
      h += '<div class="lm-overlay" data-action="overlay"><div class="lm-sheet" role="dialog" aria-modal="true">' +
        '<h3>设置出生日期</h3><p class="lm-sheet-sub">只保存在本机，用于按「已过去 X年X月X日」显示出生至今的时间。</p>' +
        '<input id="lmBirthDate" class="lm-input" type="date" max="' + todayStr() + '" value="' + esc(state.birthDate || '') + '">' +
        '<div class="lm-sheet-actions">' + (state.birthDate ? '<button type="button" class="lm-btn tiny danger" data-action="clear-birth">清除</button>' : '') +
        '<span class="lm-spacer"></span><button type="button" class="lm-btn tiny ghost" data-action="close-birth">取消</button>' +
        '<button type="button" class="lm-btn tiny primary" data-action="save-birth">保存</button></div></div></div>';
    }
    if (ui.confirm) {
      h += '<div class="lm-overlay top" data-action="overlay"><div class="lm-sheet" role="dialog" aria-modal="true">' +
        '<h3>' + esc(ui.confirm.title) + '</h3><p class="lm-sheet-sub">' + esc(ui.confirm.message) + '</p>' +
        '<div class="lm-sheet-actions"><span class="lm-spacer"></span>' +
        '<button type="button" class="lm-btn tiny ghost" data-action="confirm-cancel">取消</button>' +
        '<button type="button" class="lm-btn tiny danger" data-action="confirm-ok">' + esc(ui.confirm.okText) + '</button></div></div></div>';
    }
    return h;
  }
  function render() {
    if (!root) return;
    var body;
    if (ui.screen === 'detail') body = renderDetail();
    else if (ui.screen === 'edit') body = renderEdit();
    else body = renderHome();
    var cls = 'lm-module' + (ui.theme === 'scifi' ? ' lm-scifi' : '');
    root.innerHTML = '<div class="' + cls + '">' + body + '</div>' + renderModals();
  }

  /* ---------------- 事件委托 ---------------- */
  function onRootClick(e) {
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    var action = el.dataset.action;
    if (action === 'overlay') {
      if (e.target === el) { ui.birthOpen = false; if (ui.confirm) ui.confirm = null; render(); }
      return;
    }
    if (action === 'view') { ui.view = el.dataset.view === 'timeline' ? 'timeline' : 'countdown'; render(); return; }
    if (action === 'new') { if (ui.scope !== 'self' && !state.ownerConsent) { toast('该人物授权已撤销，请先重新授权或只查看记录', 'error'); return; } openEdit(null); return; }
    if (action === 'open-entry') { var id = el.dataset.id; if (id && getEntry(id)) { ui.id = id; ui.screen = 'detail'; render(); scrollLifeTop(); } return; }
    if (action === 'back') {
      if (ui.screen === 'edit') { ui.screen = ui.id ? 'detail' : 'home'; collectForm(); render(); }
      else { ui.screen = 'home'; ui.id = null; render(); }
      scrollLifeTop(); return;
    }
    if (action === 'edit') { if (ui.scope !== 'self' && !state.ownerConsent) { toast('该人物授权已撤销，不能编辑记录', 'error'); return; } openEdit(el.dataset.id); return; }
    if (action === 'ask-delete') {
      var did = el.dataset.id; var de = getEntry(did); if (!de) return;
      var sharedMineInOther = ui.scope === 'other' && de.owner_persona_id === state.selfId;
      if (sharedMineInOther) {
        askConfirm('解除共同记录？', '记录主档归属于「我」。解除后只从当前人物档案中移除关联，我的侧记录仍保留，不自动生成备注。', '解除关联', function () { void deleteEntry(did); });
      } else {
        askConfirm('删除这条记录？', '将自动创建可恢复快照并移入回收站，可在设置→数据与删除→回收站恢复；只有彻底删除快照后才物理抹除。' + (de.entry_type === 'countdown' ? '（如果它已转为事件，转换后的事件不会被一起删除。）' : ''), '移入回收站', function () { void deleteEntry(did); });
      }
      return;
    }
    if (action === 'convert') { collectIfEdit(); void convertCountdown(el.dataset.id); return; }
    if (action === 'save') { void saveEntry(); return; }
    if (action === 'set-type') { setType(el.dataset.type); return; }
    if (action === 'set-calendar') {
      collectForm();
      var d = ui.draft; if (!d) return;
      d.calendar_type = el.dataset.calendar === 'lunar' ? 'lunar' : 'solar';
      if (d.calendar_type === 'lunar' && window.LunarCal) {
        if (!d.lunar_month || !d.lunar_day) {
          var baseDate = parseYMD(d.target_date) ? d.target_date : todayStr();
          var l = LunarCal.solarToLunar(baseDate);
          if (l) { d.lunar_month = l.month; d.lunar_day = l.day; d.lunar_is_leap = false; }
          else { d.lunar_month = 1; d.lunar_day = 1; d.lunar_is_leap = false; }
        }
      }
      render();
      return;
    }
    if (action === 'rm-media') {
      collectForm();
      var idx = parseInt(el.dataset.idx, 10);
      if (ui.draft && ui.draft.media_urls && idx >= 0) { ui.draft.media_urls.splice(idx, 1); render(); }
      return;
    }
    if (action === 'open-birth') { ui.birthOpen = true; render(); return; }
    if (action === 'close-birth') { ui.birthOpen = false; render(); return; }
    if (action === 'clear-birth') {
      VoiceDB.savePersonaProfile(state.ownerPersonaId, { birth_date: null }).then(function () { return reloadData(); }).then(function () {
        ui.birthOpen = false; render();
      }).catch(function (err) { toast('保存失败：' + ((err && err.message) || err), 'error'); });
      return;
    }
    if (action === 'save-birth') {
      var inp = root.querySelector('#lmBirthDate');
      var v = inp ? inp.value : '';
      if (!parseYMD(v)) { toast('请选择有效的出生日期', 'error'); return; }
      if (daysBetween(v, todayStr()) < 0) { toast('出生日期不能晚于今天', 'error'); return; }
      VoiceDB.savePersonaProfile(state.ownerPersonaId, { birth_date: v }).then(function () { return reloadData(); }).then(function () {
        ui.birthOpen = false; toast('已保存出生日期', 'ok'); render();
      }).catch(function (err) { toast('保存失败：' + ((err && err.message) || err), 'error'); });
      return;
    }
    if (action === 'retry-load') { void loadAndRender(); return; }
    if (action === 'ask-clear-all') {
      askConfirm('清空这份时间表？', '将创建可恢复快照并移入回收站，可在设置→数据与删除→回收站恢复；已关联的共同记录会在我的侧解除关联并保留我的主记录；只有彻底删除快照后才物理抹除。', '移入回收站', function () {
        void clearTimeline(false);
      });
      return;
    }
    if (action === 'confirm-cancel') { ui.confirm = null; render(); return; }
    if (action === 'confirm-ok') {
      var fn = ui.confirm && ui.confirm.fn; ui.confirm = null;
      if (typeof fn === 'function') fn(); else render();
      return;
    }
  }
  function collectIfEdit() { if (ui.screen === 'edit') collectForm(); }
  function onRootChange(e) {
    var el = e.target;
    if (!el || !el.dataset) return;
    if (el.dataset.action === 'file') {
      var files = el.files;
      if (files && files.length) addImages(files);
      el.value = '';
      return;
    }
    if (el.id === 'lmLunarMonth' || el.id === 'lmLunarDay' || el.id === 'lmLunarLeap') {
      collectForm();
      var pv = root && root.querySelector('#lmLunarPreview');
      if (pv && ui.draft) pv.textContent = lunarPreviewText(ui.draft);
    }
  }

  /* ---------------- 对外接口 ---------------- */
  async function clearTimeline(silent) {
    try {
      await VoiceDB.clearLifeEntriesForPersona(state.ownerPersonaId);
      await reloadData();
      emitDataChanged();
      ui.screen = 'home'; ui.id = null; ui.draft = null; ui.confirm = null; ui.birthOpen = false;
      render();
      if (!silent) toast('已移入回收站，可恢复', 'ok');
    } catch (err) {
      toast('清空失败：' + ((err && err.message) || err), 'error');
    }
  }
  async function loadAndRender() {
    var token = ++mountSeq;
    try {
      await reloadData();
      if (token !== mountSeq) return;
      render();
    } catch (err) {
      if (token !== mountSeq) return;
      if (root) root.innerHTML = '<div class="lm-module"><div class="lm-empty">加载失败：' + esc((err && err.message) || err) + '<br><button type="button" class="lm-btn tiny ghost" data-action="retry-load">重试</button></div></div>';
    }
  }
  async function mount(el, opts) {
    opts = opts || {};
    if (el) root = el;
    if (!root) return;
    if (!root.__lmBound) {
      root.addEventListener('click', onRootClick);
      root.addEventListener('change', onRootChange);
      root.__lmBound = true;
    }
    ui.ownerPersonaId = opts.ownerPersonaId || '';
    ui.scope = opts.scope === 'self' ? 'self' : 'other';
    ui.theme = opts.theme || (ui.scope === 'self' ? 'scifi' : 'normal');
    ui.screen = 'home'; ui.id = null; ui.draft = null; ui.confirm = null; ui.birthOpen = false;
    state.ownerPersonaId = ui.ownerPersonaId; state.scope = ui.scope;
    ui.fmt = 'ymd';
    root.innerHTML = '<div class="lm-module' + (ui.theme === 'scifi' ? ' lm-scifi' : '') + '"><div class="lm-empty">加载中…</div></div>';
    await loadAndRender();
  }
  async function refresh() {
    if (!root || !ui.ownerPersonaId) return;
    try {
      await reloadData();
      if (ui.screen !== 'edit') render();
    } catch (e) {}
  }
  function clearAll(silent) { return clearTimeline(silent); }
  window.LifeModule = { mount: mount, refresh: refresh, clearAll: clearAll };

})();
