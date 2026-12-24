/*
 * 声伴 VoiceMate · 板块 A：人生时间表（独立模块）
 * 数据默认私有、仅保存在本机；不依赖主流程；存储/图片失败时给出提示并保留当前内容。
 */
(function () {
  'use strict';
  if (window.LifeModule) return;

  var IS_MOCK = /[?&]mock=1/.test(location.search);
  var LS_KEY = IS_MOCK ? 'voicemate_life_mock_v1' : 'voicemate_life_v1';
  var TYPES = {
    countdown: { label: '倒计时', hint: '填目标日期，显示还有多少天' },
    elapsed: { label: '正计时', hint: '填起点日期，显示至今多少天' },
    event: { label: '人生事件', hint: '发生的事；也可以填未来的计划或心愿' }
  };

  var ui = {
    view: 'countdown', screen: 'home', id: null, draft: null,
    confirm: null, birthOpen: false, imgBusy: false, init: false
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
  function fmtMD(s) { var p = parseYMD(s); return p ? (p.m + '月' + p.d + '日') : ''; }
  function fmtYMDShort(s) { var p = parseYMD(s); return p ? (p.y + '.' + pad2(p.m) + '.' + pad2(p.d)) : ''; }
  function nowISO() { return new Date().toISOString(); }

  function yearProgress(today) {
    var p = parseYMD(today || todayStr()); if (!p) return 0;
    var start = Date.UTC(p.y, 0, 1), end = Date.UTC(p.y + 1, 0, 1), now = Date.UTC(p.y, p.m - 1, p.d);
    return Math.max(0, Math.min(1, (now - start) / Math.max(1, end - start)));
  }

  // 每年重复的下一次（含今天）。prev 为上一次，用于环形进度。
  function nextOccurrence(dateStr) {
    var p = parseYMD(dateStr); if (!p) return null;
    var t = parseYMD(todayStr());
    function make(yy) {
      var d = new Date(yy, p.m - 1, p.d);
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    var y = t.y;
    var cand = make(y);
    if (daysBetween(todayStr(), cand) < 0) { y += 1; cand = make(y); }
    return { date: cand, days: daysBetween(todayStr(), cand), prev: make(y - 1) };
  }

  /* ---------------- 存储 ---------------- */
  function normEntry(e) {
    if (!e || typeof e !== 'object') return null;
    var now = nowISO();
    var type = ['countdown', 'elapsed', 'event'].indexOf(e.entry_type) >= 0 ? e.entry_type : 'event';
    var tags = [];
    if (Array.isArray(e.tags)) {
      tags = e.tags.filter(function (t) { return typeof t === 'string' && t.trim(); })
        .map(function (t) { return t.trim().slice(0, 16); }).slice(0, 8);
    }
    var media = Array.isArray(e.media_urls) ? e.media_urls.filter(function (x) {
      return typeof x === 'string' && /^data:image\//.test(x) && x.length < 500000;
    }).slice(0, 2) : [];
    var occurred = parseYMD(e.occurred_at) ? e.occurred_at : '';
    var target = parseYMD(e.target_date) ? e.target_date : '';
    if (type === 'countdown' && !target) return null;
    if (type !== 'countdown' && !occurred) return null;
    return {
      id: typeof e.id === 'string' && e.id ? e.id : uid(),
      user_id: typeof e.user_id === 'string' && e.user_id ? e.user_id : (state && state.userId ? state.userId : 'local'),
      entry_type: type,
      title: String(e.title == null ? '' : e.title).trim().slice(0, 60) || '未命名',
      content: String(e.content == null ? '' : e.content).slice(0, 4000),
      occurred_at: type === 'countdown' ? '' : occurred,
      target_date: type === 'countdown' ? target : '',
      repeat_yearly: type === 'elapsed' ? false : !!e.repeat_yearly,
      media_urls: media,
      emotion: String(e.emotion == null ? '' : e.emotion).trim().slice(0, 16),
      tags: tags,
      visibility: 'private',
      converted_from: typeof e.converted_from === 'string' && e.converted_from ? e.converted_from : null,
      created_at: typeof e.created_at === 'string' ? e.created_at : now,
      updated_at: typeof e.updated_at === 'string' ? e.updated_at : now
    };
  }
  function load() {
    var st = { version: 1, userId: uid(), birthDate: '', entries: [] };
    try {
      var raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        st.userId = typeof raw.userId === 'string' && raw.userId ? raw.userId : st.userId;
        st.birthDate = parseYMD(raw.birthDate) ? raw.birthDate : '';
        if (Array.isArray(raw.entries)) {
          var seen = {};
          raw.entries.forEach(function (x) {
            var e = normEntry(x);
            if (e && !seen[e.id]) {
              if (!e.user_id || e.user_id === 'local') e.user_id = st.userId;
              seen[e.id] = true; st.entries.push(e);
            }
          });
        }
      }
    } catch (e) {}
    return st;
  }
  function save() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      toast('保存失败：本地存储空间不足或被禁用，请减少配图后重试', 'error');
      return false;
    }
  }

  /* ---------------- 计算 ---------------- */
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
    if (e.entry_type !== 'countdown' || !parseYMD(e.target_date)) return null;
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
    var dayTxt = info.days === 0 ? '今天' : String(info.days);
    var unit = info.days === 0 ? '' : '<span class="lm-unit">天</span>';
    var label = info.days === 0 ? '就是今天' : ('距「' + esc(e.title) + '」还有');
    var sub = info.anniversary ? ('每年 ' + fmtMD(e.occurred_at)) : (info.repeat ? ('每年 ' + fmtMD(e.target_date)) : fmtCN(e.target_date));
    if (e.entry_type === 'event' && info.anniversary) sub = '每年 ' + fmtMD(e.occurred_at);
    return '<button type="button" class="lm-hero-card" data-action="open-entry" data-id="' + esc(e.id) + '">' +
      '<div class="lm-hero-ring">' + ring(info.progress) +
      '<div class="lm-ring-center"><b>' + dayTxt + '</b>' + unit + '</div></div>' +
      '<div class="lm-hero-info"><div class="lm-hero-title">' + esc(e.title) + '</div>' +
      '<div class="lm-hero-label">' + label + '</div>' +
      '<div class="lm-hero-sub">' + esc(sub) + ' · 目标 ' + esc(fmtYMDShort(info.targetDate)) + '</div>' +
      '<div class="lm-hero-kind">' + (info.anniversary ? '纪念日（每年重复）' : (info.repeat ? '倒计时（每年重复）' : '倒计时')) + '</div></div>' +
      '</button>';
  }
  function renderBirthCard() {
    var today = todayStr();
    var b = state.birthDate;
    if (b && parseYMD(b)) {
      var days = daysBetween(b, today);
      var pct = yearProgress(today);
      if (days == null) days = 0;
      return '<div class="lm-birth-card">' +
        '<div class="lm-birth-left"><div class="lm-birth-kicker">出生至今</div>' +
        '<div class="lm-birth-days"><b>' + Math.max(0, days) + '</b><span>天</span></div>' +
        '<div class="lm-birth-sub">' + esc(fmtCN(b)) + ' · 今年已过 ' + Math.round(pct * 100) + '%</div></div>' +
        '<div class="lm-birth-right">' + ring(pct) + '</div>' +
        '<button type="button" class="lm-mini-link" data-action="open-birth">修改</button></div>';
    }
    return '<div class="lm-birth-card lm-birth-empty">' +
      '<div><div class="lm-birth-kicker">出生至今</div><div class="lm-birth-sub">设置出生日期后，显示你来到世界的天数；只保存在本机。</div></div>' +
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
        var e = x.e, od = Math.abs(x.info.days);
        h += '<div class="lm-card lm-card-row">' +
          '<button type="button" class="lm-card-main" data-action="open-entry" data-id="' + esc(e.id) + '">' +
          '<div class="lm-row-title">' + esc(e.title) + '</div>' +
          '<div class="lm-row-sub">已到期 ' + od + ' 天 · 目标 ' + esc(fmtCN(e.target_date)) + '</div></button>' +
          '<button type="button" class="lm-btn tiny primary" data-action="convert" data-id="' + esc(e.id) + '">转为事件</button></div>';
      });
      h += '</div></section>';
    }

    if (elapsed.length) {
      h += '<section class="lm-section"><div class="lm-sec-head"><h3>正计时</h3><span class="lm-count">' + elapsed.length + ' 个</span></div><div class="lm-elapsed-list">';
      elapsed.forEach(function (e) {
        var d = elapsedDays(e);
        var isFuture = d < 0;
        h += '<button type="button" class="lm-elapsed-card" data-action="open-entry" data-id="' + esc(e.id) + '">' +
          '<div class="lm-elapsed-main"><div class="lm-row-title">' + esc(e.title) + '</div>' +
          '<div class="lm-row-sub">起点 ' + esc(fmtCN(e.occurred_at)) + '</div></div>' +
          '<div class="lm-elapsed-num">' + (isFuture ? ('还有 ' + (-d) + ' 天开始') : ('<b>' + d + '</b><span>天</span>')) + '</div></button>';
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
    var extra = '';
    var d = daysBetween(today, it.date);
    if (it.kind === 'event') {
      badges.push(it.future ? '计划 / 心愿' : '人生事件');
      if (e.repeat_yearly) {
        badges.push('每年重复');
        var nx = nextOccurrence(e.occurred_at);
        if (nx) extra = nx.days === 0 ? '就是今天' : ('距下次 ' + nx.days + ' 天');
      }
      if (it.future) extra = d > 0 ? ('还有 ' + d + ' 天') : '今天';
    } else if (it.kind === 'elapsed') {
      badges.push('正计时起点');
      var ed = elapsedDays(e);
      extra = ed == null ? '' : (ed < 0 ? ('还有 ' + (-ed) + ' 天开始') : ('至今 ' + ed + ' 天'));
    } else if (it.kind === 'countdown') {
      badges.push(e.repeat_yearly ? '每年重复倒计时' : '倒计时目标');
      if (it.info) extra = it.info.days === 0 ? '就是今天' : (it.info.days > 0 ? ('还有 ' + it.info.days + ' 天') : ('已到期 ' + Math.abs(it.info.days) + ' 天'));
    }
    var media = '';
    if (e.media_urls && e.media_urls.length) {
      media = '<div class="lm-card-media"><img src="' + esc(e.media_urls[0]) + '" alt="配图" loading="lazy"></div>';
    }
    var meta = '';
    if (e.emotion) meta += '<span class="lm-chip">' + esc(e.emotion) + '</span>';
    (e.tags || []).slice(0, 4).forEach(function (t) { meta += '<span class="lm-tag">#' + esc(t) + '</span>'; });
    return '<button type="button" class="lm-tl-card" data-action="open-entry" data-id="' + esc(e.id) + '">' +
      '<div class="lm-tl-date">' + esc(fmtMD(mainDate)) + (e.repeat_yearly ? '<span>每年</span>' : '') + '</div>' +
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
      var num = info.overdue ? '已到期' : (info.days === 0 ? '今天' : String(info.days));
      var unit = info.overdue || info.days === 0 ? '' : '<span class="lm-unit">天</span>';
      return '<div class="lm-detail-hero"><div class="lm-detail-ring">' + ring(info.progress) +
        '<div class="lm-detail-hero-center"><b>' + num + '</b>' + unit + '</div></div>' +
        '<div class="lm-detail-hero-sub">' + (info.overdue ? ('已到期 ' + Math.abs(info.days) + ' 天') : (info.days === 0 ? '就是今天' : ('距离目标还有 ' + info.days + ' 天'))) + '</div>' +
        '<div class="lm-detail-hero-date">目标 ' + esc(fmtCN(info.targetDate)) + (info.repeat ? ' · 每年重复' : '') + '</div></div>';
    }
    if (e.entry_type === 'elapsed') {
      var d = elapsedDays(e);
      var isFuture = d < 0;
      return '<div class="lm-detail-hero plain"><div class="lm-detail-elapsed"><b>' + (isFuture ? '还有 ' + (-d) + ' 天' : d) + '</b>' + (isFuture ? '' : '<span>天</span>') + '</div>' +
        '<div class="lm-detail-hero-sub">' + (isFuture ? '尚未到起点' : '从起点至今') + '</div>' +
        '<div class="lm-detail-hero-date">起点 ' + esc(fmtCN(e.occurred_at)) + '</div></div>';
    }
    // event
    var p = parseYMD(e.occurred_at);
    var dd = daysBetween(today, e.occurred_at);
    var sub = '人生事件';
    if (dd != null) {
      if (dd > 0) sub = '未来计划' + (dd === 0 ? '' : ' · 还有 ' + dd + ' 天');
      else if (dd === 0) sub = '就是今天';
      else sub = '过去的记录 · ' + (-dd) + ' 天前';
    }
    if (e.repeat_yearly) {
      var nx = nextOccurrence(e.occurred_at);
      if (nx) sub += ' · 每年重复' + (nx.days === 0 ? ' · 就是今天' : ' · 距下次 ' + nx.days + ' 天');
    }
    return '<div class="lm-detail-hero date"><div class="lm-detail-date">' + (p ? (p.m + '月' + p.d + '日') : '') + '<span>' + (p ? p.y + '年' : '') + '</span></div>' +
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
      '<button type="button" class="lm-btn tiny danger" data-action="ask-delete" data-id="' + esc(e.id) + '">删除</button></div></div>';
    h += renderDetailHero(e);
    h += '<div class="lm-detail-card">';
    h += '<div class="lm-detail-badges"><span class="lm-badge accent">' + esc(typeLabel) + '</span>' +
      (e.converted_from ? '<span class="lm-badge">由倒计时转为事件</span>' : '') +
      (e.converted_from ? (source ? '<button type="button" class="lm-inline-link" data-action="open-entry" data-id="' + esc(source.id) + '">查看原倒计时</button>' : '<span class="lm-mini-note">原倒计时记录已删除</span>') : '') +
      '</div>';
    h += '<h2 class="lm-detail-title">' + esc(e.title) + '</h2>';
    h += '<div class="lm-detail-date-line">' + (e.entry_type === 'countdown' ? ('目标日期：' + esc(fmtCN(e.target_date))) : ('记录日期：' + esc(fmtCN(e.occurred_at)))) +
      (e.repeat_yearly && e.entry_type !== 'elapsed' ? ' · 每年重复' : '') + '</div>';
    if (e.content) h += '<div class="lm-detail-content">' + esc(e.content) + '</div>';
    h += media;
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
      repeat_yearly: false, media_urls: [], emotion: '', tags: [], created_at: '', updated_at: '', converted_from: null
    };
  }
  function openEdit(id) {
    if (id) {
      var e = getEntry(id); if (!e) return;
      ui.draft = Object.assign({}, e, { media_urls: e.media_urls.slice(), tags: e.tags.slice() });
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
    if (type === 'countdown') hint = '填你期待的那一天；支持每年重复（如生日、纪念日）。到期后可一键转为人生事件。';
    if (type === 'elapsed') hint = '填起点日期（例如入职、出发、开始某件事的那天）；显示从那天到今天的天数。';
    var h = '';
    h += '<div class="lm-subhead"><button type="button" class="lm-back" data-action="back">‹ 返回</button><div class="lm-subhead-title">' + (isNew ? '新建记录' : '编辑记录') + '</div><div class="lm-subhead-actions"></div></div>';
    h += '<div class="lm-form-card">';
    h += '<div class="lm-field"><label>类型</label><div class="lm-type-seg">';
    ['elapsed', 'countdown', 'event'].forEach(function (t) {
      h += '<button type="button" class="lm-type-btn' + (t === type ? ' active' : '') + '" data-action="set-type" data-type="' + t + '">' + TYPES[t].label + '</button>';
    });
    h += '</div><div class="lm-hint">' + esc(hint) + '</div></div>';
    h += '<div class="lm-field"><label for="lmTitle">标题</label><input id="lmTitle" class="lm-input" type="text" maxlength="60" placeholder="' + (type === 'event' ? '例如：第一次去看海' : type === 'countdown' ? '例如：生日 / 纪念日 / 出发日' : '例如：开始学画画') + '" value="' + esc(d.title) + '"></div>';
    h += '<div class="lm-field"><label for="lmDate">' + (type === 'countdown' ? '目标日期' : type === 'elapsed' ? '起点日期' : '发生时间') + '</label>' +
      '<input id="lmDate" class="lm-input" type="date" value="' + esc(dateVal || '') + '"></div>';
    if (type !== 'elapsed') {
      h += '<label class="lm-check"><input id="lmRepeat" type="checkbox"' + (d.repeat_yearly ? ' checked' : '') + '><span>每年重复（生日 / 相识日 / 纪念日）</span></label>';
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
    var rp = root.querySelector('#lmRepeat'); if (rp) d.repeat_yearly = !!rp.checked;
    var c = root.querySelector('#lmContent'); if (c) d.content = c.value;
    var em = root.querySelector('#lmEmotion'); if (em) d.emotion = em.value;
    var tg = root.querySelector('#lmTags'); if (tg) {
      d.tags = String(tg.value || '').split(/[,，、;；\s]+/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8);
    }
  }
  function setType(t) {
    if (!ui.draft || ['countdown', 'elapsed', 'event'].indexOf(t) < 0) return;
    collectForm();
    var d = ui.draft;
    var oldDate = d.entry_type === 'countdown' ? d.target_date : d.occurred_at;
    d.entry_type = t;
    if (t === 'countdown') { if (!d.target_date) d.target_date = oldDate || todayStr(); }
    else { if (!d.occurred_at) d.occurred_at = oldDate || todayStr(); }
    if (t === 'elapsed') d.repeat_yearly = false;
    render();
  }
  function saveEntry() {
    collectForm();
    var d = ui.draft; if (!d) return;
    var title = String(d.title || '').trim();
    if (!title) { toast('请填写标题', 'error'); return; }
    var dateVal = d.entry_type === 'countdown' ? d.target_date : d.occurred_at;
    if (!parseYMD(dateVal)) { toast('请选择有效的' + (d.entry_type === 'countdown' ? '目标日期' : d.entry_type === 'elapsed' ? '起点日期' : '发生日期'), 'error'); return; }
    var now = nowISO();
    if (d.id) {
      var e = getEntry(d.id);
      if (!e) { toast('记录不存在，可能已被删除', 'error'); ui.screen = 'home'; render(); return; }
      e.entry_type = d.entry_type;
      if (d.entry_type === 'countdown') { e.target_date = d.target_date; e.occurred_at = ''; }
      else { e.occurred_at = d.occurred_at; e.target_date = ''; }
      e.repeat_yearly = d.entry_type === 'elapsed' ? false : !!d.repeat_yearly;
      e.title = title.slice(0, 60);
      e.content = String(d.content || '').slice(0, 4000);
      e.media_urls = (d.media_urls || []).slice(0, 2);
      e.emotion = String(d.emotion || '').trim().slice(0, 16);
      e.tags = (d.tags || []).slice(0, 8);
      e.updated_at = now;
      if (!save()) return;
      ui.id = e.id; ui.screen = 'detail';
      toast('已保存修改', 'ok');
      render(); scrollLifeTop();
      return;
    }
    var ne = normEntry({
      id: uid(), user_id: state.userId, entry_type: d.entry_type, title: title.slice(0, 60),
      content: String(d.content || '').slice(0, 4000),
      occurred_at: d.entry_type === 'countdown' ? '' : d.occurred_at,
      target_date: d.entry_type === 'countdown' ? d.target_date : '',
      repeat_yearly: d.entry_type === 'elapsed' ? false : !!d.repeat_yearly,
      media_urls: (d.media_urls || []).slice(0, 2), emotion: String(d.emotion || '').trim().slice(0, 16),
      tags: (d.tags || []).slice(0, 8), visibility: 'private', converted_from: null,
      created_at: now, updated_at: now
    });
    if (!ne) { toast('内容无效，请检查后重试', 'error'); return; }
    state.entries.push(ne);
    if (!save()) { state.entries.pop(); return; }
    ui.id = ne.id; ui.screen = 'detail';
    toast('已保存', 'ok');
    render(); scrollLifeTop();
  }
  function convertCountdown(id) {
    var e = getEntry(id);
    if (!e || e.entry_type !== 'countdown') return;
    if (linkedEventFor(e.id)) { toast('这个倒计时已经转为事件了'); ui.id = e.id; ui.screen = 'detail'; render(); return; }
    var when = e.target_date;
    if (e.repeat_yearly) {
      var nx = nextOccurrence(e.target_date);
      if (nx) when = nx.date;
    }
    if (!parseYMD(when)) { toast('目标日期无效，无法转换', 'error'); return; }
    var now = nowISO();
    var ev = normEntry({
      id: uid(), user_id: state.userId, entry_type: 'event', title: e.title, content: e.content,
      occurred_at: when, target_date: '', repeat_yearly: !!e.repeat_yearly,
      media_urls: (e.media_urls || []).slice(0, 2), emotion: e.emotion,
      tags: (e.tags || []).slice(0, 8), visibility: 'private', converted_from: e.id,
      created_at: now, updated_at: now
    });
    if (!ev) { toast('转换失败：数据无效', 'error'); return; }
    state.entries.push(ev);
    if (!save()) { state.entries.pop(); return; }
    ui.id = ev.id; ui.screen = 'detail';
    toast('已转为人生事件，原倒计时记录已保留', 'ok');
    render(); scrollLifeTop();
  }
  function deleteEntry(id) {
    var idx = -1;
    for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    var removed = state.entries.splice(idx, 1)[0];
    if (!save()) { state.entries.splice(idx, 0, removed); return; }
    ui.screen = 'home'; ui.id = null;
    toast('已删除', 'ok');
    render(); scrollLifeTop();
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
    h += '<div class="lm-head"><div><h2>人生时间表</h2><p class="lm-sub">关于你自己 · 仅本机私有</p></div>' +
      '<button type="button" class="lm-btn primary" data-action="new">＋ 新建</button></div>';
    h += '<div class="lm-segbar" role="tablist">' +
      '<button type="button" class="lm-seg' + (ui.view === 'countdown' ? ' active' : '') + '" data-action="view" data-view="countdown">倒计时</button>' +
      '<button type="button" class="lm-seg' + (ui.view === 'timeline' ? ' active' : '') + '" data-action="view" data-view="timeline">时间线</button></div>';
    h += ui.view === 'timeline' ? renderTimelineView() : renderCountdownView();
    h += '<div class="lm-foot"><button type="button" class="lm-btn link danger" data-action="ask-clear-all">清空时间表数据</button></div>';
    return h;
  }
  function renderModals() {
    var h = '';
    if (ui.birthOpen) {
      h += '<div class="lm-overlay" data-action="overlay"><div class="lm-sheet" role="dialog" aria-modal="true">' +
        '<h3>设置出生日期</h3><p class="lm-sheet-sub">只保存在本机，用于显示「出生至今」的天数。</p>' +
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
    if (!root) root = document.getElementById('lifeApp');
    if (!root) return;
    var body;
    if (ui.screen === 'detail') body = renderDetail();
    else if (ui.screen === 'edit') body = renderEdit();
    else body = renderHome();
    root.innerHTML = '<div class="lm-module">' + body + '</div>' + renderModals();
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
    if (action === 'new') { openEdit(null); return; }
    if (action === 'open-entry') { var id = el.dataset.id; if (id && getEntry(id)) { ui.id = id; ui.screen = 'detail'; render(); scrollLifeTop(); } return; }
    if (action === 'back') {
      if (ui.screen === 'edit') { ui.screen = ui.id ? 'detail' : 'home'; collectForm(); render(); }
      else { ui.screen = 'home'; ui.id = null; render(); }
      scrollLifeTop(); return;
    }
    if (action === 'edit') { openEdit(el.dataset.id); return; }
    if (action === 'ask-delete') {
      var did = el.dataset.id; var de = getEntry(did); if (!de) return;
      askConfirm('删除这条记录？', '删除后无法恢复。' + (de.entry_type === 'countdown' ? '（如果它已转为事件，转换后的事件不会被一起删除。）' : ''), '删除', function () { deleteEntry(did); });
      return;
    }
    if (action === 'convert') { collectIfEdit(); convertCountdown(el.dataset.id); return; }
    if (action === 'save') { saveEntry(); return; }
    if (action === 'set-type') { setType(el.dataset.type); return; }
    if (action === 'rm-media') {
      collectForm();
      var idx = parseInt(el.dataset.idx, 10);
      if (ui.draft && ui.draft.media_urls && idx >= 0) { ui.draft.media_urls.splice(idx, 1); render(); }
      return;
    }
    if (action === 'open-birth') { ui.birthOpen = true; render(); return; }
    if (action === 'close-birth') { ui.birthOpen = false; render(); return; }
    if (action === 'clear-birth') { state.birthDate = ''; save(); ui.birthOpen = false; render(); return; }
    if (action === 'save-birth') {
      var inp = root.querySelector('#lmBirthDate');
      var v = inp ? inp.value : '';
      if (!parseYMD(v)) { toast('请选择有效的出生日期', 'error'); return; }
      if (daysBetween(v, todayStr()) < 0) { toast('出生日期不能晚于今天', 'error'); return; }
      state.birthDate = v; save(); ui.birthOpen = false; render(); return;
    }
    if (action === 'ask-clear-all') {
      askConfirm('清空时间表数据？', '将删除所有人生事件、倒计时、正计时、配图和出生日期，且无法恢复。', '全部清空', function () {
        clearAll(false);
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
    }
  }

  /* ---------------- 对外接口 ---------------- */
  function clearAll(silent) {
    state = { version: 1, userId: uid(), birthDate: '', entries: [] };
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    save();
    ui.screen = 'home'; ui.id = null; ui.draft = null; ui.confirm = null; ui.birthOpen = false;
    render();
    if (!silent) toast('已清空时间表数据', 'ok');
  }
  function onShow() { render(); }
  function init() {
    if (ui.init) return;
    root = document.getElementById('lifeApp');
    if (!root) return;
    ui.init = true;
    root.addEventListener('click', onRootClick);
    root.addEventListener('change', onRootChange);
    render();
  }
  window.LifeModule = { init: init, clearAll: clearAll, onShow: onShow };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
