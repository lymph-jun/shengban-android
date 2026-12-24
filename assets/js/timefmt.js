/* 声伴 VoiceMate · 时间格式化（v2.2）
 * 已移除全局时间显示格式开关；时间差统一为 X年X月X日（去掉 0 单位；过去=已过去，未来=距还有；全 0=当天）。
 * 每年重复时 2/29 在平年按 2/28 处理。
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
  // 每年重复的下一次日期（2/29 在平年取 2/28）
  function nextYearly(dateStr, today) {
    var p = parseYMD(dateStr); if (!p) return null;
    var t = parseYMD(today || todayStr()); if (!t) return null;
    var ty = t.y, cand = safeMonthDay(ty, p.m, p.d);
    while (daysBetween(today || todayStr(), cand) < 0) { ty += 1; cand = safeMonthDay(ty, p.m, p.d); }
    var prev = safeMonthDay(ty - 1, p.m, p.d);
    return { date: cand, prev: prev, days: daysBetween(today || todayStr(), cand) };
  }


  /* ---- 统一时间差：X年X月X日（日历差，不显示仅天数） ---- */
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function addYearsClamped(a, years) {
    var y = a.y + years;
    var d = Math.min(a.d, daysInMonth(y, a.m));
    return { y: y, m: a.m, d: d };
  }
  function addMonthsClamped(a, months) {
    var idx = (a.y * 12 + (a.m - 1)) + months;
    var y = Math.floor(idx / 12), m = (idx % 12) + 1;
    var d = Math.min(a.d, daysInMonth(y, m));
    return { y: y, m: m, d: d };
  }
  function utcParts(p) { return Date.UTC(p.y, p.m - 1, p.d); }
  function fmtPartsStr(p) { return p.y + '-' + pad2(p.m) + '-' + pad2(p.d); }
  // 返回 from → to 的日历年/月/日差（to >= from），否则 null
  function periodBetween(fromStr, toStr) {
    var a = parseYMD(fromStr), b = parseYMD(toStr);
    if (!a || !b) return null;
    if (utcParts(b) < utcParts(a)) return null;
    var y = b.y - a.y;
    var anchor = addYearsClamped(a, y);
    if (utcParts(anchor) > utcParts(b)) { y -= 1; anchor = addYearsClamped(a, y); }
    var m = (b.y - anchor.y) * 12 + (b.m - anchor.m);
    var anchor2 = addMonthsClamped(anchor, m);
    if (utcParts(anchor2) > utcParts(b)) { m -= 1; anchor2 = addMonthsClamped(anchor, m); }
    var d = Math.round((utcParts(b) - utcParts(anchor2)) / 86400000);
    return { y: y, m: m, d: d };
  }
  // 时间差去掉为 0 的单位：如 0年5月3日 -> 5月3日；0年0月12日 -> 12天；1年0月5日 -> 1年5日；全为 0 -> 当天
  function formatPeriod(p) {
    if (!p) return '';
    var y = p.y || 0, m = p.m || 0, d = p.d || 0;
    if (y === 0 && m === 0 && d === 0) return '当天';
    var out = '';
    if (y > 0) out += y + '年';
    if (m > 0) out += m + '月';
    if (d > 0) out += d + ((y === 0 && m === 0) ? '天' : '日');
    return out;
  }
  // 目标日期相对今天的统一描述：过去=已过去 X年X月X日（省略 0 单位）；未来=距还有 …；当天=当天
  function diffPhrase(targetDate, today) {
    var t = today || todayStr();
    var days = daysBetween(t, targetDate);
    if (days == null) return '';
    if (days === 0) return '当天';
    if (days > 0) return '距还有 ' + formatPeriod(periodBetween(t, targetDate));
    return '已过去 ' + formatPeriod(periodBetween(targetDate, t));
  }
  // 固定显示绝对日期（年月日）
  function formatYMD(dateStr) { var p = parseYMD(dateStr); return p ? (p.y + '年' + p.m + '月' + p.d + '日') : ''; }

  window.TimeFmt = {
    pad2: pad2, isLeap: isLeap, parseYMD: parseYMD, safeMonthDay: safeMonthDay,
    todayStr: todayStr, daysBetween: daysBetween, weekdayOf: weekdayOf,
    formatAbs: formatAbs, nextYearly: nextYearly,
    periodBetween: periodBetween, formatPeriod: formatPeriod, diffPhrase: diffPhrase, formatYMD: formatYMD
  };
})();
