/* 声伴 VoiceMate · 人生年历计算与时间区间工具（纯本地、无网络）
 * 预期寿命只是用户自定义的可视化目标，不代表真实寿命预测。
 * 百分比按出生日期、当前日期、预期寿命对应的实际天数精确计算（含闰年与生日）。
 */
(function () {
  'use strict';
  if (window.LifeCal) return;
  var DAY = 86400000;
  var DEFAULT_LIFESPAN = 80;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function parseYMD(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (y < 1000 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    return { y: y, m: mo, d: d };
  }
  function fmtYMD(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  function todayStr() {
    var d = new Date();
    return fmtYMD(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  function utcOf(s) {
    var p = parseYMD(s);
    if (!p) return null;
    return Date.UTC(p.y, p.m - 1, p.d);
  }
  function shiftDays(ymd, days) {
    var utc = utcOf(ymd);
    if (utc == null) return null;
    var d = new Date(utc + days * DAY);
    return fmtYMD(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  function daysBetween(from, to) {
    var a = utcOf(from), b = utcOf(to);
    if (a == null || b == null) return null;
    return Math.round((b - a) / DAY);
  }
  function addYearsClamped(ymd, years) {
    var p = parseYMD(ymd);
    if (!p) return null;
    var y = p.y + years;
    var d = Math.min(p.d, daysInMonth(y, p.m));
    return fmtYMD(y, p.m, d);
  }
  function fullYearsBetween(birth, today) {
    var b = parseYMD(birth), t = parseYMD(today);
    if (!b || !t) return null;
    if (utcOf(today) < utcOf(birth)) return -1;
    var y = t.y - b.y;
    var anniv = fmtYMD(t.y, b.m, Math.min(b.d, daysInMonth(t.y, b.m)));
    if (today < anniv) y -= 1;
    return y;
  }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function round2(n) { return Math.round(n * 100) / 100; }
  function fmtPct(n) { return round2(n).toFixed(2); }

  function normalizeLifespan(v) {
    var n = parseInt(v, 10);
    return (n >= 1 && n <= 150) ? n : DEFAULT_LIFESPAN;
  }

  /**
   * 计算人生年历的所有数值；全部按实际天数（UTC 日历日）计算。
   * opts: { birthDate:'YYYY-MM-DD', today:'YYYY-MM-DD', lifespan:80 }
   */
  function compute(opts) {
    opts = opts || {};
    var birth = parseYMD(opts.birthDate), today = parseYMD(opts.today || todayStr());
    if (!birth || !today) return null;
    var birthStr = fmtYMD(birth.y, birth.m, birth.d);
    var todayVal = fmtYMD(today.y, today.m, today.d);
    var lifespan = normalizeLifespan(opts.lifespan);
    var endDate = addYearsClamped(birthStr, lifespan);
    var totalDays = daysBetween(birthStr, endDate);
    var rawElapsedDays = daysBetween(birthStr, todayVal);
    var elapsedDays = clamp(rawElapsedDays, 0, totalDays);
    var remainingDays = Math.max(0, totalDays - elapsedDays);
    var livedExact = totalDays > 0 ? (elapsedDays / totalDays) * 100 : 0;
    var livedPct = clamp(round2(livedExact), 0, 100);
    var remainingPct = round2(100 - livedPct);
    var age = fullYearsBetween(birthStr, todayVal);
    var currentYearIndex = (rawElapsedDays >= 0 && rawElapsedDays < totalDays) ? age : -1;

    var years = [];
    for (var i = 0; i < lifespan; i++) {
      var start = addYearsClamped(birthStr, i);
      var next = addYearsClamped(birthStr, i + 1);
      var state = todayVal < start ? 'future' : (todayVal >= next ? 'past' : 'current');
      years.push({
        age: i,
        start: start,
        endExclusive: next,
        end: shiftDays(next, -1),
        state: state
      });
    }

    // 年度 / 月度进度（按实际天数，包含今天）
    var yearStart = fmtYMD(today.y, 1, 1), yearNext = fmtYMD(today.y + 1, 1, 1);
    var yearDays = daysBetween(yearStart, yearNext);
    var yearDay = (daysBetween(yearStart, todayVal) || 0) + 1;
    var yearPct = clamp(round2((yearDay / yearDays) * 100), 0, 100);
    var monthDays = daysInMonth(today.y, today.m);
    var monthDay = today.d;
    var monthPct = clamp(round2((monthDay / monthDays) * 100), 0, 100);

    var elapsedText, remainingText;
    if (window.TimeFmt) {
      elapsedText = rawElapsedDays < 0 ? '尚未出生' : TimeFmt.diffPhrase(birthStr, todayVal);
      if (rawElapsedDays < 0) remainingText = '尚未出生';
      else if (remainingDays <= 0) remainingText = '已达到设定目标';
      else remainingText = TimeFmt.diffPhrase(endDate, todayVal);
    } else {
      elapsedText = rawElapsedDays < 0 ? '尚未出生' : ('已过去 ' + elapsedDays + '天');
      remainingText = remainingDays <= 0 ? '已达到设定目标' : ('距还有 ' + remainingDays + '天');
    }

    return {
      birthDate: birthStr,
      today: todayVal,
      lifespan: lifespan,
      endDate: endDate,
      totalDays: totalDays,
      elapsedDays: elapsedDays,
      rawElapsedDays: rawElapsedDays,
      remainingDays: remainingDays,
      livedExactPct: livedExact,
      livedPct: livedPct,
      remainingPct: remainingPct,
      livedText: fmtPct(livedPct) + '%',
      remainingTextPct: fmtPct(remainingPct) + '%',
      age: age,
      currentYearIndex: currentYearIndex,
      years: years,
      elapsedText: elapsedText,
      remainingText: remainingText,
      year: today.y,
      month: today.m,
      yearDay: yearDay,
      yearDays: yearDays,
      yearPct: yearPct,
      yearPctText: fmtPct(yearPct) + '%',
      monthDay: monthDay,
      monthDays: monthDays,
      monthPct: monthPct,
      monthPctText: fmtPct(monthPct) + '%'
    };
  }

  function lifeYearRange(birthDate, age) {
    var a = parseInt(age, 10);
    if (!(a >= 0)) return null;
    var start = addYearsClamped(birthDate, a);
    var next = addYearsClamped(birthDate, a + 1);
    if (!start || !next) return null;
    return { age: a, start: start, end: shiftDays(next, -1), endExclusive: next };
  }

  // 年历网格的“年份格”按公历年划分（1月1日–12月31日），与格子显示的 YYYY 完全一致
  function calendarYearRange(birthDate, index) {
    var p = parseYMD(birthDate), i = parseInt(index, 10);
    if (!p || !(i >= 0)) return null;
    var y = p.y + i;
    if (y > 9999) return null;
    return { age: i, year: y, start: fmtYMD(y, 1, 1), end: fmtYMD(y, 12, 31) };
  }

  /* ---------------- 记录时间区间（仅用于年历归属/排序，不生成展示日期） ---------------- */
  function boundsForPoint(e) {
    var precision = e.time_precision || 'day';
    var y = parseInt(e.time_year, 10), m = parseInt(e.time_month, 10), d = parseInt(e.time_day, 10);
    var base = null;
    if (e.entry_type === 'countdown') base = e.target_date;
    else if (e.entry_type === 'elapsed') base = e.occurred_at;
    else base = e.occurred_at || '';
    var p = parseYMD(base);
    if (p) { y = p.y; m = p.m; d = p.d; }
    if (!(y >= 1000 && y <= 9999)) return null;
    if (precision === 'year') return { start: fmtYMD(y, 1, 1), end: fmtYMD(y, 12, 31) };
    if (precision === 'month') {
      if (!(m >= 1 && m <= 12)) return null;
      return { start: fmtYMD(y, m, 1), end: fmtYMD(y, m, daysInMonth(y, m)) };
    }
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= daysInMonth(y, m))) return null;
    var ymd = fmtYMD(y, m, d);
    return { start: ymd, end: ymd };
  }
  function endpointBound(e, prefix, isEnd) {
    var precision = e[prefix + '_precision'] || 'day';
    var y = parseInt(e[prefix + '_year'], 10), m = parseInt(e[prefix + '_month'], 10), d = parseInt(e[prefix + '_day'], 10);
    if (!(y >= 1000 && y <= 9999)) return null;
    if (precision === 'year') {
      return isEnd ? fmtYMD(y, 12, 31) : fmtYMD(y, 1, 1);
    }
    if (precision === 'month') {
      if (!(m >= 1 && m <= 12)) return null;
      return isEnd ? fmtYMD(y, m, daysInMonth(y, m)) : fmtYMD(y, m, 1);
    }
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= daysInMonth(y, m))) return null;
    return fmtYMD(y, m, d);
  }
  function boundsForRange(e) {
    var start = endpointBound(e, 'start', false), end = endpointBound(e, 'end', true);
    if (!start || !end || end < start) return null;
    return { start: start, end: end };
  }
  function boundsForOngoing(e) {
    var start = endpointBound(e, 'start', false);
    if (!start) return null;
    var today = todayStr();
    return { start: start, end: start > today ? start : today };
  }
  function boundsForFuzzy(e) {
    var kind = e.fuzzy_kind || 'custom';
    var y = parseInt(e.fuzzy_year, 10);
    var hasYear = y >= 1000 && y <= 9999;
    if (kind === 'year') {
      if (!hasYear) return null;
      return { start: fmtYMD(y, 1, 1), end: fmtYMD(y, 12, 31) };
    }
    if (kind === 'season') {
      if (!hasYear) return null;
      var s = e.fuzzy_season;
      if (s === 'spring') return { start: fmtYMD(y, 3, 1), end: fmtYMD(y, 5, 31) };
      if (s === 'summer') return { start: fmtYMD(y, 6, 1), end: fmtYMD(y, 8, 31) };
      if (s === 'autumn') return { start: fmtYMD(y, 9, 1), end: fmtYMD(y, 11, 30) };
      if (s === 'winter') return { start: fmtYMD(y, 12, 1), end: fmtYMD(y + 1, 2, daysInMonth(y + 1, 2)) };
      return null;
    }
    if (kind === 'month_part') {
      var m = parseInt(e.fuzzy_month, 10);
      if (!hasYear || !(m >= 1 && m <= 12)) return null;
      var last = daysInMonth(y, m);
      if (e.fuzzy_part === 'early') return { start: fmtYMD(y, m, 1), end: fmtYMD(y, m, Math.min(10, last)) };
      if (e.fuzzy_part === 'mid') return { start: fmtYMD(y, m, 11), end: fmtYMD(y, m, Math.min(20, last)) };
      if (e.fuzzy_part === 'late') return { start: fmtYMD(y, m, 21), end: fmtYMD(y, m, last) };
      return null;
    }
    // 大约某个时间段 / 自定义描述：如果填了年份，仅按年份归属年历；没有年份则不猜测
    if (hasYear) return { start: fmtYMD(y, 1, 1), end: fmtYMD(y, 12, 31) };
    return null;
  }
  function entrySpan(e) {
    if (!e) return null;
    if (e.entry_type === 'countdown' || e.entry_type === 'elapsed') {
      return boundsForPoint(Object.assign({}, e, { time_precision: 'day' }));
    }
    var tt = e.time_type || 'point';
    if (tt === 'range') return boundsForRange(e);
    if (tt === 'ongoing') return boundsForOngoing(e);
    if (tt === 'fuzzy') return boundsForFuzzy(e);
    return boundsForPoint(e);
  }
  function overlaps(a, b) {
    return !!(a && b && a.start <= b.end && a.end >= b.start);
  }

  window.LifeCal = {
    DEFAULT_LIFESPAN: DEFAULT_LIFESPAN,
    parseYMD: parseYMD, fmtYMD: fmtYMD, todayStr: todayStr, isLeap: isLeap,
    daysInMonth: daysInMonth, shiftDays: shiftDays, daysBetween: daysBetween,
    addYearsClamped: addYearsClamped, fullYearsBetween: fullYearsBetween, fmtPct: fmtPct,
    normalizeLifespan: normalizeLifespan, compute: compute, lifeYearRange: lifeYearRange,
    calendarYearRange: calendarYearRange, entrySpan: entrySpan, overlaps: overlaps
  };
})();
