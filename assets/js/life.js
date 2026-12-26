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
  var TIME_TYPE_LABELS = { point: '时间点', range: '时间段', ongoing: '开始至今', fuzzy: '模糊时间' };
  var PRECISION_LABELS = { year: '年', month: '月', day: '日' };
  var FUZZY_KIND_LABELS = { year: '某年', season: '某季节', month_part: '某月上旬/中旬/下旬', approx: '大约某个时间段', custom: '自定义描述' };
  var SEASON_LABELS = { spring: '春季', summer: '夏季', autumn: '秋季', winter: '冬季' };
  var PART_LABELS = { early: '上旬', mid: '中旬', late: '下旬' };
  var MAX_SUB_EVENTS = 30;

  var ui = {
    view: 'countdown', screen: 'home', id: null, draft: null,
    confirm: null, birthOpen: false, imgBusy: false,
    ownerPersonaId: '', scope: 'self', theme: 'normal', fmt: 'ymd',
    lifeYear: null, expectOpen: false, expectDraft: null, expectMode: 'preset'
  };
  var state = { userId: '', birthDate: '', lifeExpectancy: null, entries: [], ownerPersonaId: '', scope: 'self', ownerName: '', ownerConsent: true, selfId: '', personas: [], shareMap: {} };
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

  /* ---------------- 时间类型（v4）工具 ---------------- */
  function parseStrictYMD(s) {
    if (window.LifeCal && LifeCal.parseYMD) return LifeCal.parseYMD(s);
    return parseYMD(s);
  }
  function fmtYMD3(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  function fmtCN3(y, m, d) { return y + '年' + m + '月' + d + '日'; }
  function validYear(v) { var y = parseInt(v, 10); return y >= 1000 && y <= 9999; }
  function validMonth(v) { var m = parseInt(v, 10); return m >= 1 && m <= 12; }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function validDay(y, m, d) { var dd = parseInt(d, 10); return dd >= 1 && dd <= daysInMonth(y, m); }
  function cleanFuzzyKind(v) { return ['year', 'season', 'month_part', 'approx', 'custom'].indexOf(v) >= 0 ? v : 'custom'; }
  function emptyTimeDraft() {
    return {
      time_type: 'point', time_precision: 'day', time_year: null, time_month: null, time_day: null,
      start_precision: 'day', start_year: null, start_month: null, start_day: null,
      end_precision: 'day', end_year: null, end_month: null, end_day: null,
      fuzzy_kind: 'year', fuzzy_year: null, fuzzy_season: 'spring', fuzzy_month: 1, fuzzy_part: 'early', fuzzy_text: ''
    };
  }
  function normalizeSubUi(s) {
    s = s || {};
    var out = {
      id: s.id || uid(), title: String(s.title || ''), content: String(s.content || ''),
      time_type: ['point', 'range', 'ongoing', 'fuzzy'].indexOf(s.time_type) >= 0 ? s.time_type : 'point',
      time_precision: ['year', 'month', 'day'].indexOf(s.time_precision) >= 0 ? s.time_precision : 'day',
      time_year: s.time_year != null ? parseInt(s.time_year, 10) : null,
      time_month: s.time_month != null ? parseInt(s.time_month, 10) : null,
      time_day: s.time_day != null ? parseInt(s.time_day, 10) : null,
      occurred_at: s.occurred_at || null,
      start_precision: ['year', 'month', 'day'].indexOf(s.start_precision) >= 0 ? s.start_precision : 'day',
      start_year: s.start_year != null ? parseInt(s.start_year, 10) : null,
      start_month: s.start_month != null ? parseInt(s.start_month, 10) : null,
      start_day: s.start_day != null ? parseInt(s.start_day, 10) : null,
      end_precision: ['year', 'month', 'day'].indexOf(s.end_precision) >= 0 ? s.end_precision : 'day',
      end_year: s.end_year != null ? parseInt(s.end_year, 10) : null,
      end_month: s.end_month != null ? parseInt(s.end_month, 10) : null,
      end_day: s.end_day != null ? parseInt(s.end_day, 10) : null,
      fuzzy_kind: cleanFuzzyKind(s.fuzzy_kind),
      fuzzy_year: s.fuzzy_year != null ? parseInt(s.fuzzy_year, 10) : null,
      fuzzy_season: ['spring', 'summer', 'autumn', 'winter'].indexOf(s.fuzzy_season) >= 0 ? s.fuzzy_season : 'spring',
      fuzzy_month: s.fuzzy_month != null ? parseInt(s.fuzzy_month, 10) : 1,
      fuzzy_part: ['early', 'mid', 'late'].indexOf(s.fuzzy_part) >= 0 ? s.fuzzy_part : 'early',
      fuzzy_text: String(s.fuzzy_text || ''),
      children: []
    };
    var sp = parseStrictYMD(s.occurred_at);
    if (sp && out.time_type === 'point') {
      if (out.time_precision === 'day') { out.time_year = sp.y; out.time_month = sp.m; out.time_day = sp.d; }
      else if (out.time_precision === 'month') { out.time_year = out.time_year || sp.y; out.time_month = out.time_month || sp.m; }
      else { out.time_year = out.time_year || sp.y; }
    }
    if (out.time_type === 'point' && !sp && out.time_year && out.time_month && out.time_day) {
      out.occurred_at = fmtYMD3(out.time_year, out.time_month, out.time_day);
    }
    out.children = parseJsonArr(s.children).map(normalizeSubUi);
    return out;
  }
  function normalizeUiEntry(r) {
    var e = Object.assign({}, r, {
      media_urls: parseJsonArr(r.media_urls),
      tags: parseJsonArr(r.tags),
      repeat_yearly: !!r.repeat_yearly,
      is_shared: !!r.is_shared,
      calendar_type: r.calendar_type === 'lunar' ? 'lunar' : 'solar',
      lunar_month: r.lunar_month || null,
      lunar_day: r.lunar_day || null,
      lunar_is_leap: !!r.lunar_is_leap,
      sub_events: parseJsonArr(r.sub_events).map(normalizeSubUi)
    });
    var tt = (e.entry_type === 'countdown' || e.entry_type === 'elapsed') ? 'point' :
      (['point', 'range', 'ongoing', 'fuzzy'].indexOf(r.time_type) >= 0 ? r.time_type : 'point');
    e.time_type = tt;
    var base = e.entry_type === 'countdown' ? e.target_date : e.occurred_at;
    var p = parseStrictYMD(base);
    e.time_precision = ['year', 'month', 'day'].indexOf(r.time_precision) >= 0 ? r.time_precision : 'day';
    if (e.entry_type === 'countdown' || e.entry_type === 'elapsed') e.time_precision = 'day';
    else if (tt === 'range' || tt === 'ongoing') e.time_precision = null;
    else if (tt === 'fuzzy') e.time_precision = 'fuzzy';
    e.time_year = r.time_year != null ? parseInt(r.time_year, 10) : (p ? p.y : null);
    e.time_month = r.time_month != null ? parseInt(r.time_month, 10) : (p ? p.m : null);
    e.time_day = r.time_day != null ? parseInt(r.time_day, 10) : (p ? p.d : null);
    if (tt === 'point') {
      if (e.time_precision === 'year') { e.time_month = null; e.time_day = null; }
      if (e.time_precision === 'month') { e.time_day = null; }
      if (e.time_precision === 'day' && p) {
        e.time_year = p.y; e.time_month = p.m; e.time_day = p.d;
      }
    }
    e.start_precision = ['year', 'month', 'day'].indexOf(r.start_precision) >= 0 ? r.start_precision : ((tt === 'range' || tt === 'ongoing') ? 'day' : null);
    e.start_year = r.start_year != null ? parseInt(r.start_year, 10) : null;
    e.start_month = r.start_month != null ? parseInt(r.start_month, 10) : null;
    e.start_day = r.start_day != null ? parseInt(r.start_day, 10) : null;
    e.end_precision = ['year', 'month', 'day'].indexOf(r.end_precision) >= 0 ? r.end_precision : (tt === 'range' ? 'day' : null);
    e.end_year = r.end_year != null ? parseInt(r.end_year, 10) : null;
    e.end_month = r.end_month != null ? parseInt(r.end_month, 10) : null;
    e.end_day = r.end_day != null ? parseInt(r.end_day, 10) : null;
    e.fuzzy_kind = r.fuzzy_kind ? cleanFuzzyKind(r.fuzzy_kind) : (tt === 'fuzzy' ? 'custom' : null);
    e.fuzzy_year = r.fuzzy_year != null ? parseInt(r.fuzzy_year, 10) : null;
    e.fuzzy_season = r.fuzzy_season || null;
    e.fuzzy_month = r.fuzzy_month != null ? parseInt(r.fuzzy_month, 10) : null;
    e.fuzzy_part = r.fuzzy_part || null;
    e.fuzzy_text = r.fuzzy_text || '';
    return e;
  }
  function pointLabelFrom(f) {
    var pr = f.time_precision || 'day';
    if (pr === 'year') return validYear(f.time_year) ? (parseInt(f.time_year, 10) + '年') : '时间未知';
    if (pr === 'month') return (validYear(f.time_year) && validMonth(f.time_month)) ? (parseInt(f.time_year, 10) + '年' + parseInt(f.time_month, 10) + '月') : '时间未知';
    if (validYear(f.time_year) && validMonth(f.time_month) && validDay(f.time_year, f.time_month, f.time_day)) return fmtCN3(parseInt(f.time_year, 10), parseInt(f.time_month, 10), parseInt(f.time_day, 10));
    var p = parseStrictYMD(f.occurred_at);
    return p ? fmtCN3(p.y, p.m, p.d) : '时间未知';
  }
  function rangeEndpointLabel(f, prefix) {
    var pr = f[prefix + '_precision'] || 'day';
    var y = f[prefix + '_year'], m = f[prefix + '_month'], d = f[prefix + '_day'];
    if (!validYear(y)) return '时间未知';
    if (pr === 'year') return parseInt(y, 10) + '年';
    if (pr === 'month') return validMonth(m) ? (parseInt(y, 10) + '年' + parseInt(m, 10) + '月') : '时间未知';
    return (validMonth(m) && validDay(y, m, d)) ? fmtCN3(parseInt(y, 10), parseInt(m, 10), parseInt(d, 10)) : '时间未知';
  }
  function fuzzyLabelFrom(f) {
    var kind = cleanFuzzyKind(f.fuzzy_kind);
    var y = validYear(f.fuzzy_year) ? parseInt(f.fuzzy_year, 10) : null;
    if (kind === 'year') return y ? (y + '年') : '某年（未填年份）';
    if (kind === 'season') return (y ? y + '年' : '') + (SEASON_LABELS[f.fuzzy_season] || '某季节');
    if (kind === 'month_part') return (y ? y + '年' : '') + (validMonth(f.fuzzy_month) ? parseInt(f.fuzzy_month, 10) + '月' : '') + (PART_LABELS[f.fuzzy_part] || '上旬');
    if (kind === 'approx') return (y ? y + '年 · ' : '') + '大约：' + (String(f.fuzzy_text || '').trim() || '（未填写描述）');
    return String(f.fuzzy_text || '').trim() || '自定义时间';
  }
  function pointTimeLabel(e) { return pointLabelFrom(e); }
  function entryTimeLabel(e) {
    if (!e) return '';
    if (e.entry_type === 'countdown') return fmtCN(e.target_date) || '目标日期未设置';
    if (e.entry_type === 'elapsed') return fmtCN(e.occurred_at) || '起点日期未设置';
    var tt = e.time_type || 'point';
    if (tt === 'range') return rangeEndpointLabel(e, 'start') + ' — ' + rangeEndpointLabel(e, 'end');
    if (tt === 'ongoing') return rangeEndpointLabel(e, 'start') + ' — 至今';
    if (tt === 'fuzzy') return fuzzyLabelFrom(e);
    return pointLabelFrom(e);
  }
  function subTimeLabel(s) {
    if (!s) return '';
    var tt = s.time_type || 'point';
    if (tt === 'range') return rangeEndpointLabel(s, 'start') + ' — ' + rangeEndpointLabel(s, 'end');
    if (tt === 'ongoing') return rangeEndpointLabel(s, 'start') + ' — 至今';
    if (tt === 'fuzzy') return fuzzyLabelFrom(s);
    return pointLabelFrom(s);
  }
  function subTimeKindLabel(s) {
    var tt = s && s.time_type ? s.time_type : 'point';
    if (tt === 'range') return '时间段';
    if (tt === 'ongoing') return '开始至今';
    if (tt === 'fuzzy') return '模糊时间';
    return '时间点 · ' + (PRECISION_LABELS[s && s.time_precision] || '日');
  }
  function entryTimeKindLabel(e) {
    if (!e) return '';
    if (e.entry_type !== 'event') return '时间点 · 精确到日';
    var tt = e.time_type || 'point';
    if (tt === 'range') return '时间段';
    if (tt === 'ongoing') return '开始至今';
    if (tt === 'fuzzy') return '模糊时间 · ' + (FUZZY_KIND_LABELS[cleanFuzzyKind(e.fuzzy_kind)] || '自定义');
    return '时间点 · 精确到' + (PRECISION_LABELS[e.time_precision] || '日');
  }
  function timeSpecLower(f) {
    var tt = f.time_type || 'point';
    if (tt === 'range' || tt === 'ongoing') {
      var pr = f.start_precision || 'day';
      if (!validYear(f.start_year)) return '9999-12-31';
      if (pr === 'year') return fmtYMD3(parseInt(f.start_year, 10), 1, 1);
      if (pr === 'month') return fmtYMD3(parseInt(f.start_year, 10), validMonth(f.start_month) ? parseInt(f.start_month, 10) : 1, 1);
      return (validMonth(f.start_month) && validDay(f.start_year, f.start_month, f.start_day)) ? fmtYMD3(parseInt(f.start_year, 10), parseInt(f.start_month, 10), parseInt(f.start_day, 10)) : '9999-12-31';
    }
    if (tt === 'fuzzy') {
      return validYear(f.fuzzy_year) ? fmtYMD3(parseInt(f.fuzzy_year, 10), 1, 1) : '9999-12-31';
    }
    var pr2 = f.time_precision || 'day';
    if (!validYear(f.time_year)) {
      var p0 = parseStrictYMD(f.occurred_at);
      return p0 ? fmtYMD3(p0.y, p0.m, p0.d) : '9999-12-31';
    }
    if (pr2 === 'year') return fmtYMD3(parseInt(f.time_year, 10), 1, 1);
    if (pr2 === 'month') return fmtYMD3(parseInt(f.time_year, 10), validMonth(f.time_month) ? parseInt(f.time_month, 10) : 1, 1);
    return (validMonth(f.time_month) && validDay(f.time_year, f.time_month, f.time_day)) ? fmtYMD3(parseInt(f.time_year, 10), parseInt(f.time_month, 10), parseInt(f.time_day, 10)) : '9999-12-31';
  }
  function entrySortKey(e) {
    if (!e) return '9999-12-31';
    if (e.entry_type === 'countdown') return e.target_date || '9999-12-31';
    if (e.entry_type === 'elapsed') return e.occurred_at || '9999-12-31';
    return timeSpecLower(e);
  }
  function entryDisplayYear(e) {
    if (!e) return null;
    if (e.entry_type === 'countdown') return e.target_date ? String(e.target_date).slice(0, 4) : null;
    if (e.entry_type === 'elapsed') return e.occurred_at ? String(e.occurred_at).slice(0, 4) : null;
    var tt = e.time_type || 'point';
    if (tt === 'fuzzy') return validYear(e.fuzzy_year) ? String(parseInt(e.fuzzy_year, 10)) : null;
    if (tt === 'range' || tt === 'ongoing') {
      if (validYear(e.start_year)) return String(parseInt(e.start_year, 10));
      return e.occurred_at ? String(e.occurred_at).slice(0, 4) : null;
    }
    if (validYear(e.time_year)) return String(parseInt(e.time_year, 10));
    return e.occurred_at ? String(e.occurred_at).slice(0, 4) : null;
  }
  function entryIsFutureEvent(e) {
    var t = parseYMD(todayStr()); if (!t) return false;
    if (e.entry_type === 'countdown') { var nx = countdownInfo(e); return !!(nx && nx.days > 0); }
    if (e.entry_type === 'elapsed') return false;
    var tt = e.time_type || 'point';
    if (tt === 'range' || tt === 'ongoing') {
      var span = window.LifeCal ? LifeCal.entrySpan(e) : null;
      return !!(span && span.start > todayStr());
    }
    if (tt === 'fuzzy') return validYear(e.fuzzy_year) && parseInt(e.fuzzy_year, 10) > t.y;
    var pr = e.time_precision || 'day';
    if (pr === 'year') return validYear(e.time_year) && parseInt(e.time_year, 10) > t.y;
    if (pr === 'month') {
      if (!validYear(e.time_year) || !validMonth(e.time_month)) return false;
      var y = parseInt(e.time_year, 10), m = parseInt(e.time_month, 10);
      return y > t.y || (y === t.y && m > t.m);
    }
    var p = parseStrictYMD(e.occurred_at);
    return !!(p && e.occurred_at > todayStr());
  }
  function entryRelativeText(e) {
    if (!e || e.entry_type !== 'event') return '';
    var tt = e.time_type || 'point';
    if (tt === 'range') {
      var span = window.LifeCal ? LifeCal.entrySpan(e) : null;
      if (!span) return '';
      var today = todayStr();
      if (span.end < today) return '已过去';
      if (span.start > today) return e.start_precision === 'day' ? relativePhrase(span.start, today) : '未来计划';
      return '进行中';
    }
    if (tt === 'ongoing') {
      var spanO = window.LifeCal ? LifeCal.entrySpan(e) : null;
      if (!spanO) return '';
      var todayO = todayStr();
      if (spanO.start > todayO) return '尚未开始';
      return '进行中';
    }
    if (tt === 'fuzzy') return '';
    if ((e.time_precision || 'day') === 'day' && parseStrictYMD(e.occurred_at)) return relativePhrase(e.occurred_at, todayStr());
    return '';
  }
  function subEventsOf(e) { return Array.isArray(e.sub_events) ? e.sub_events : []; }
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
  function remainingPercent(progress) {
    var p = Number(progress); if (!isFinite(p)) p = 0;
    p = Math.max(0, Math.min(1, p));
    return Math.round((1 - p) * 100);
  }
  function syncDesktopWidgets() {
    try {
      var countArr = [], elapsedArr = [];
      (state.entries || []).forEach(function (e) {
        if (e.entry_type === 'countdown') {
          var info = countdownInfo(e); if (!info) return;
          countArr.push({ id: e.id, title: e.title || '倒计时', targetDate: info.targetDate });
        } else if (e.entry_type === 'elapsed' && parseYMD(e.occurred_at)) {
          elapsedArr.push({ id: e.id, title: e.title || '正计时', startDate: e.occurred_at });
        }
      });
      if (!window.VoiceMateNative) return;
      if (countArr.length && typeof window.VoiceMateNative.syncCountdownWidgets === 'function') {
        window.VoiceMateNative.syncCountdownWidgets(JSON.stringify(countArr));
      }
      if (elapsedArr.length && typeof window.VoiceMateNative.syncElapsedWidgets === 'function') {
        window.VoiceMateNative.syncElapsedWidgets(JSON.stringify(elapsedArr));
      }
    } catch (err) {}
  }
  function pinWidget(id) {
    var e = getEntry(id);
    if (!e || (e.entry_type !== 'countdown' && e.entry_type !== 'elapsed')) {
      toast('只有倒计时或正计时可以添加到桌面', 'error'); return;
    }
    if (e.entry_type === 'countdown') {
      var info = countdownInfo(e);
      if (!info || !parseYMD(info.targetDate)) { toast('倒计时日期无效，无法添加小部件', 'error'); return; }
      if (!window.VoiceMateNative || typeof window.VoiceMateNative.pinCountdownWidget !== 'function') {
        toast('桌面小部件仅支持在声伴 App 中使用', 'error'); return;
      }
      try {
        var res = String(window.VoiceMateNative.pinCountdownWidget(e.id, e.title || '倒计时', info.targetDate) || '');
        if (res.indexOf('OK') === 0) toast('请在系统弹窗中确认把「' + (e.title || '倒计时') + '」添加到桌面', 'ok');
        else toast(res.indexOf('ERROR:') === 0 ? res.slice(6) : '添加桌面小部件失败', 'error');
      } catch (err) { toast('添加桌面小部件失败：' + ((err && err.message) || err), 'error'); }
      return;
    }
    if (!parseYMD(e.occurred_at)) { toast('正计时起点日期无效，无法添加小部件', 'error'); return; }
    if (!window.VoiceMateNative || typeof window.VoiceMateNative.pinElapsedWidget !== 'function') {
      toast('正计时桌面小部件仅支持在声伴 App 中使用', 'error'); return;
    }
    try {
      var resE = String(window.VoiceMateNative.pinElapsedWidget(e.id, e.title || '正计时', e.occurred_at) || '');
      if (resE.indexOf('OK') === 0) toast('请在系统弹窗中确认把「' + (e.title || '正计时') + '」添加到桌面', 'ok');
      else toast(resE.indexOf('ERROR:') === 0 ? resE.slice(6) : '添加正计时小部件失败', 'error');
    } catch (err2) { toast('添加正计时小部件失败：' + ((err2 && err2.message) || err2), 'error'); }
  }
  function removeEntryWidget(e) {
    try {
      if (!e || !window.VoiceMateNative) return;
      if (e.entry_type === 'countdown' && typeof window.VoiceMateNative.removeCountdownWidget === 'function') {
        window.VoiceMateNative.removeCountdownWidget(e.id);
      } else if (e.entry_type === 'elapsed' && typeof window.VoiceMateNative.removeElapsedWidget === 'function') {
        window.VoiceMateNative.removeElapsedWidget(e.id);
      }
    } catch (err) {}
  }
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
    state.entries = rows.map(normalizeUiEntry);
    if (ui.scope === 'self') {
      state.ownerName = '我'; state.ownerConsent = true;
      var prof = await VoiceDB.getPersonaProfile(ui.ownerPersonaId);
      state.birthDate = (prof && prof.birth_date) || '';
      var exp = prof ? parseInt(prof.life_expectancy, 10) : NaN;
      state.lifeExpectancy = (exp >= 1 && exp <= 150) ? exp : null;
    } else {
      state.birthDate = '';
      state.lifeExpectancy = null;
      var op = await VoiceDB.getPersona(ui.ownerPersonaId);
      state.ownerName = op ? op.display_name : '';
      state.ownerConsent = !!(op && op.consent_confirmed === 1);
    }
    syncDesktopWidgets();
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
    var kind = info.anniversary ? '纪念日（每年重复）' : (info.repeat ? (isLunarCountdown ? '农历倒计时（每年重复）' : '倒计时（每年重复）') : (isLunarCountdown ? '农历倒计时' : '倒计时'));
    return '<button type="button" class="lm-hero-card" data-action="open-entry" data-id="' + esc(e.id) + '">' +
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
      var cal = (window.LifeCal && LifeCal.compute) ? LifeCal.compute({ birthDate: b, today: today, lifespan: state.lifeExpectancy || 80 }) : null;
      var ratio = cal ? cal.livedExactPct / 100 : yearProgress(today);
      var pctText = cal ? cal.livedText : (Math.round(ratio * 100) + '%');
      var lifeN = cal ? cal.lifespan : 80;
      var phrase = relativePhrase(b, today);
      return '<div class="lm-birth-card">' +
        '<div class="lm-birth-left"><div class="lm-birth-kicker">出生至今</div>' +
        '<div class="lm-birth-days lm-birth-period">' + esc(phrase) + '</div>' +
        '<div class="lm-birth-sub">' + esc(fmtCN(b)) + ' · 已活占比 ' + esc(pctText) + '（总寿命 ' + lifeN + ' 岁）</div>' +
        '<button type="button" class="lm-mini-link" data-action="open-birth">修改</button></div>' +
        '<div class="lm-birth-right">' + ring(ratio) + '</div></div>';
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
    var items = [];
    // 时间线只展示「人生事件」；倒计时 / 正计时仅在倒计时页展示
    state.entries.forEach(function (e) {
      if (e.entry_type !== 'event') return;
      var key = entrySortKey(e);
      var y = entryDisplayYear(e) || '未知时间';
      items.push({ e: e, date: key, kind: 'event', year: y, future: entryIsFutureEvent(e) });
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
    var dateText = '';
    if (it.kind === 'event') {
      dateText = entryTimeLabel(e);
      badges.push(it.future ? '计划 / 心愿' : '人生事件');
      if (e.time_type === 'range') badges.push('时间段');
      if (e.time_type === 'ongoing') badges.push(it.future ? '尚未开始' : '进行中');
      if (e.time_type === 'fuzzy') badges.push('模糊时间');
      if (e.repeat_yearly) badges.push('每年重复');
      extra = entryRelativeText(e);
      if (subEventsOf(e).length) badges.push('含 ' + subEventsOf(e).length + ' 个内部事件');
    } else if (it.kind === 'elapsed') {
      dateText = TimeFmt.formatYMD(mainDate) || mainDate;
      badges.push('正计时');
      extra = relativePhrase(mainDate, today);
    } else if (it.kind === 'countdown') {
      dateText = TimeFmt.formatYMD(mainDate) || mainDate;
      badges.push(e.calendar_type === 'lunar' ? '农历倒计时' : '倒计时');
      if (e.repeat_yearly) badges.push('每年重复');
      extra = relativePhrase(mainDate, today);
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
      return '<div class="lm-empty">时间线还是空的。<br>时间线只展示「人生事件」；倒计时与正计时请在「倒计时」页查看。新建一个人生事件记录过去、正在进行中的事，或未来的计划与心愿。</div>';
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
      var pct = remainingPercent(info.progress);
      var lunarNote = '';
      if (isLunar) {
        lunarNote = ' · ' + lunarLabel(e);
        if (info.lunar && parseInt(e.lunar_day, 10) !== info.lunar.day) lunarNote += '（下次按' + LunarCal.dayLabel(info.lunar.day) + '）';
      }
      return '<div class="lm-detail-hero"><div class="lm-detail-ring">' + ring(info.progress) +
        '<div class="lm-detail-hero-center"><b class="lm-ring-word lm-ring-pct">剩余 ' + pct + '%</b></div></div>' +
        '<div class="lm-detail-hero-sub lm-detail-period">' + esc(phrase) + '</div>' +
        '<div class="lm-detail-hero-date">目标 ' + esc(fmtCN(info.targetDate)) + lunarNote + (info.repeat ? ' · 每年重复' : '') + '</div></div>';
    }
    if (e.entry_type === 'elapsed') {
      var phrase2 = relativePhrase(e.occurred_at, today);
      return '<div class="lm-detail-hero plain"><div class="lm-detail-elapsed lm-detail-period">' + esc(phrase2) + '</div>' +
        '<div class="lm-detail-hero-sub">起点 ' + esc(fmtCN(e.occurred_at)) + '</div>' +
        '<div class="lm-detail-hero-date">起点 ' + esc(fmtCN(e.occurred_at)) + '</div></div>';
    }
    var label = entryTimeLabel(e);
    var sub = entryTimeKindLabel(e);
    var rel = entryRelativeText(e);
    if (rel) sub += ' · ' + rel;
    if (e.repeat_yearly && parseYMD(e.occurred_at)) {
      var nx = nextOccurrence(e.occurred_at);
      if (nx) sub += ' · 每年重复' + (nx.days === 0 ? ' · 当天' : ' · 下次 ' + fmtCN(nx.date));
    }
    return '<div class="lm-detail-hero date"><div class="lm-detail-date' + ((e.time_type === 'range' || e.time_type === 'ongoing' || e.time_type === 'fuzzy') ? ' small' : '') + '">' + esc(label) + '</div>' +
      '<div class="lm-detail-hero-sub">' + esc(sub) + '</div></div>';
  }
  function renderSubEventDetail(s, depth) {
    depth = depth || 0;
    var kids = Array.isArray(s.children) ? s.children : [];
    var h = '<div class="lm-sub-detail" style="margin-left:' + (depth * 10) + 'px">' +
      '<div class="lm-sub-detail-head"><b>' + esc(s.title || '内部事件') + '</b><span class="lm-badge">' + esc(subTimeKindLabel(s)) + '</span></div>' +
      '<div class="lm-sub-detail-time">' + esc(subTimeLabel(s)) + '</div>';
    if (s.content) h += '<div class="lm-sub-detail-content">' + esc(s.content) + '</div>';
    if (kids.length) h += kids.map(function (k) { return renderSubEventDetail(k, depth + 1); }).join('');
    h += '</div>';
    return h;
  }
  function renderDetail() {
    var e = getEntry(ui.id);
    if (!e) { ui.screen = 'home'; return renderHome(); }
    var convEv = e.entry_type === 'countdown' ? linkedEventFor(e.id) : null;
    var source = e.converted_from ? getEntry(e.converted_from) : null;
    var typeLabel = TYPES[e.entry_type].label + (e.entry_type === 'event' ? ' · ' + entryTimeKindLabel(e) : '') + (e.repeat_yearly && e.entry_type !== 'elapsed' ? ' · 每年重复' : '');
    var tags = (e.tags || []).map(function (t) { return '<span class="lm-tag">#' + esc(t) + '</span>'; }).join('');
    var media = '';
    if (e.media_urls && e.media_urls.length) {
      media = '<div class="lm-detail-media">' + e.media_urls.map(function (src) { return '<img src="' + esc(src) + '" alt="配图">'; }).join('') + '</div>';
    }
    var subs = e.entry_type === 'event' ? subEventsOf(e) : [];
    var h = '';
    h += '<div class="lm-subhead"><button type="button" class="lm-back" data-action="back">‹ 返回</button>' +
      '<div class="lm-subhead-actions">' + ((e.entry_type === 'countdown' || e.entry_type === 'elapsed') ? '<button type="button" class="lm-btn tiny ghost" data-action="pin-widget" data-id="' + esc(e.id) + '">添加到桌面</button>' : '') +
      '<button type="button" class="lm-btn tiny ghost" data-action="edit" data-id="' + esc(e.id) + '">编辑</button>' +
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
    var dateLine = e.entry_type === 'countdown' ? ('目标日期：' + esc(fmtCN(detailDate))) :
      (e.entry_type === 'elapsed' ? ('起点日期：' + esc(fmtCN(e.occurred_at))) :
        ('发生时间：' + esc(entryTimeLabel(e)) + ' · ' + esc(entryTimeKindLabel(e))));
    h += '<div class="lm-detail-date-line">' + dateLine +
      (e.calendar_type === 'lunar' && e.entry_type === 'countdown' ? ' · ' + esc(lunarLabel(e)) : '') +
      (e.repeat_yearly && e.entry_type !== 'elapsed' ? ' · 每年重复' : '') + '</div>';
    if (e.content) h += '<div class="lm-detail-content">' + esc(e.content) + '</div>';
    if (subs.length) {
      h += '<div class="lm-detail-subs"><div class="lm-sec-head"><h3>内部事件</h3><span class="lm-count">' + subs.length + ' 个</span></div>' +
        subs.map(function (s) { return renderSubEventDetail(s, 0); }).join('') + '</div>';
    }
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
  function blankSub() {
    return {
      id: uid(), title: '', content: '', time_type: 'point', time_precision: 'day',
      time_year: null, time_month: null, time_day: null, occurred_at: null,
      start_precision: 'day', start_year: null, start_month: null, start_day: null,
      end_precision: 'day', end_year: null, end_month: null, end_day: null,
      fuzzy_kind: 'year', fuzzy_year: null, fuzzy_season: 'spring', fuzzy_month: 1,
      fuzzy_part: 'early', fuzzy_text: '', children: []
    };
  }
  function blankDraft() {
    var td = parseStrictYMD(todayStr()) || { y: 2026, m: 1, d: 1 };
    return {
      id: null, entry_type: 'event', title: '', content: '', occurred_at: todayStr(), target_date: '',
      repeat_yearly: false, media_urls: [], emotion: '', tags: [], created_at: '', updated_at: '', converted_from: null,
      shareMine: false, shareWanted: false,
      calendar_type: 'solar', lunar_month: 1, lunar_day: 1, lunar_is_leap: false,
      time_type: 'point', time_precision: 'day',
      time_year: td.y, time_month: td.m, time_day: td.d,
      start_precision: 'day', start_year: null, start_month: null, start_day: null,
      end_precision: 'day', end_year: null, end_month: null, end_day: null,
      fuzzy_kind: 'year', fuzzy_year: null, fuzzy_season: 'spring', fuzzy_month: 1, fuzzy_part: 'early', fuzzy_text: '',
      sub_events: []
    };
  }
  function cloneSub(s) {
    return Object.assign({}, s, { children: (Array.isArray(s.children) ? s.children : []).map(cloneSub) });
  }
  function ensureDraftTimeEnums(obj) {
    obj.time_type = ['point', 'range', 'ongoing', 'fuzzy'].indexOf(obj.time_type) >= 0 ? obj.time_type : 'point';
    obj.time_precision = ['year', 'month', 'day'].indexOf(obj.time_precision) >= 0 ? obj.time_precision : 'day';
    obj.start_precision = ['year', 'month', 'day'].indexOf(obj.start_precision) >= 0 ? obj.start_precision : 'day';
    obj.end_precision = ['year', 'month', 'day'].indexOf(obj.end_precision) >= 0 ? obj.end_precision : 'day';
    obj.fuzzy_kind = cleanFuzzyKind(obj.fuzzy_kind);
    obj.fuzzy_season = ['spring', 'summer', 'autumn', 'winter'].indexOf(obj.fuzzy_season) >= 0 ? obj.fuzzy_season : 'spring';
    obj.fuzzy_part = ['early', 'mid', 'late'].indexOf(obj.fuzzy_part) >= 0 ? obj.fuzzy_part : 'early';
    obj.fuzzy_month = validMonth(obj.fuzzy_month) ? parseInt(obj.fuzzy_month, 10) : 1;
    obj.fuzzy_year = obj.fuzzy_year != null && parseInt(obj.fuzzy_year, 10) >= 1000 && parseInt(obj.fuzzy_year, 10) <= 9999 ? parseInt(obj.fuzzy_year, 10) : null;
    obj.fuzzy_text = String(obj.fuzzy_text == null ? '' : obj.fuzzy_text);
    if (!Array.isArray(obj.children)) obj.children = [];
    return obj;
  }
  function openEdit(id) {
    if (id) {
      var e = getEntry(id); if (!e) return;
      var d = Object.assign({}, e, {
        media_urls: e.media_urls.slice(), tags: e.tags.slice(),
        sub_events: subEventsOf(e).map(cloneSub),
        shareIds: (state.shareMap[e.id] || []).slice(),
        shareWanted: (state.shareMap[e.id] || []).length > 0,
        shareMine: !!state.selfId && e.owner_persona_id === state.selfId,
        calendar_type: e.calendar_type === 'lunar' ? 'lunar' : 'solar',
        lunar_month: e.lunar_month || 1, lunar_day: e.lunar_day || 1, lunar_is_leap: !!e.lunar_is_leap
      });
      ensureDraftTimeEnums(d);
      d.sub_events.forEach(function (s) { ensureDraftTimeEnums(s); });
      if (e.entry_type === 'countdown' || e.entry_type === 'elapsed') {
        d.time_type = 'point'; d.time_precision = 'day';
        var base = e.entry_type === 'countdown' ? e.target_date : e.occurred_at;
        var bp = parseStrictYMD(base);
        if (bp) { d.time_year = bp.y; d.time_month = bp.m; d.time_day = bp.d; }
      }
      ui.draft = d;
      ui.id = id;
    } else {
      ui.draft = blankDraft();
      ui.id = null;
    }
    ui.screen = 'edit';
    render();
    scrollLifeTop();
  }
  function monthInputValue(y, m) {
    return validYear(y) && validMonth(m) ? (parseInt(y, 10) + '-' + pad2(parseInt(m, 10))) : '';
  }
  function dateInputValue(y, m, d) {
    return validYear(y) && validMonth(m) && validDay(y, m, d) ? fmtYMD3(parseInt(y, 10), parseInt(m, 10), parseInt(d, 10)) : '';
  }
  function yearInputValue(y) { return validYear(y) ? String(parseInt(y, 10)) : ''; }
  function optionHtml(value, label, selected) { return '<option value="' + esc(value) + '"' + (selected ? ' selected' : '') + '>' + esc(label) + '</option>'; }

  function renderSubRangeEndpoint(s, prefix, label) {
    var pr = s[prefix + '_precision'] || 'day';
    var h = '<div class="lm-field"><label>' + esc(label) + '</label><div class="lm-field-row">' +
      '<select class="lm-input" data-f="' + prefix + '_precision" data-sub-change="1">' +
      optionHtml('year', '年', pr === 'year') + optionHtml('month', '月', pr === 'month') + optionHtml('day', '日', pr === 'day') +
      '</select>';
    if (pr === 'year') {
      h += '<input class="lm-input" data-f="' + prefix + '_value" type="number" min="1000" max="9999" placeholder="年份" value="' + yearInputValue(s[prefix + '_year']) + '">';
    } else if (pr === 'month') {
      h += '<input class="lm-input" data-f="' + prefix + '_value" type="month" value="' + monthInputValue(s[prefix + '_year'], s[prefix + '_month']) + '">';
    } else {
      h += '<input class="lm-input" data-f="' + prefix + '_value" type="date" value="' + dateInputValue(s[prefix + '_year'], s[prefix + '_month'], s[prefix + '_day']) + '">';
    }
    h += '</div></div>';
    return h;
  }
  function renderSubFuzzyFields(s) {
    var kind = cleanFuzzyKind(s.fuzzy_kind);
    var h = '<div class="lm-field"><label>模糊方式</label><select class="lm-input" data-f="fuzzy_kind" data-sub-change="1">' +
      Object.keys(FUZZY_KIND_LABELS).map(function (k) { return optionHtml(k, FUZZY_KIND_LABELS[k], k === kind); }).join('') +
      '</select></div>';
    if (kind === 'year' || kind === 'season' || kind === 'month_part' || kind === 'approx') {
      h += '<div class="lm-field"><label>年份' + (kind === 'approx' ? '（可不填）' : '') + '</label><input class="lm-input" data-f="fuzzy_year" type="number" min="1000" max="9999" placeholder="如 2024" value="' + yearInputValue(s.fuzzy_year) + '"></div>';
    }
    if (kind === 'season') {
      h += '<div class="lm-field"><label>季节</label><select class="lm-input" data-f="fuzzy_season">' +
        Object.keys(SEASON_LABELS).map(function (k) { return optionHtml(k, SEASON_LABELS[k], k === s.fuzzy_season); }).join('') + '</select></div>';
    }
    if (kind === 'month_part') {
      var mOpts = '';
      for (var i = 1; i <= 12; i++) mOpts += optionHtml(String(i), i + '月', parseInt(s.fuzzy_month, 10) === i);
      var pOpts = Object.keys(PART_LABELS).map(function (k) { return optionHtml(k, PART_LABELS[k], k === s.fuzzy_part); }).join('');
      h += '<div class="lm-field-row"><div class="lm-field"><label>月份</label><select class="lm-input" data-f="fuzzy_month">' + mOpts + '</select></div>' +
        '<div class="lm-field"><label>旬</label><select class="lm-input" data-f="fuzzy_part">' + pOpts + '</select></div></div>';
    }
    if (kind === 'approx' || kind === 'custom') {
      h += '<div class="lm-field"><label>' + (kind === 'approx' ? '大约描述' : '自定义描述') + '</label>' +
        '<input class="lm-input" data-f="fuzzy_text" type="text" maxlength="120" placeholder="' + (kind === 'approx' ? '如：大学期间 / 老家拆迁前后' : '如：小时候的某个夏天') + '" value="' + esc(s.fuzzy_text || '') + '"></div>';
    }
    return h;
  }
  function renderSubTimeFields(s) {
    var tt = s.time_type || 'point';
    var h = '<div class="lm-field"><label>时间类型</label><select class="lm-input" data-f="time_type" data-sub-change="1">' +
      optionHtml('point', '时间点', tt === 'point') + optionHtml('range', '时间段', tt === 'range') +
      optionHtml('ongoing', '开始至今', tt === 'ongoing') + optionHtml('fuzzy', '模糊时间', tt === 'fuzzy') +
      '</select></div>';
    if (tt === 'point') {
      var pr = s.time_precision || 'day';
      var val = '';
      if (pr === 'year') val = yearInputValue(s.time_year);
      else if (pr === 'month') val = monthInputValue(s.time_year, s.time_month);
      else val = dateInputValue(s.time_year, s.time_month, s.time_day);
      var input = pr === 'year' ? '<input class="lm-input" data-f="point_value" type="number" min="1000" max="9999" placeholder="年份" value="' + val + '">' :
        pr === 'month' ? '<input class="lm-input" data-f="point_value" type="month" value="' + val + '">' :
          '<input class="lm-input" data-f="point_value" type="date" value="' + val + '">';
      h += '<div class="lm-field-row"><div class="lm-field"><label>精度</label><select class="lm-input" data-f="time_precision" data-sub-change="1">' +
        optionHtml('year', '年', pr === 'year') + optionHtml('month', '月（年月）', pr === 'month') + optionHtml('day', '日（年月日）', pr === 'day') +
        '</select></div><div class="lm-field"><label>时间</label>' + input + '</div></div>';
    } else if (tt === 'range') {
      h += renderSubRangeEndpoint(s, 'start', '开始时间') + renderSubRangeEndpoint(s, 'end', '结束时间');
    } else if (tt === 'ongoing') {
      h += renderSubRangeEndpoint(s, 'start', '开始时间') + '<div class="lm-hint">开始至今 · 进行中</div>';
    } else {
      h += renderSubFuzzyFields(s);
    }
    return h;
  }
  function renderSubEventEditor(s, idx, path, depth) {
    var h = '<div class="lm-subevent" data-sub-path="' + esc(path) + '">';
    h += '<div class="lm-subevent-head"><b>' + (depth > 0 ? '内部子事件 ' + esc(path) : '内部事件 ' + (idx + 1)) + '</b>' +
      '<button type="button" class="lm-btn tiny danger" data-action="sub-remove" data-path="' + esc(path) + '">移除</button></div>';
    h += '<div class="lm-field"><label>标题</label><input class="lm-input" data-f="title" type="text" maxlength="60" placeholder="例如：一起看日落" value="' + esc(s.title || '') + '"></div>';
    h += '<div class="lm-field"><label>备注 <span class="lm-optional">（可不填）</span></label><textarea class="lm-textarea" data-f="content" rows="2" maxlength="1000" placeholder="内部事件的小记录…">' + esc(s.content || '') + '</textarea></div>';
    h += renderSubTimeFields(s);
    var kids = Array.isArray(s.children) ? s.children : [];
    if (((s.time_type || 'point') === 'range' || (s.time_type || 'point') === 'ongoing') && depth < 2) {
      h += '<div class="lm-sub-children">' + kids.map(function (k, ki) { return renderSubEventEditor(k, ki, path + '.' + ki, depth + 1); }).join('') + '</div>';
      h += '<button type="button" class="lm-btn tiny ghost" data-action="sub-add-child" data-path="' + esc(path) + '">＋ 添加内部子事件（时间段）</button>';
    }
    h += '</div>';
    return h;
  }
  function renderRangeEndpointTop(d, prefix, label) {
    var pr = d[prefix + '_precision'] || 'day';
    var cap = prefix === 'start' ? 'Start' : 'End';
    var h = '<div class="lm-field"><label>' + esc(label) + '</label><div class="lm-type-seg lm-cal-seg">' +
      ['year', 'month', 'day'].map(function (p) {
        return '<button type="button" class="lm-type-btn' + (pr === p ? ' active' : '') + '" data-action="set-range-precision" data-target="' + prefix + '" data-precision="' + p + '">' + PRECISION_LABELS[p] + '</button>';
      }).join('') + '</div>';
    if (pr === 'year') {
      h += '<input id="lm' + cap + 'Year" class="lm-input" type="number" min="1000" max="9999" placeholder="开始/结束年份" value="' + yearInputValue(d[prefix + '_year']) + '">';
    } else if (pr === 'month') {
      h += '<input id="lm' + cap + 'Month" class="lm-input" type="month" value="' + monthInputValue(d[prefix + '_year'], d[prefix + '_month']) + '">';
    } else {
      h += '<input id="lm' + cap + 'Date" class="lm-input" type="date" value="' + dateInputValue(d[prefix + '_year'], d[prefix + '_month'], d[prefix + '_day']) + '">';
    }
    return h + '</div>';
  }
  function renderTopFuzzyFields(d) {
    var kind = cleanFuzzyKind(d.fuzzy_kind);
    var h = '<div class="lm-field"><label for="lmFuzzyKind">模糊方式</label><select id="lmFuzzyKind" class="lm-input">' +
      Object.keys(FUZZY_KIND_LABELS).map(function (k) { return optionHtml(k, FUZZY_KIND_LABELS[k], k === kind); }).join('') + '</select></div>';
    if (kind === 'year' || kind === 'season' || kind === 'month_part' || kind === 'approx') {
      h += '<div class="lm-field"><label for="lmFuzzyYear">年份' + (kind === 'approx' ? ' <span class="lm-optional">（可不填）</span>' : '') + '</label>' +
        '<input id="lmFuzzyYear" class="lm-input" type="number" min="1000" max="9999" placeholder="如 2024" value="' + yearInputValue(d.fuzzy_year) + '"></div>';
    }
    if (kind === 'season') {
      h += '<div class="lm-field"><label for="lmFuzzySeason">季节</label><select id="lmFuzzySeason" class="lm-input">' +
        Object.keys(SEASON_LABELS).map(function (k) { return optionHtml(k, SEASON_LABELS[k], k === d.fuzzy_season); }).join('') + '</select></div>';
    }
    if (kind === 'month_part') {
      var mOpts = '';
      for (var i = 1; i <= 12; i++) mOpts += optionHtml(String(i), i + '月', parseInt(d.fuzzy_month, 10) === i);
      var pOpts = Object.keys(PART_LABELS).map(function (k) { return optionHtml(k, PART_LABELS[k], k === d.fuzzy_part); }).join('');
      h += '<div class="lm-field-row"><div class="lm-field"><label for="lmFuzzyMonth">月份</label><select id="lmFuzzyMonth" class="lm-input">' + mOpts + '</select></div>' +
        '<div class="lm-field"><label for="lmFuzzyPart">旬</label><select id="lmFuzzyPart" class="lm-input">' + pOpts + '</select></div></div>';
    }
    if (kind === 'approx' || kind === 'custom') {
      h += '<div class="lm-field"><label for="lmFuzzyText">' + (kind === 'approx' ? '大约描述' : '自定义描述') + '</label>' +
        '<input id="lmFuzzyText" class="lm-input" type="text" maxlength="120" placeholder="' + (kind === 'approx' ? '如：大学期间 / 老家拆迁前后 / 某个暑假' : '如：小时候的某个夏天') + '" value="' + esc(d.fuzzy_text || '') + '"></div>';
    }
    return h;
  }
  function renderSubEventsSection(d, emptyHint) {
    return '<div class="lm-field"><div class="lm-sec-head"><h3>内部事件</h3><span class="lm-count">' + (d.sub_events || []).length + ' 个</span></div>' +
      '<div id="lmSubEvents" class="lm-subevents">' +
      ((d.sub_events && d.sub_events.length) ? d.sub_events.map(function (s, i) { return renderSubEventEditor(s, i, String(i), 0); }).join('') : '<div class="lm-hint">' + esc(emptyHint) + '</div>') +
      '</div><button type="button" class="lm-btn tiny ghost lm-add-sub" data-action="sub-add">＋ 添加内部事件</button></div>';
  }
  function renderEdit() {
    var d = ui.draft; if (!d) { ui.screen = 'home'; return renderHome(); }
    var isNew = !d.id;
    var type = d.entry_type;
    var hint = '';
    if (type === 'event') hint = '可以是过去发生的事、正在进行的事，也可以是将来的计划或心愿。时间点可只填年/年月/年月日；时间段、开始至今和模糊时间不会自动补全成具体日期。';
    if (type === 'countdown') hint = '选择阳历或农历并填写日期；农历会自动换算成下一次对应的阳历日期；支持每年重复（如生日、纪念日）。到期后可一键转为人生事件。';
    if (type === 'elapsed') hint = '填起点日期（例如入职、出发、开始某件事的那天）；显示从那天至今的 X年X月X日。正计时需要完整日期。';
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
    if (type === 'countdown') {
      h += '<div class="lm-field"><label>时间类型</label><div class="lm-hint lm-time-locked">时间点 · 精确到日（倒计时需要完整目标日期；支持阳历/农历与每年重复）</div></div>';
    }
    if (type === 'elapsed') {
      h += '<div class="lm-field"><label>时间类型</label><div class="lm-hint lm-time-locked">时间点 · 精确到日（正计时需要完整起点日期，不支持模糊或时间段）</div></div>';
    }
    if (type === 'event') {
      h += '<div class="lm-field"><label>时间类型</label><div class="lm-type-seg lm-time-seg">' +
        ['point', 'range', 'ongoing', 'fuzzy'].map(function (tt) {
          return '<button type="button" class="lm-type-btn' + (d.time_type === tt ? ' active' : '') + '" data-action="set-time-type" data-time-type="' + tt + '">' + TIME_TYPE_LABELS[tt] + '</button>';
        }).join('') + '</div>';
      if (d.time_type === 'point') {
        h += '<div class="lm-hint">时间点：精度可选年 / 年月 / 年月日；未填写的月、日不会自动补全。</div>';
      } else if (d.time_type === 'range') {
        h += '<div class="lm-hint">时间段：开始与结束各自保存精度；可添加多个内部事件，内部事件也可以继续是时间段；多个时间段允许重叠。</div>';
      } else if (d.time_type === 'ongoing') {
        h += '<div class="lm-hint">开始至今：只填开始时间，结束时间为「至今」；时间线显示为「XXXX年X月—至今」，并标记进行中。</div>';
      } else {
        h += '<div class="lm-hint">模糊时间：按你选择的描述记录，不会自动换算为具体日期。</div>';
      }
      h += '</div>';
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
    } else if (type === 'elapsed' || type === 'countdown') {
      h += '<div class="lm-field"><label for="lmDate">' + (type === 'countdown' ? '目标日期' : '起点日期') + '</label>' +
        '<input id="lmDate" class="lm-input" type="date" value="' + esc(d.entry_type === 'countdown' ? d.target_date : (d.entry_type === 'elapsed' ? d.occurred_at : '')) + '"></div>';
    } else if (d.time_type === 'point') {
      var pr = d.time_precision || 'day';
      h += '<div class="lm-field"><label>发生时间（精度）</label><div class="lm-type-seg lm-cal-seg">' +
        ['year', 'month', 'day'].map(function (p) {
          return '<button type="button" class="lm-type-btn' + (pr === p ? ' active' : '') + '" data-action="set-point-precision" data-precision="' + p + '">' + PRECISION_LABELS[p] + '</button>';
        }).join('') + '</div>';
      if (pr === 'year') {
        h += '<input id="lmTimeYear" class="lm-input" type="number" min="1000" max="9999" placeholder="例如 2024" value="' + yearInputValue(d.time_year) + '">';
      } else if (pr === 'month') {
        h += '<input id="lmTimeMonth" class="lm-input" type="month" value="' + monthInputValue(d.time_year, d.time_month) + '">';
      } else {
        h += '<input id="lmDate" class="lm-input" type="date" value="' + dateInputValue(d.time_year, d.time_month, d.time_day) + '">';
      }
      h += '<div class="lm-hint">当前保存的时间精度：' + PRECISION_LABELS[pr] + (pr === 'day' ? (parseStrictYMD(d.occurred_at) ? ' · ' + esc(fmtCN(d.occurred_at)) : '') : '') + '</div></div>';
    } else if (d.time_type === 'range') {
      h += renderRangeEndpointTop(d, 'start', '开始时间');
      h += renderRangeEndpointTop(d, 'end', '结束时间');
      h += renderSubEventsSection(d, '还没有内部事件。时间段内可以添加多个事件，彼此的时间段允许重叠；每个内部事件独立保存时间精度。');
    } else if (d.time_type === 'ongoing') {
      h += renderRangeEndpointTop(d, 'start', '开始时间（至今仍在继续）');
      h += renderSubEventsSection(d, '还没有内部事件。开始至今的人生事件也可以添加多个内部事件，彼此的时间段允许重叠。');
    } else {
      h += renderTopFuzzyFields(d);
      h += '<div class="lm-hint">模糊时间只保存你选择的年份/季节/旬或描述，不会自动换算为具体日期，也不会编造月日。</div>';
    }
    var repeatAllowed = type === 'countdown' || (type === 'event' && d.time_type === 'point' && d.time_precision === 'day');
    if (repeatAllowed) {
      h += '<label class="lm-check"><input id="lmRepeat" type="checkbox"' + (d.repeat_yearly ? ' checked' : '') + '><span>' + (isLunar ? '每年重复（农历生日 / 纪念日，每年按农历换算下次阳历日期）' : '每年重复（生日 / 相识日 / 纪念日）') + '</span></label>';
    } else if (type === 'event') {
      h += '<div class="lm-hint">每年重复仅支持精确到日的时间点；当前时间类型不会自动重复。</div>';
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

  function subFieldMap(node) {
    var map = {};
    var els = node.querySelectorAll('[data-f]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var owner = el.closest ? el.closest('.lm-subevent') : null;
      if (owner === node) map[el.dataset.f] = el;
    }
    return map;
  }
  function parseMonthField(val) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(val || '').trim());
    if (!m) return null;
    var y = parseInt(m[1], 10), mo = parseInt(m[2], 10);
    return (validYear(y) && validMonth(mo)) ? { y: y, m: mo } : null;
  }
  function readSubValueInto(s, map, prefix) {
    var valEl = map[prefix + '_value'];
    if (!valEl) return;
    var type = valEl.getAttribute('type') || 'text';
    var y = null, m = null, d = null;
    if (type === 'number') {
      y = parseInt(valEl.value, 10); if (!validYear(y)) y = null;
    } else if (type === 'month') {
      var mm = parseMonthField(valEl.value); if (mm) { y = mm.y; m = mm.m; }
    } else {
      var p = parseStrictYMD(valEl.value); if (p) { y = p.y; m = p.m; d = p.d; }
    }
    var pr = s[prefix + '_precision'] || 'day';
    s[prefix + '_year'] = y;
    s[prefix + '_month'] = (pr === 'year') ? null : m;
    s[prefix + '_day'] = (pr === 'day') ? d : null;
  }
  function readSubFuzzyFrom(s, map) {
    if (map.fuzzy_kind) s.fuzzy_kind = cleanFuzzyKind(map.fuzzy_kind.value);
    var kind = s.fuzzy_kind;
    if (map.fuzzy_year) {
      var y = parseInt(map.fuzzy_year.value, 10);
      s.fuzzy_year = validYear(y) ? y : null;
    }
    if (map.fuzzy_season) s.fuzzy_season = map.fuzzy_season.value;
    if (map.fuzzy_month) s.fuzzy_month = parseInt(map.fuzzy_month.value, 10) || 1;
    if (map.fuzzy_part) s.fuzzy_part = map.fuzzy_part.value;
    if (map.fuzzy_text) s.fuzzy_text = map.fuzzy_text.value;
    if (kind === 'custom') s.fuzzy_year = null;
  }
  function readSubNode(s, node) {
    var map = subFieldMap(node);
    if (map.title) s.title = map.title.value;
    if (map.content) s.content = map.content.value;
    if (map.time_type) s.time_type = ['point', 'range', 'ongoing', 'fuzzy'].indexOf(map.time_type.value) >= 0 ? map.time_type.value : 'point';
    if (map.time_precision) s.time_precision = ['year', 'month', 'day'].indexOf(map.time_precision.value) >= 0 ? map.time_precision.value : 'day';
    if (map.point_value) {
      var valEl = map.point_value;
      var type = valEl.getAttribute('type') || 'text';
      var y = null, m = null, d = null;
      if (type === 'number') { y = parseInt(valEl.value, 10); if (!validYear(y)) y = null; }
      else if (type === 'month') { var mm = parseMonthField(valEl.value); if (mm) { y = mm.y; m = mm.m; } }
      else { var p = parseStrictYMD(valEl.value); if (p) { y = p.y; m = p.m; d = p.d; } }
      var pr = s.time_precision || 'day';
      s.time_year = y;
      s.time_month = (pr === 'year') ? null : m;
      s.time_day = (pr === 'day') ? d : null;
      s.occurred_at = (pr === 'day' && d) ? fmtYMD3(y, m, d) : null;
    }
    if (s.time_type === 'range' || s.time_type === 'ongoing' || map.start_value || map.end_value) {
      if (map.start_precision) s.start_precision = map.start_precision.value;
      if (map.end_precision) s.end_precision = map.end_precision.value;
      readSubValueInto(s, map, 'start');
      if (map.end_value) readSubValueInto(s, map, 'end');
    }
    if (s.time_type === 'fuzzy' || map.fuzzy_kind || map.fuzzy_text) {
      readSubFuzzyFrom(s, map);
    }
    if (!Array.isArray(s.children)) s.children = [];
  }
  function collectSubList(container, list) {
    if (!container || !Array.isArray(list)) return;
    var nodes = [];
    for (var i = 0; i < container.children.length; i++) {
      if (container.children[i].classList && container.children[i].classList.contains('lm-subevent')) nodes.push(container.children[i]);
    }
    for (var j = 0; j < nodes.length && j < list.length; j++) {
      readSubNode(list[j], nodes[j]);
      var childContainer = null;
      for (var k = 0; k < nodes[j].children.length; k++) {
        if (nodes[j].children[k].classList && nodes[j].children[k].classList.contains('lm-sub-children')) { childContainer = nodes[j].children[k]; break; }
      }
      collectSubList(childContainer, list[j].children || []);
    }
  }
  function readTopRangeEndpoint(d, prefix) {
    var pr = d[prefix + '_precision'] || 'day';
    var cap = prefix === 'start' ? 'Start' : 'End';
    var y = null, m = null, dd = null;
    if (pr === 'year') {
      var yi = root.querySelector('#lm' + cap + 'Year');
      if (yi) { y = parseInt(yi.value, 10); if (!validYear(y)) y = null; }
      d[prefix + '_year'] = y; d[prefix + '_month'] = null; d[prefix + '_day'] = null;
    } else if (pr === 'month') {
      var mi = root.querySelector('#lm' + cap + 'Month');
      if (mi) { var mm = parseMonthField(mi.value); if (mm) { y = mm.y; m = mm.m; } }
      d[prefix + '_year'] = y; d[prefix + '_month'] = m; d[prefix + '_day'] = null;
    } else {
      var di = root.querySelector('#lm' + cap + 'Date');
      if (di) { var p = parseStrictYMD(di.value); if (p) { y = p.y; m = p.m; dd = p.d; } }
      d[prefix + '_year'] = y; d[prefix + '_month'] = m; d[prefix + '_day'] = dd;
    }
  }
  function collectForm() {
    if (!ui.draft || !root) return;
    var d = ui.draft;
    var t = root.querySelector('#lmTitle'); if (t) d.title = t.value;
    var c = root.querySelector('#lmContent'); if (c) d.content = c.value;
    var em = root.querySelector('#lmEmotion'); if (em) d.emotion = em.value;
    var tg = root.querySelector('#lmTags'); if (tg) {
      d.tags = String(tg.value || '').split(/[,，、;；\s]+/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8);
    }
    if (d.entry_type === 'countdown') {
      var dtC = root.querySelector('#lmDate'); if (dtC) d.target_date = dtC.value;
      var lmEl = root.querySelector('#lmLunarMonth'); if (lmEl) d.lunar_month = parseInt(lmEl.value, 10);
      var ldEl = root.querySelector('#lmLunarDay'); if (ldEl) d.lunar_day = parseInt(ldEl.value, 10);
      var llEl = root.querySelector('#lmLunarLeap'); if (llEl) d.lunar_is_leap = !!llEl.checked;
      d.time_type = 'point'; d.time_precision = 'day';
      var pT = parseStrictYMD(d.target_date);
      if (pT) { d.time_year = pT.y; d.time_month = pT.m; d.time_day = pT.d; }
    } else if (d.entry_type === 'elapsed') {
      var dtE = root.querySelector('#lmDate'); if (dtE) d.occurred_at = dtE.value;
      d.calendar_type = 'solar';
      d.time_type = 'point'; d.time_precision = 'day';
      var pE = parseStrictYMD(d.occurred_at);
      if (pE) { d.time_year = pE.y; d.time_month = pE.m; d.time_day = pE.d; }
    } else {
      if (d.time_type === 'point') {
        if (d.time_precision === 'year') {
          var yi = root.querySelector('#lmTimeYear');
          if (yi) { var y = parseInt(yi.value, 10); d.time_year = validYear(y) ? y : null; }
          d.time_month = null; d.time_day = null; d.occurred_at = null;
        } else if (d.time_precision === 'month') {
          var mi = root.querySelector('#lmTimeMonth');
          var mm = mi ? parseMonthField(mi.value) : null;
          d.time_year = mm ? mm.y : null; d.time_month = mm ? mm.m : null; d.time_day = null; d.occurred_at = null;
        } else {
          var di = root.querySelector('#lmDate');
          var p = di ? parseStrictYMD(di.value) : null;
          if (p) { d.time_year = p.y; d.time_month = p.m; d.time_day = p.d; d.occurred_at = fmtYMD3(p.y, p.m, p.d); }
          else { d.time_year = null; d.time_month = null; d.time_day = null; d.occurred_at = null; }
        }
      } else if (d.time_type === 'range' || d.time_type === 'ongoing') {
        readTopRangeEndpoint(d, 'start');
        if (d.time_type === 'range') readTopRangeEndpoint(d, 'end');
        var subContainer = root.querySelector('#lmSubEvents');
        collectSubList(subContainer, d.sub_events || []);
      } else {
        var fk = root.querySelector('#lmFuzzyKind'); if (fk) d.fuzzy_kind = cleanFuzzyKind(fk.value);
        var fyEl = root.querySelector('#lmFuzzyYear');
        if (fyEl) { var fy = parseInt(fyEl.value, 10); d.fuzzy_year = validYear(fy) ? fy : null; } else { d.fuzzy_year = null; }
        var fs = root.querySelector('#lmFuzzySeason'); if (fs) d.fuzzy_season = fs.value;
        var fm = root.querySelector('#lmFuzzyMonth'); if (fm) d.fuzzy_month = parseInt(fm.value, 10) || 1;
        var fp = root.querySelector('#lmFuzzyPart'); if (fp) d.fuzzy_part = fp.value;
        var ft = root.querySelector('#lmFuzzyText'); if (ft) d.fuzzy_text = ft.value;
        if (d.fuzzy_kind === 'custom') d.fuzzy_year = null;
      }
    }
    var rp = root.querySelector('#lmRepeat'); if (rp) d.repeat_yearly = !!rp.checked;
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
    var oldType = d.entry_type;
    d.entry_type = t;
    if (t === 'countdown') {
      if (!d.target_date) d.target_date = oldDate || todayStr();
      if (d.calendar_type !== 'lunar') d.calendar_type = 'solar';
      if (!d.lunar_month) d.lunar_month = 1;
      if (!d.lunar_day) d.lunar_day = 1;
      d.time_type = 'point'; d.time_precision = 'day';
      var pc = parseStrictYMD(d.target_date);
      if (pc) { d.time_year = pc.y; d.time_month = pc.m; d.time_day = pc.d; }
    } else if (t === 'elapsed') {
      if (!d.occurred_at) d.occurred_at = oldDate || todayStr();
      d.calendar_type = 'solar'; d.repeat_yearly = false;
      d.time_type = 'point'; d.time_precision = 'day';
      var pe = parseStrictYMD(d.occurred_at);
      if (pe) { d.time_year = pe.y; d.time_month = pe.m; d.time_day = pe.d; }
    } else {
      if (oldType !== 'event') {
        if (!d.occurred_at) d.occurred_at = oldDate || todayStr();
        if (oldType === 'countdown' && parseStrictYMD(oldDate)) d.occurred_at = oldDate;
        d.calendar_type = 'solar';
        d.time_type = 'point'; d.time_precision = 'day';
        var pv = parseStrictYMD(d.occurred_at);
        if (pv) { d.time_year = pv.y; d.time_month = pv.m; d.time_day = pv.d; }
      }
      if (!Array.isArray(d.sub_events)) d.sub_events = [];
    }
    ensureDraftTimeEnums(d);
    render();
  }
  function setTimeType(tt) {
    if (!ui.draft || ['point', 'range', 'ongoing', 'fuzzy'].indexOf(tt) < 0) return;
    collectForm();
    ui.draft.time_type = tt;
    if (tt === 'point') { ui.draft.time_precision = ui.draft.time_precision || 'day'; }
    ensureDraftTimeEnums(ui.draft);
    render();
  }
  function setPointPrecision(p) {
    if (!ui.draft || ['year', 'month', 'day'].indexOf(p) < 0) return;
    collectForm();
    var d = ui.draft;
    d.time_precision = p;
    if (p === 'year') { d.time_month = null; d.time_day = null; d.occurred_at = null; }
    else if (p === 'month') { d.time_day = null; d.occurred_at = null; }
    else { /* 保留已填写的年月日；缺少日时留空，不自动编造 */ }
    render();
  }
  function setRangePrecision(target, p) {
    if (!ui.draft || (target !== 'start' && target !== 'end') || ['year', 'month', 'day'].indexOf(p) < 0) return;
    collectForm();
    var d = ui.draft;
    d[target + '_precision'] = p;
    if (p === 'year') { d[target + '_month'] = null; d[target + '_day'] = null; }
    else if (p === 'month') { d[target + '_day'] = null; }
    render();
  }
  function addSubEvent() {
    collectForm();
    if (!ui.draft) return;
    if (!Array.isArray(ui.draft.sub_events)) ui.draft.sub_events = [];
    if (ui.draft.sub_events.length >= MAX_SUB_EVENTS) { toast('内部事件最多 ' + MAX_SUB_EVENTS + ' 个', 'error'); return; }
    ui.draft.sub_events.push(blankSub());
    render();
  }
  function findSubByPath(list, path) {
    var parts = String(path || '').split('.').map(function (x) { return parseInt(x, 10); });
    var curList = list, node = null;
    for (var i = 0; i < parts.length; i++) {
      if (!curList || !curList[parts[i]]) return null;
      node = curList[parts[i]];
      if (i < parts.length - 1) { curList = node.children; }
      else return { parentList: curList, index: parts[i], node: node };
    }
    return null;
  }
  function addChildSub(path) {
    collectForm();
    if (!ui.draft) return;
    var found = findSubByPath(ui.draft.sub_events, path);
    if (!found) return;
    if (!Array.isArray(found.node.children)) found.node.children = [];
    if (found.node.children.length >= 20) { toast('每个时间段最多添加 20 个内部子事件', 'error'); return; }
    found.node.children.push(blankSub());
    render();
  }
  function removeSub(path) {
    collectForm();
    if (!ui.draft) return;
    var found = findSubByPath(ui.draft.sub_events, path);
    if (!found) return;
    found.parentList.splice(found.index, 1);
    render();
  }
  function endpointPayload(obj, prefix, label) {
    var pr = obj[prefix + '_precision'] || 'day';
    var y = parseInt(obj[prefix + '_year'], 10), m = parseInt(obj[prefix + '_month'], 10), d = parseInt(obj[prefix + '_day'], 10);
    if (pr === 'year') {
      if (!validYear(y)) throw new Error('请选择有效的时间段' + label + '年份');
      return { precision: 'year', year: y, month: null, day: null };
    }
    if (pr === 'month') {
      if (!validYear(y) || !validMonth(m)) throw new Error('请选择有效的时间段' + label + '年月');
      return { precision: 'month', year: y, month: m, day: null };
    }
    if (!validYear(y) || !validMonth(m) || !validDay(y, m, d)) throw new Error('请选择有效的时间段' + label + '日期');
    return { precision: 'day', year: y, month: m, day: d };
  }
  function endpointLowerUtc(ep) {
    if (ep.precision === 'year') return Date.UTC(ep.year, 0, 1);
    if (ep.precision === 'month') return Date.UTC(ep.year, ep.month - 1, 1);
    return Date.UTC(ep.year, ep.month - 1, ep.day);
  }
  function endpointUpperUtc(ep) {
    if (ep.precision === 'year') return Date.UTC(ep.year, 11, 31);
    if (ep.precision === 'month') return Date.UTC(ep.year, ep.month, 0);
    return Date.UTC(ep.year, ep.month - 1, ep.day);
  }
  function buildEventTimePayload(d) {
    var out = {
      time_type: d.time_type || 'point', time_precision: null,
      time_year: null, time_month: null, time_day: null,
      start_precision: null, start_year: null, start_month: null, start_day: null,
      end_precision: null, end_year: null, end_month: null, end_day: null,
      fuzzy_kind: null, fuzzy_year: null, fuzzy_season: null, fuzzy_month: null, fuzzy_part: null, fuzzy_text: null,
      occurred_at: null
    };
    if (out.time_type === 'point') {
      var pr = d.time_precision || 'day';
      var p = parseStrictYMD(d.occurred_at);
      if (pr === 'day') {
        if (!p) throw new Error('请选择有效的发生日期');
        out.time_precision = 'day'; out.time_year = p.y; out.time_month = p.m; out.time_day = p.d;
        out.occurred_at = fmtYMD3(p.y, p.m, p.d);
      } else if (pr === 'month') {
        var y = parseInt(d.time_year, 10), m = parseInt(d.time_month, 10);
        if (!validYear(y) || !validMonth(m)) throw new Error('请选择有效的发生年月');
        out.time_precision = 'month'; out.time_year = y; out.time_month = m;
      } else {
        var y2 = parseInt(d.time_year, 10);
        if (!validYear(y2)) throw new Error('请选择有效的发生年份');
        out.time_precision = 'year'; out.time_year = y2;
      }
      return out;
    }
    if (out.time_type === 'range') {
      var st = endpointPayload(d, 'start', '开始');
      var en = endpointPayload(d, 'end', '结束');
      if (endpointUpperUtc(en) < endpointLowerUtc(st)) throw new Error('时间段结束不能早于开始');
      out.start_precision = st.precision; out.start_year = st.year; out.start_month = st.month; out.start_day = st.day;
      out.end_precision = en.precision; out.end_year = en.year; out.end_month = en.month; out.end_day = en.day;
      if (st.precision === 'day') out.occurred_at = fmtYMD3(st.year, st.month, st.day);
      return out;
    }
    if (out.time_type === 'ongoing') {
      var stO = endpointPayload(d, 'start', '开始');
      out.start_precision = stO.precision; out.start_year = stO.year; out.start_month = stO.month; out.start_day = stO.day;
      if (stO.precision === 'day') out.occurred_at = fmtYMD3(stO.year, stO.month, stO.day);
      return out;
    }
    // fuzzy
    var kind = cleanFuzzyKind(d.fuzzy_kind);
    var fy = parseInt(d.fuzzy_year, 10);
    if (fy != null && isNaN(fy)) fy = null;
    if (fy !== null && fy !== undefined && !validYear(fy)) throw new Error('请选择有效的年份');
    if (fy === null || fy === undefined) fy = null;
    out.time_precision = 'fuzzy'; out.fuzzy_kind = kind; out.fuzzy_year = fy;
    if (kind === 'year') {
      if (fy === null) throw new Error('请填写模糊时间的年份');
    } else if (kind === 'season') {
      if (fy === null) throw new Error('请填写模糊时间的年份');
      if (['spring', 'summer', 'autumn', 'winter'].indexOf(d.fuzzy_season) < 0) throw new Error('请选择模糊时间的季节');
      out.fuzzy_season = d.fuzzy_season;
    } else if (kind === 'month_part') {
      if (fy === null) throw new Error('请填写模糊时间的年份');
      var fm = parseInt(d.fuzzy_month, 10);
      if (!validMonth(fm)) throw new Error('请选择模糊时间的月份');
      if (['early', 'mid', 'late'].indexOf(d.fuzzy_part) < 0) throw new Error('请选择模糊时间的上中下旬');
      out.fuzzy_month = fm; out.fuzzy_part = d.fuzzy_part;
    } else {
      var txt = String(d.fuzzy_text || '').trim().slice(0, 120);
      if (!txt) throw new Error('请填写模糊时间描述');
      out.fuzzy_text = txt;
    }
    return out;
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
    var timePayload = null;
    if (d.entry_type === 'countdown') {
      if (isLunarCountdown) {
        if (!window.LunarCal) { toast('农历换算模块未加载', 'error'); return; }
        lunarMonth = parseInt(d.lunar_month, 10); lunarDay = parseInt(d.lunar_day, 10);
        if (!(lunarMonth >= 1 && lunarMonth <= 12)) { toast('请选择农历月份', 'error'); return; }
        if (!(lunarDay >= 1 && lunarDay <= 30)) { toast('请选择农历日期', 'error'); return; }
        var nxL = LunarCal.nextLunarOccurrence({ month: lunarMonth, day: lunarDay, isLeap: !!d.lunar_is_leap, fromYmd: todayStr() });
        if (!nxL) { toast('无法换算该农历日期（可能超出 1900–2100 支持范围或该闰月不存在）', 'error'); return; }
        targetDate = nxL.solar; lunarLeap = d.lunar_is_leap ? 1 : 0;
      }
      var tcp = parseStrictYMD(targetDate);
      if (!tcp) { toast('请选择有效的目标日期', 'error'); return; }
      timePayload = { time_type: 'point', time_precision: 'day', time_year: tcp.y, time_month: tcp.m, time_day: tcp.d, occurred_at: null };
    } else if (d.entry_type === 'elapsed') {
      var ep = parseStrictYMD(d.occurred_at);
      if (!ep) { toast('请选择有效的起点日期', 'error'); return; }
      timePayload = { time_type: 'point', time_precision: 'day', time_year: ep.y, time_month: ep.m, time_day: ep.d, occurred_at: fmtYMD3(ep.y, ep.m, ep.d) };
    } else {
      try { timePayload = buildEventTimePayload(d); }
      catch (err) { toast((err && err.message) || '时间无效', 'error'); return; }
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
    var occurredAt = d.entry_type === 'countdown' ? null : (d.entry_type === 'elapsed' ? timePayload.occurred_at : timePayload.occurred_at);
    var payload = {
      id: d.id || undefined,
      owner_persona_id: ownerId,
      entry_type: d.entry_type,
      title: title.slice(0, 60),
      content: String(d.content || '').slice(0, 4000),
      occurred_at: occurredAt,
      target_date: d.entry_type === 'countdown' ? targetDate : null,
      calendar_type: isLunarCountdown ? 'lunar' : 'solar',
      lunar_month: isLunarCountdown ? lunarMonth : null,
      lunar_day: isLunarCountdown ? lunarDay : null,
      lunar_is_leap: isLunarCountdown ? lunarLeap : 0,
      repeat_yearly: d.entry_type === 'elapsed' ? false : (d.entry_type === 'event' && !(timePayload.time_type === 'point' && timePayload.time_precision === 'day') ? false : !!d.repeat_yearly),
      media_urls: (d.media_urls || []).slice(0, 2),
      emotion: String(d.emotion || '').trim().slice(0, 16),
      tags: (d.tags || []).slice(0, 8),
      visibility: 'private',
      converted_from: d.converted_from || null,
      is_shared: d.is_shared ? 1 : 0,
      detached_note: d.detached_note || null,
      time_type: timePayload.time_type,
      time_precision: timePayload.time_precision,
      time_year: timePayload.time_year,
      time_month: timePayload.time_month,
      time_day: timePayload.time_day,
      start_precision: timePayload.start_precision || null,
      start_year: timePayload.start_year != null ? timePayload.start_year : null,
      start_month: timePayload.start_month != null ? timePayload.start_month : null,
      start_day: timePayload.start_day != null ? timePayload.start_day : null,
      end_precision: timePayload.end_precision || null,
      end_year: timePayload.end_year != null ? timePayload.end_year : null,
      end_month: timePayload.end_month != null ? timePayload.end_month : null,
      end_day: timePayload.end_day != null ? timePayload.end_day : null,
      fuzzy_kind: timePayload.fuzzy_kind || null,
      fuzzy_year: timePayload.fuzzy_year != null ? timePayload.fuzzy_year : null,
      fuzzy_season: timePayload.fuzzy_season || null,
      fuzzy_month: timePayload.fuzzy_month != null ? timePayload.fuzzy_month : null,
      fuzzy_part: timePayload.fuzzy_part || null,
      fuzzy_text: timePayload.fuzzy_text || null,
      sub_events: d.entry_type === 'event' && (timePayload.time_type === 'range' || timePayload.time_type === 'ongoing') ? (d.sub_events || []).map(cloneSub) : [],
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
      removeEntryWidget(e);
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
      if (cur) removeEntryWidget(cur);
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

  /* ---------------- 人生年历 ---------------- */
  function lifeYearEntries(age) {
    if (!window.LifeCal || !state.birthDate) return [];
    var range = LifeCal.lifeYearRange(state.birthDate, age);
    if (!range) return [];
    var out = [];
    // 年历只展示「人生事件」；倒计时 / 正计时不进入年历
    state.entries.forEach(function (e) {
      if (e.entry_type !== 'event') return;
      var span = LifeCal.entrySpan(e);
      if (span && LifeCal.overlaps(span, range)) out.push(e);
    });
    out.sort(function (a, b) {
      var ka = entrySortKey(a), kb = entrySortKey(b);
      if (ka < kb) return -1;
      if (ka > kb) return 1;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
    return out;
  }
  function formatRangeEndpoint(e, prefix, fallbackYmd) {
    var pr = e[prefix + '_precision'] || 'day';
    var y = parseInt(e[prefix + '_year'], 10), m = parseInt(e[prefix + '_month'], 10), d = parseInt(e[prefix + '_day'], 10);
    if (prefix === 'end' && (e.time_type === 'ongoing')) return '至今';
    if (validYear(y)) {
      if (pr === 'year') return y + '年';
      if (pr === 'month' && validMonth(m)) return y + '年' + m + '月';
      if (pr === 'day' && validMonth(m) && validDay(y, m, d)) return fmtCN3(y, m, d);
    }
    return fmtCN(fallbackYmd) || fallbackYmd || '时间未知';
  }
  // 当前生日年与事件时间区间的交集展示：卡片内明确“全程”或“交集”，避免只显示与当前年份错位的完整时间段
  function entryYearOverlapInfo(e, range) {
    if (!e || !range || !window.LifeCal) return null;
    var span = LifeCal.entrySpan(e);
    if (!span || !LifeCal.overlaps(span, range)) return null;
    var fullLabel = entryTimeLabel(e);
    if (e.time_type === 'point') {
      return { primary: fullLabel, secondary: '', full: true };
    }
    if (e.time_type === 'fuzzy') {
      var fullFuzzy = span.start >= range.start && span.end <= range.end;
      return { primary: fullLabel, secondary: fullFuzzy ? '' : '模糊时间 · 按时间区间与本年有交集', full: fullFuzzy };
    }
    var ys = range.start, ye = range.end;
    var s = span.start > ys ? span.start : ys;
    var en = span.end < ye ? span.end : ye;
    var full = (s === span.start && en === span.end);
    if (full) {
      return { primary: '全程：' + fullLabel, secondary: '', full: true };
    }
    var today = todayStr();
    var startLabel = (s === span.start) ? formatRangeEndpoint(e, 'start', s) : fmtCN(s);
    var endLabel;
    if (e.time_type === 'ongoing') {
      if (en === span.end && span.end >= today) endLabel = '至今';
      else if (s === span.start && en >= today) endLabel = '至今';
      else endLabel = fmtCN(en);
    } else {
      endLabel = (en === span.end) ? formatRangeEndpoint(e, 'end', en) : fmtCN(en);
    }
    var secondary = '全程：' + fullLabel + (e.time_type === 'ongoing' ? ' · 进行中' : '');
    return { primary: '交集：' + startLabel + ' — ' + endLabel, secondary: secondary, full: false };
  }
  function renderLifeCalendarView() {
    if (ui.scope !== 'self') return '';
    if (!state.birthDate || !parseStrictYMD(state.birthDate)) {
      return '<div class="lm-life-card lm-life-setup">' +
        '<div class="lm-life-setup-title">人生年历</div>' +
        '<div class="lm-hint">设置出生日期后，可按预期寿命查看整个人生的年份网格、已度过百分比、年度/月度进度，并可点击某一年查看对应的人生记录。</div>' +
        '<button type="button" class="lm-btn tiny primary" data-action="open-birth">设置出生日期</button></div>';
    }
    var lifespan = LifeCal.normalizeLifespan(state.lifeExpectancy);
    var cal = LifeCal.compute({ birthDate: state.birthDate, today: todayStr(), lifespan: lifespan });
    if (!cal) return '<div class="lm-empty small">出生日期无效，请重新设置。</div>';
    var selectedAge = ui.lifeYear;
    if (selectedAge === null || selectedAge === undefined || selectedAge < 0 || selectedAge >= cal.lifespan) {
      selectedAge = cal.currentYearIndex >= 0 ? cal.currentYearIndex : null;
    }
    var counts = {};
    cal.years.forEach(function (y) { counts[y.age] = lifeYearEntries(y.age).length; });
    var selectedRange = selectedAge !== null ? LifeCal.lifeYearRange(state.birthDate, selectedAge) : null;
    var selectedEntries = selectedAge !== null ? lifeYearEntries(selectedAge) : [];
    var elapsedPeriod = periodText(cal.birthDate, cal.today) || cal.elapsedText;
    var remainingPeriod = '';
    if (cal.rawElapsedDays < 0) remainingPeriod = '尚未出生';
    else if (cal.remainingDays <= 0) remainingPeriod = '已达到设定目标';
    else remainingPeriod = periodText(cal.today, cal.endDate) || cal.remainingText;
    var h = '';
    h += '<div class="lm-life-card">';
    h += '<div class="lm-life-head"><div><div class="lm-life-title">人生年历</div>' +
      '<div class="lm-life-sub">出生 ' + esc(fmtCN(cal.birthDate)) + ' · 预期寿命目标 ' + cal.lifespan + ' 岁</div></div>' +
      '<button type="button" class="lm-btn tiny ghost" data-action="open-expect">修改寿命目标</button></div>';
    h += '<div class="lm-life-stats">' +
      '<div class="lm-life-stat"><span class="lm-life-stat-k">已度过</span><b class="lm-life-stat-v">' + esc(cal.livedText) + '</b>' +
      '<span class="lm-life-stat-s">' + cal.elapsedDays + ' 天 / 共 ' + cal.totalDays + ' 天</span></div>' +
      '<div class="lm-life-stat"><span class="lm-life-stat-k">理论剩余</span><b class="lm-life-stat-v">' + esc(cal.remainingTextPct) + '</b>' +
      '<span class="lm-life-stat-s">按实际天数估算</span></div>' +
      '<div class="lm-life-stat"><span class="lm-life-stat-k">已度过时间</span><b class="lm-life-stat-v small">' + esc(elapsedPeriod) + '</b>' +
      '<span class="lm-life-stat-s">按生日周年计算</span></div>' +
      '<div class="lm-life-stat"><span class="lm-life-stat-k">估算剩余时间</span><b class="lm-life-stat-v small">' + esc(remainingPeriod) + '</b>' +
      '<span class="lm-life-stat-s">按目标日期估算 · 非预测</span></div>' +
      '</div>';
    h += '<div class="lm-life-progress-list">' +
      '<div class="lm-life-progress"><div class="lm-life-progress-top"><span>年度进度 · ' + cal.year + ' 年</span><b>' + esc(cal.yearPctText) + '</b></div>' +
      '<div class="lm-life-track"><i style="width:' + Math.max(0, Math.min(100, cal.yearPct)).toFixed(2) + '%"></i></div>' +
      '<div class="lm-life-progress-sub">第 ' + cal.yearDay + ' / ' + cal.yearDays + ' 天（按实际天数）</div></div>' +
      '<div class="lm-life-progress"><div class="lm-life-progress-top"><span>月度进度 · ' + cal.month + ' 月</span><b>' + esc(cal.monthPctText) + '</b></div>' +
      '<div class="lm-life-track"><i style="width:' + Math.max(0, Math.min(100, cal.monthPct)).toFixed(2) + '%"></i></div>' +
      '<div class="lm-life-progress-sub">第 ' + cal.monthDay + ' / ' + cal.monthDays + ' 天（按实际天数）</div></div>' +
      '</div>';
    h += '<div class="lm-life-grid-head"><span>一生的年份（每格一年，按生日周年）</span><span class="lm-life-legend"><i class="past"></i>已度过<i class="current"></i>当前<i class="future"></i>未来</span></div>';
    h += '<div class="lm-life-grid" role="grid" aria-label="人生年份网格">';
    cal.years.forEach(function (y) {
      var stateCls = y.state === 'current' ? 'current' : y.state === 'past' ? 'past' : 'future';
      var selCls = selectedAge === y.age ? ' selected' : '';
      var label = '第 ' + y.age + ' 年，' + fmtCN(y.start) + ' 至 ' + fmtCN(y.end) + '，' + (counts[y.age] || 0) + ' 条记录' + (y.state === 'current' ? '，当前正在经历' : '');
      h += '<button type="button" class="lm-life-cell ' + stateCls + selCls + '" data-action="life-year" data-age="' + y.age + '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' +
        '<span class="lm-life-age">' + y.age + '</span><span class="lm-life-year">' + esc(String(y.start).slice(0, 4)) + '</span>' +
        ((counts[y.age] || 0) > 0 ? '<i class="lm-life-dot"></i>' : '') + '</button>';
    });
    h += '</div>';
    h += '<div class="lm-life-disclaimer">预期寿命只是你为可视化设定的目标，不是寿命预测或医学建议；百分比、剩余时间与网格均按出生日期、当前日期和预期寿命对应的实际天数（含闰年）计算。</div>';
    h += '</div>';

    if (selectedAge !== null && selectedRange) {
      var yr = cal.years[selectedAge];
      var selTitle = '第 ' + selectedAge + ' 年' + (yr && yr.state === 'current' ? ' · 当前正在经历' : '');
      h += '<div class="lm-life-year-panel">' +
        '<div class="lm-life-year-head"><div><b>' + esc(selTitle) + '</b><span>' + esc(fmtCN(selectedRange.start) + ' 至 ' + fmtCN(selectedRange.end)) + '</span></div>' +
        '<span class="lm-count">' + selectedEntries.length + ' 条记录</span></div>';
      if (!selectedEntries.length) {
        h += '<div class="lm-empty small">这一年没有找到记录。点击上方任意年份格子可切换查看；修改时间类型后，记录会归入对应年份。</div>';
      } else {
        h += '<div class="lm-life-entry-list">';
        selectedEntries.forEach(function (e) {
          var info = entryYearOverlapInfo(e, selectedRange) || { primary: entryTimeLabel(e), secondary: '', full: true };
          h += '<button type="button" class="lm-life-entry" data-action="open-entry" data-id="' + esc(e.id) + '">' +
            '<div class="lm-life-entry-main"><b>' + esc(e.title) + '</b><span>' + esc(info.primary) + '</span>' +
            (info.secondary ? '<span class="lm-life-entry-sub">' + esc(info.secondary) + '</span>' : '') + '</div>' +
            '<span class="lm-badge">' + esc(e.entry_type === 'event' ? (TIME_TYPE_LABELS[e.time_type] || '事件') : TYPES[e.entry_type].label) + '</span></button>';
        });
        h += '</div>';
      }
      h += '</div>';
    }
    if (cal.currentYearIndex < 0) {
      h += '<div class="lm-hint">当前日期已超过设定的预期寿命目标，年历全部显示为已度过；你仍可以修改寿命目标继续查看。</div>';
    }
    return h;
  }

  /* ---------------- 渲染入口 ---------------- */
  function renderHome() {
    var h = '';
    var isSelf = ui.scope === 'self';
    if (!isSelf && ui.view === 'life') ui.view = 'countdown';
    var title = isSelf ? '人生时间表' : (esc(state.ownerName) + '的时间表');
    var sub = isSelf ? '关于你自己 · 仅本机私有' : ('关于「' + esc(state.ownerName || '该人物') + '」· 仅本机私有');
    h += '<div class="lm-head"><div><h2>' + title + '</h2><p class="lm-sub">' + sub + '</p></div>' +
      '<button type="button" class="lm-btn primary" data-action="new"' + (!isSelf && !state.ownerConsent ? ' disabled' : '') + '>＋ 新建</button></div>';
    if (!isSelf && !state.ownerConsent) h += '<div class="lm-empty small">该人物授权已撤销：不能新增或编辑记录；既有记录保留，但不参与任何注入/使用。</div>';
    h += '<div class="lm-segbar" role="tablist">' +
      '<button type="button" class="lm-seg' + (ui.view === 'countdown' ? ' active' : '') + '" data-action="view" data-view="countdown">倒计时</button>' +
      '<button type="button" class="lm-seg' + (ui.view === 'timeline' ? ' active' : '') + '" data-action="view" data-view="timeline">时间线</button>' +
      (isSelf ? '<button type="button" class="lm-seg' + (ui.view === 'life' ? ' active' : '') + '" data-action="view" data-view="life">年历</button>' : '') +
      '</div>';
    if (isSelf && ui.view === 'life') h += renderLifeCalendarView();
    else h += ui.view === 'timeline' ? renderTimelineView() : renderCountdownView();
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
    if (ui.expectOpen) {
      var exVal = parseInt(ui.expectDraft, 10);
      if (!(exVal >= 1 && exVal <= 150)) exVal = 80;
      var exMode = ui.expectMode === 'custom' ? 'custom' : ([70, 80, 90].indexOf(exVal) >= 0 ? 'preset' : 'custom');
      h += '<div class="lm-overlay top" data-action="overlay"><div class="lm-sheet" role="dialog" aria-modal="true">' +
        '<h3>设置预期寿命目标</h3><p class="lm-sheet-sub">仅用于人生年历的可视化，不是寿命预测或医学建议。可按 70 / 80 / 90 岁或自定义 1–150 岁；百分比按实际天数计算。</p>' +
        '<div class="lm-type-seg lm-expect-seg">' +
        [70, 80, 90].map(function (n) {
          return '<button type="button" class="lm-type-btn' + (exMode === 'preset' && exVal === n ? ' active' : '') + '" data-action="set-expect" data-value="' + n + '">' + n + ' 岁</button>';
        }).join('') +
        '<button type="button" class="lm-type-btn' + (exMode === 'custom' ? ' active' : '') + '" data-action="set-expect" data-value="custom">自定义</button></div>' +
        '<div class="lm-field"><label for="lmExpectInput">自定义年龄（1–150 岁）</label>' +
        '<input id="lmExpectInput" class="lm-input" type="number" min="1" max="150" step="1" value="' + exVal + '"' + (exMode === 'preset' ? ' disabled' : '') + '></div>' +
        '<div class="lm-hint">例如：70 / 80 / 90 岁，或自定义 85 岁。修改后年历的百分比、网格、年度/月度进度会立即按新目标重新计算。</div>' +
        '<div class="lm-sheet-actions"><span class="lm-spacer"></span>' +
        '<button type="button" class="lm-btn tiny ghost" data-action="close-expect">取消</button>' +
        '<button type="button" class="lm-btn tiny primary" data-action="save-expect">保存</button></div></div></div>';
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
      if (e.target === el) { ui.birthOpen = false; ui.expectOpen = false; if (ui.confirm) ui.confirm = null; render(); }
      return;
    }
    if (action === 'view') {
      var v = el.dataset.view;
      if (v === 'life' && ui.scope !== 'self') v = 'countdown';
      ui.view = (v === 'timeline' || v === 'life') ? v : 'countdown';
      render(); return;
    }
    if (action === 'life-year') {
      var age = parseInt(el.dataset.age, 10);
      if (age >= 0) { ui.lifeYear = age; render(); }
      return;
    }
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
    if (action === 'pin-widget') { pinWidget(el.dataset.id); return; }
    if (action === 'save') { void saveEntry(); return; }
    if (action === 'set-type') { setType(el.dataset.type); return; }
    if (action === 'set-time-type') { setTimeType(el.dataset.timeType); return; }
    if (action === 'set-point-precision') { setPointPrecision(el.dataset.precision); return; }
    if (action === 'set-range-precision') { setRangePrecision(el.dataset.target, el.dataset.precision); return; }
    if (action === 'sub-add') { addSubEvent(); return; }
    if (action === 'sub-add-child') { addChildSub(el.dataset.path); return; }
    if (action === 'sub-remove') { removeSub(el.dataset.path); return; }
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
        ui.birthOpen = false; ui.lifeYear = null; render();
      }).catch(function (err) { toast('保存失败：' + ((err && err.message) || err), 'error'); });
      return;
    }
    if (action === 'save-birth') {
      var inp = root.querySelector('#lmBirthDate');
      var v = inp ? inp.value : '';
      if (!parseYMD(v)) { toast('请选择有效的出生日期', 'error'); return; }
      if (daysBetween(v, todayStr()) < 0) { toast('出生日期不能晚于今天', 'error'); return; }
      VoiceDB.savePersonaProfile(state.ownerPersonaId, { birth_date: v }).then(function () { return reloadData(); }).then(function () {
        ui.birthOpen = false; ui.lifeYear = null; toast('已保存出生日期', 'ok'); render();
      }).catch(function (err) { toast('保存失败：' + ((err && err.message) || err), 'error'); });
      return;
    }
    if (action === 'open-expect') {
      ui.expectDraft = state.lifeExpectancy || 80;
      ui.expectMode = [70, 80, 90].indexOf(parseInt(ui.expectDraft, 10)) >= 0 ? 'preset' : 'custom';
      ui.expectOpen = true; render(); return;
    }
    if (action === 'close-expect') { ui.expectOpen = false; render(); return; }
    if (action === 'set-expect') {
      var exInput = root.querySelector('#lmExpectInput');
      var curVal = exInput && !exInput.disabled ? parseInt(exInput.value, 10) : parseInt(ui.expectDraft, 10);
      if (!(curVal >= 1 && curVal <= 150)) curVal = 80;
      var pick = el.dataset.value;
      if (pick === 'custom') {
        ui.expectMode = 'custom'; ui.expectDraft = curVal;
      } else {
        var pv = parseInt(pick, 10);
        if (pv >= 1 && pv <= 150) { ui.expectDraft = pv; ui.expectMode = 'preset'; }
      }
      render(); return;
    }
    if (action === 'save-expect') {
      var exInp = root.querySelector('#lmExpectInput');
      var exNum = parseInt(exInp ? exInp.value : ui.expectDraft, 10);
      if (!(exNum >= 1 && exNum <= 150)) { toast('请输入 1–150 之间的预期寿命年龄', 'error'); return; }
      VoiceDB.savePersonaProfile(state.ownerPersonaId, { life_expectancy: exNum }).then(function () { return reloadData(); }).then(function () {
        ui.expectOpen = false; ui.lifeYear = null; toast('已保存预期寿命目标（仅用于年历可视化）', 'ok'); render();
      }).catch(function (err) { toast('保存失败：' + ((err && err.message) || err), 'error'); });
      return;
    }
    if (action === 'retry-load') { void loadAndRender(); return; }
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
    if (el.dataset.subChange === '1') {
      collectForm();
      render();
      return;
    }
    if (el.id === 'lmFuzzyKind') {
      collectForm();
      if (ui.draft) ui.draft.fuzzy_kind = cleanFuzzyKind(el.value);
      render();
      return;
    }
    if (el.id === 'lmLunarMonth' || el.id === 'lmLunarDay' || el.id === 'lmLunarLeap') {
      collectForm();
      var pv = root && root.querySelector('#lmLunarPreview');
      if (pv && ui.draft) pv.textContent = lunarPreviewText(ui.draft);
    }
  }

  /* ---------------- 对外接口 ---------------- */
  function isMounted(ownerPersonaId, scope) {
    return !!(root && root.__lifeOwner === ownerPersonaId && root.__lifeScope === scope && root.querySelector && root.querySelector('.lm-module'));
  }
  function handleBack() {
    if (!root) return false;
    var view = root.closest ? root.closest('.view') : null;
    if (view && !view.classList.contains('active')) return false;
    if (ui.confirm) { ui.confirm = null; render(); return true; }
    if (ui.birthOpen) { ui.birthOpen = false; render(); return true; }
    if (ui.expectOpen) { ui.expectOpen = false; render(); return true; }
    if (ui.screen === 'edit') {
      collectIfEdit();
      ui.screen = ui.id ? 'detail' : 'home';
      render(); scrollLifeTop();
      return true;
    }
    if (ui.screen === 'detail') {
      ui.screen = 'home'; ui.id = null;
      render(); scrollLifeTop();
      return true;
    }
    return false;
  }
  async function openEntryById(id) {
    if (!id || !root) return false;
    try {
      await reloadData();
      var e = getEntry(id);
      if (!e) { toast('记录不存在或已删除', 'error'); return false; }
      ui.screen = 'detail'; ui.id = id; ui.draft = null; ui.confirm = null;
      render(); scrollLifeTop();
      return true;
    } catch (err) { return false; }
  }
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
    ui.view = 'countdown'; ui.lifeYear = null; ui.expectOpen = false; ui.expectDraft = null; ui.expectMode = 'preset';
    state.ownerPersonaId = ui.ownerPersonaId; state.scope = ui.scope;
    root.__lifeOwner = ui.ownerPersonaId;
    root.__lifeScope = ui.scope;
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
  window.LifeModule = {
    mount: mount, refresh: refresh, clearAll: clearAll,
    isMounted: isMounted, handleBack: handleBack, openEntryById: openEntryById
  };

})();
