/* 声伴 VoiceMate · 农历（阴历）换算（1900–2100，纯本地离线）
 * 数据：常用 1900–2100 农历年信息表（每年十六进制压缩：闰月、大小月、闰月天数），
 *       基准：公历 1900-01-31 = 农历 1900 年正月初一。
 * 规则：支持农历大小月、闰月（isLeap）；每年重复时农历小月无三十按廿九处理；
 *       勾选闰月则只在存在该闰月的农历年出现；所有日期按 UTC 计算避免时区误差。
 */
(function () {
  'use strict';
  if (window.LunarCal) return;
  var LUNAR_INFO = [0x04bd8,0x04ae0,0x0a570,0x054d5,0x0d260,0x0d950,0x16554,0x056a0,0x09ad0,0x055d2,0x04ae0,0x0a5b6,0x0a4d0,0x0d250,0x1d255,0x0b540,0x0d6a0,0x0ada2,0x095b0,0x14977,0x04970,0x0a4b0,0x0b4b5,0x06a50,0x06d40,0x1ab54,0x02b60,0x09570,0x052f2,0x04970,0x06566,0x0d4a0,0x0ea50,0x16a95,0x05ad0,0x02b60,0x186e3,0x092e0,0x1c8d7,0x0c950,0x0d4a0,0x1d8a6,0x0b550,0x056a0,0x1a5b4,0x025d0,0x092d0,0x0d2b2,0x0a950,0x0b557,0x06ca0,0x0b550,0x15355,0x04da0,0x0a5b0,0x14573,0x052b0,0x0a9a8,0x0e950,0x06aa0,0x0aea6,0x0ab50,0x04b60,0x0aae4,0x0a570,0x05260,0x0f263,0x0d950,0x05b57,0x056a0,0x096d0,0x04dd5,0x04ad0,0x0a4d0,0x0d4d4,0x0d250,0x0d558,0x0b540,0x0b6a0,0x195a6,0x095b0,0x049b0,0x0a974,0x0a4b0,0x0b27a,0x06a50,0x06d40,0x0af46,0x0ab60,0x09570,0x04af5,0x04970,0x064b0,0x074a3,0x0ea50,0x06b58,0x05ac0,0x0ab60,0x096d5,0x092e0,0x0c960,0x0d954,0x0d4a0,0x0da50,0x07552,0x056a0,0x0abb7,0x025d0,0x092d0,0x0cab5,0x0a950,0x0b4a0,0x0baa4,0x0ad50,0x055d9,0x04ba0,0x0a5b0,0x15176,0x052b0,0x0a930,0x07954,0x06aa0,0x0ad50,0x05b52,0x04b60,0x0a6e6,0x0a4e0,0x0d260,0x0ea65,0x0d530,0x05aa0,0x076a3,0x096d0,0x04afb,0x04ad0,0x0a4d0,0x1d0b6,0x0d250,0x0d520,0x0dd45,0x0b5a0,0x056d0,0x055b2,0x049b0,0x0a577,0x0a4b0,0x0aa50,0x1b255,0x06d20,0x0ada0,0x14b63,0x09370,0x049f8,0x04970,0x064b0,0x168a6,0x0ea50,0x06aa0,0x1a6c4,0x0aae0,0x092e0,0x0d2e3,0x0c960,0x0d557,0x0d4a0,0x0da50,0x05d55,0x056a0,0x0a6d0,0x055d4,0x052d0,0x0a9b8,0x0a950,0x0b4a0,0x0b6a6,0x0ad50,0x055a0,0x0aba4,0x0a5b0,0x052b0,0x0b273,0x06930,0x07337,0x06aa0,0x0ad50,0x14b55,0x04b60,0x0a570,0x054e4,0x0d160,0x0e968,0x0d520,0x0daa0,0x16aa6,0x056d0,0x04ae0,0x0a9d4,0x0a2d0,0x0d150,0x0f252,0x0d520];
  var MIN_YEAR = 1900, MAX_YEAR = 2100;
  var BASE_UTC = Date.UTC(1900, 0, 31);
  var DAY = 86400000;
  var MONTH_NAMES = ['', '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];
  var DAY_NAMES = ['', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isYMD(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
  function fmt(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  function info(y) { return (y >= MIN_YEAR && y <= MAX_YEAR) ? LUNAR_INFO[y - MIN_YEAR] : 0; }
  function leapMonth(y) { return info(y) & 0xf; }
  function leapDays(y) { if (!leapMonth(y)) return 0; return (info(y) & 0x10000) ? 30 : 29; }
  function monthDays(y, m) { if (m < 1 || m > 12) return 0; return (info(y) & (0x10000 >> m)) ? 30 : 29; }
  function yearDays(y) {
    var sum = 348;
    for (var i = 0x8000; i > 0x8; i >>= 1) sum += (info(y) & i) ? 1 : 0;
    return sum + leapDays(y);
  }
  function utcOfParts(p) { return Date.UTC(p.y, p.m - 1, p.d); }
  function partsOfUtc(ms) { var d = new Date(ms); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
  function parseYMD(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    var p = { y: +m[1], m: +m[2], d: +m[3] };
    var dt = new Date(Date.UTC(p.y, p.m - 1, p.d));
    if (dt.getUTCFullYear() !== p.y || dt.getUTCMonth() !== p.m - 1 || dt.getUTCDate() !== p.d) return null;
    return p;
  }
  function lunarToSolarParts(year, month, day, isLeap) {
    year = parseInt(year, 10); month = parseInt(month, 10); day = parseInt(day, 10);
    if (!(year >= MIN_YEAR && year <= MAX_YEAR) || !(month >= 1 && month <= 12) || !(day >= 1 && day <= 30)) return null;
    var lp = leapMonth(year);
    if (isLeap && lp !== month) return null;
    var maxDay = isLeap ? leapDays(year) : monthDays(year, month);
    if (day > maxDay) return null;
    var offset = 0;
    for (var y = MIN_YEAR; y < year; y++) offset += yearDays(y);
    var leap = leapMonth(year);
    for (var m = 1; m < month; m++) {
      offset += monthDays(year, m);
      if (leap && m === leap) offset += leapDays(year);
    }
    if (isLeap) offset += monthDays(year, month);
    offset += day - 1;
    return partsOfUtc(BASE_UTC + offset * DAY);
  }
  function lunarToSolar(year, month, day, isLeap) {
    var p = lunarToSolarParts(year, month, day, isLeap);
    return p ? fmt(p.y, p.m, p.d) : null;
  }
  function solarToLunar(ymd) {
    var p = parseYMD(ymd); if (!p) return null;
    var utc = utcOfParts(p);
    if (utc < BASE_UTC) return null;
    var offset = Math.round((utc - BASE_UTC) / DAY);
    var ly = MIN_YEAR;
    while (ly <= MAX_YEAR) {
      var yd = yearDays(ly);
      if (offset < yd) break;
      offset -= yd; ly++;
    }
    if (ly > MAX_YEAR) return null;
    var leap = leapMonth(ly);
    var isLeap = false, month = 1;
    for (month = 1; month <= 12; month++) {
      var md = monthDays(ly, month);
      if (offset < md) break;
      offset -= md;
      if (leap === month) {
        var ld = leapDays(ly);
        if (offset < ld) { isLeap = true; break; }
        offset -= ld;
      }
    }
    if (month > 12) return null;
    return { year: ly, month: month, day: offset + 1, isLeap: isLeap };
  }
  function nextLunarOccurrence(opts) {
    opts = opts || {};
    var month = parseInt(opts.month, 10), day = parseInt(opts.day, 10);
    var isLeap = !!opts.isLeap;
    var from = opts.fromYmd || new Date().toISOString().slice(0, 10);
    if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 30)) return null;
    var fromL = solarToLunar(from);
    if (!fromL) return null;
    for (var ly = fromL.year; ly <= MAX_YEAR; ly++) {
      if (isLeap && leapMonth(ly) !== month) continue;
      var max = isLeap ? leapDays(ly) : monthDays(ly, month);
      if (!max) continue;
      var useDay = Math.min(day, max);
      var sp = lunarToSolarParts(ly, month, useDay, isLeap);
      if (!sp) continue;
      var solar = fmt(sp.y, sp.m, sp.d);
      var diff = Math.round((utcOfParts(sp) - utcOfParts(parseYMD(from))) / DAY);
      if (diff >= 0) {
        return {
          solar: solar, days: diff,
          lunar: { year: ly, month: month, day: useDay, isLeap: isLeap },
          requestedDay: day, clamped: useDay !== day
        };
      }
    }
    return null;
  }
  function prevLunarOccurrence(opts) {
    opts = opts || {};
    var month = parseInt(opts.month, 10), day = parseInt(opts.day, 10);
    var isLeap = !!opts.isLeap;
    var before = opts.beforeYmd || new Date().toISOString().slice(0, 10);
    var beforeP = parseYMD(before); if (!beforeP) return null;
    var bl = solarToLunar(before); if (!bl) return null;
    var beforeUtc = utcOfParts(beforeP);
    for (var ly = bl.year; ly >= MIN_YEAR; ly--) {
      if (isLeap && leapMonth(ly) !== month) continue;
      var max = isLeap ? leapDays(ly) : monthDays(ly, month);
      if (!max) continue;
      var useDay = Math.min(day, max);
      var sp = lunarToSolarParts(ly, month, useDay, isLeap);
      if (!sp) continue;
      var solar = fmt(sp.y, sp.m, sp.d);
      if (utcOfParts(sp) < beforeUtc) {
        return { solar: solar, lunar: { year: ly, month: month, day: useDay, isLeap: isLeap }, requestedDay: day, clamped: useDay !== day };
      }
    }
    return null;
  }
  function monthLabel(month, isLeap) {
    var m = parseInt(month, 10);
    return (isLeap ? '闰' : '') + (MONTH_NAMES[m] || (m + '月'));
  }
  function dayLabel(day) { return DAY_NAMES[parseInt(day, 10)] || String(day); }
  function label(month, day, isLeap) { return '农历' + monthLabel(month, isLeap) + dayLabel(day); }

  window.LunarCal = {
    MIN_YEAR: MIN_YEAR, MAX_YEAR: MAX_YEAR,
    leapMonth: leapMonth, leapDays: leapDays, monthDays: monthDays, yearDays: yearDays,
    lunarToSolar: lunarToSolar, solarToLunar: solarToLunar,
    nextLunarOccurrence: nextLunarOccurrence, prevLunarOccurrence: prevLunarOccurrence,
    monthLabel: monthLabel, dayLabel: dayLabel, label: label
  };
})();
