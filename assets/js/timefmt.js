/* 声伴 VoiceMate · 时间格式化（全局唯一来源，P0）
 * 枚举：ymd 年月日 / ymd_week 年月周天 / ym 年月 / md 月日 / days_only 仅天数 / scifi 科幻紧凑
 * 规则：过去事件/正计时 -> 已过去 X（days_only）/ D+X（scifi）；未来倒计时/计划 -> 距还有 X / T-X；
 *       每年重复时 2/29 在平年按 2/28 处理。
 */
(function () {
  'use strict';
  if (window.TimeFmt) return;
  var WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0); }
  function parseYMD(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1) return null;
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
      if (mo === 2 && d === 29) {
        if (isLeap(y)) { /* valid */ }
        else { d = 28; dt = new Date(y, 1, 28); }
      } else return null;
    }
    return { y: y, m: mo, d: d };
  }
  function fmtParts(y, mo, d) { return y + '-' + pad2(mo) + '-' + pad2(d); }
  function safeMonthDay(year, month, day) {
    if (month === 2 && day === 29 && !isLeap(year)) return fmtParts(year, 2, 28);
    return fmtParts(year, month, day);
  }
  function todayStr() { var d = new Date(); return fmtParts(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  function utcOf(s) { var p = parseYMD(s); return p ? Date.UTC(p.y, p.m - 1, p.d) : null; }
  function daysBetween(from, to) {
    var a = utcOf(from), b = utcOf(to);
    if (a == null || b == null) return null;
    return Math.round((b - a) / 86400000);
  }
  function weekdayOf(s) { var p = parseYMD(s); return p ? WEEK[new Date(p.y, p.m - 1, p.d).getDay()] : ''; }
  function formatAbs(s, fmt) {
    var p = parseYMD(s); if (!p) return '';
    switch (fmt) {
      case 'ymd_week': return p.y + '年' + p.m + '月' + p.d + '日 ' + weekdayOf(s);
      case 'ym': return p.y + '年' + p.m + '月';
      case 'md': return p.m + '月' + p.d + '日';
      case 'ymd':
      default: return p.y + '年' + p.m + '月' + p.d + '日';
    }
  }
  // 任意日期的相对描述：过去=已过去 X 天，今天=就是今天，未来=距还有 X 天
  function relativePhrase(dateStr, today) {
    var t = today || todayStr();
    var d = daysBetween(t, dateStr);
    if (d == null) return '';
    if (d === 0) return '就是今天';
    if (d < 0) return '已过去 ' + (-d) + ' 天';
    return '距还有 ' + d + ' 天';
  }
  // 根据全局格式渲染一个日期（唯一入口）
  function formatDate(dateStr, fmt, today) {
    fmt = fmt || 'ymd';
    var t = today || todayStr();
    if (fmt === 'days_only') {
      var d = daysBetween(t, dateStr);
      if (d == null) return '';
      if (d === 0) return '就是今天';
      if (d < 0) return '已过去 ' + (-d) + ' 天';
      return '距还有 ' + d + ' 天';
    }
    if (fmt === 'scifi') {
      var ds = daysBetween(t, dateStr);
      if (ds == null) return '';
      if (ds === 0) return '就是今天';
      if (ds < 0) return 'D+' + (-ds);
      return 'T-' + ds;
    }
    return formatAbs(dateStr, fmt);
  }
  // 科幻跨度：02Y04M12D（from -> to，正向）
  function scifiSpan(fromStr, toStr) {
    var a = parseYMD(fromStr), b = parseYMD(toStr);
    if (!a || !b) return '';
    if (daysBetween(fromStr, toStr) < 0) { var tmp = a; a = b; b = tmp; }
    var years = b.y - a.y, months = b.m - a.m, days = b.d - a.d;
    if (days < 0) {
      months -= 1;
      var prevMonthDays = new Date(b.y, b.m - 1, 0).getDate();
      days += prevMonthDays;
    }
    if (months < 0) { years -= 1; months += 12; }
    if (years < 0) return '';
    return pad2(years) + 'Y' + pad2(months) + 'M' + pad2(days) + 'D';
  }
  // 每年重复的下一次日期（2/29 在平年取 2/28）
  function nextYearly(dateStr, today) {
    var p = parseYMD(dateStr); if (!p) return null;
    var t = parseYMD(today || todayStr()); if (!t) return null;
    var ty = t.y, cand = safeMonthDay(ty, p.m, p.d);
    while (daysBetween(today || todayStr(), cand) < 0) { ty += 1; cand = safeMonthDay(ty, p.m, p.d); }
    var prev = safeMonthDay(ty - 1, p.m, p.d);
    return { date: cand, prev: prev, days: daysBetween(today || todayStr(), cand) };
  }

  window.TimeFmt = {
    pad2: pad2, isLeap: isLeap, parseYMD: parseYMD, safeMonthDay: safeMonthDay,
    todayStr: todayStr, daysBetween: daysBetween, weekdayOf: weekdayOf,
    formatAbs: formatAbs, relativePhrase: relativePhrase, formatDate: formatDate,
    scifiSpan: scifiSpan, nextYearly: nextYearly
  };
})();
