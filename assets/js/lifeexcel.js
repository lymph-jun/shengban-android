/* 声伴 VoiceMate · 时间线 / 人生年历 智能 Excel 导入导出（纯本机解析，解析由 Android 原生后台线程完成）
 * 支持：无固定模板（左列时间、右列事件）/ 本模块导出的 9 列格式；时间点 / 时间段 / 开始至今 / 模糊时间。
 * 不联网、不写仓库；导入后写入本机 IndexedDB，并刷新时间线与人生年历。
 */
(function () {
  'use strict';
  if (window.LifeExcel) return;
  var EXPORT_HEADERS = ['时间', '开始时间', '结束时间', '模糊时间', '事件内容', '事件类型', '时间精度', '结束精度', '心得'];
  var SEASON_LABELS = { spring: '春季', summer: '夏季', autumn: '秋季', winter: '冬季' };
  var SEASON_FROM = { '春': 'spring', '春季': 'spring', '夏': 'summer', '夏季': 'summer', '秋': 'autumn', '秋季': 'autumn', '冬': 'winter', '冬季': 'winter' };
  var PART_LABELS = { early: '上旬', mid: '中旬', late: '下旬' };
  var PART_FROM = { '上旬': 'early', '中旬': 'mid', '下旬': 'late' };
  var TYPE_FROM = { '时间点': 'point', 'point': 'point', '时间段': 'range', 'range': 'range', '开始至今': 'ongoing', '至今': 'ongoing', 'ongoing': 'ongoing', '模糊时间': 'fuzzy', 'fuzzy': 'fuzzy' };
  var TYPE_LABELS = { point: '时间点', range: '时间段', ongoing: '开始至今', fuzzy: '模糊时间' };
  var PREC_FROM = { '年': 'year', 'year': 'year', '月': 'month', 'month': 'month', '日': 'day', 'day': 'day' };
  var PREC_LABELS = { year: '年', month: '月', day: '日' };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function trim(s) { return String(s == null ? '' : s).trim(); }
  function normalizeText(s) {
    return String(s == null ? '' : s)
      .replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\u3000]/g, ' ')
      .replace(/\u2014|\u2013|\u2212/g, '-')
      .replace(/[～〜]/g, '~')
      .replace(/[：]/g, ':')
      .trim();
  }
  function fmtYMD(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  function fmtCN(y, m, d) { return y + '年' + m + '月' + d + '日'; }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function validYear(y) { return y >= 1000 && y <= 9999; }
  function validMonth(m) { return m >= 1 && m <= 12; }
  function validDay(y, m, d) { return d >= 1 && d <= daysInMonth(y, m); }

  function scanDateTokens(text) {
    var out = [];
    var re = /\b(\d{4})\s*(?:(?:年|[.\/\-])\s*(\d{1,2})\b(?:\s*(?:月|[.\/\-])\s*(\d{1,2})\b\s*日?)?)?/g;
    var m;
    while ((m = re.exec(text)) !== null) {
      var y = parseInt(m[1], 10);
      var mo = m[2] != null ? parseInt(m[2], 10) : null;
      var d = m[3] != null ? parseInt(m[3], 10) : null;
      var precision = d != null ? 'day' : (mo != null ? 'month' : 'year');
      var invalid = false;
      if (!validYear(y)) invalid = true;
      if (mo != null && !validMonth(mo)) invalid = true;
      if (d != null && mo != null && validMonth(mo) && !validDay(y, mo, d)) invalid = true;
      out.push({ y: y, m: mo, d: d, precision: precision, invalid: invalid, start: m.index, end: re.lastIndex });
    }
    return out;
  }
  function tokenEndpoint(t) {
    if (t.precision === 'year') return { precision: 'year', y: t.y, m: null, d: null };
    if (t.precision === 'month') return { precision: 'month', y: t.y, m: t.m, d: null };
    return { precision: 'day', y: t.y, m: t.m, d: t.d };
  }
  function lowerUtc(ep) {
    if (ep.precision === 'year') return Date.UTC(ep.y, 0, 1);
    if (ep.precision === 'month') return Date.UTC(ep.y, ep.m - 1, 1);
    return Date.UTC(ep.y, ep.m - 1, ep.d);
  }
  function upperUtc(ep) {
    if (ep.precision === 'year') return Date.UTC(ep.y, 11, 31);
    if (ep.precision === 'month') return Date.UTC(ep.y, ep.m, 0);
    return Date.UTC(ep.y, ep.m - 1, ep.d);
  }
  function endpointFromParts(p, precision) {
    if (!p) return null;
    if (precision === 'year') return { precision: 'year', y: p.y, m: null, d: null };
    if (precision === 'month') return { precision: 'month', y: p.y, m: p.m, d: null };
    return { precision: 'day', y: p.y, m: p.m, d: p.d };
  }
  function pointSpec(ep) {
    return {
      time_type: 'point', time_precision: ep.precision,
      time_year: ep.y, time_month: ep.precision === 'year' ? null : ep.m, time_day: ep.precision === 'day' ? ep.d : null,
      occurred_at: ep.precision === 'day' ? fmtYMD(ep.y, ep.m, ep.d) : null
    };
  }
  function rangeSpec(start, end) {
    return {
      time_type: 'range', time_precision: null,
      start_precision: start.precision, start_year: start.y, start_month: start.precision === 'year' ? null : start.m, start_day: start.precision === 'day' ? start.d : null,
      end_precision: end.precision, end_year: end.y, end_month: end.precision === 'year' ? null : end.m, end_day: end.precision === 'day' ? end.d : null,
      occurred_at: start.precision === 'day' ? fmtYMD(start.y, start.m, start.d) : null
    };
  }
  function ongoingSpec(start) {
    return {
      time_type: 'ongoing', time_precision: null,
      start_precision: start.precision, start_year: start.y, start_month: start.precision === 'year' ? null : start.m, start_day: start.precision === 'day' ? start.d : null,
      end_precision: null, end_year: null, end_month: null, end_day: null,
      occurred_at: start.precision === 'day' ? fmtYMD(start.y, start.m, start.d) : null
    };
  }
  function fuzzySpec(kind, year, season, month, part, text) {
    return {
      time_type: 'fuzzy', time_precision: 'fuzzy',
      fuzzy_kind: kind,
      fuzzy_year: (year != null && validYear(year)) ? year : null,
      fuzzy_season: kind === 'season' ? season : null,
      fuzzy_month: kind === 'month_part' ? month : null,
      fuzzy_part: kind === 'month_part' ? part : null,
      fuzzy_text: (kind === 'approx' || kind === 'custom') ? trim(text).slice(0, 120) : null,
      occurred_at: null
    };
  }
  function findSeason(text) {
    var m = /(春季|夏季|秋季|冬季|春|夏|秋|冬)/.exec(text);
    return m ? SEASON_FROM[m[1]] : null;
  }
  function findPart(text) {
    var m = /(上旬|中旬|下旬)/.exec(text);
    return m ? PART_FROM[m[1]] : null;
  }
  function cleanApproxText(text) {
    var s = trim(text).replace(/^\d{4}\s*年\s*[·•\-—]\s*/, '');
    return s.replace(/^(大约|大概|约)[:：]?\s*/, '').replace(/^(模糊时间|模糊)[:：]?\s*/, '').slice(0, 120);
  }
  /** 解析模糊时间文本；不猜测年份，没有年份的只按文本保存为 fuzzy custom/approx。 */
  function parseFuzzyCell(raw) {
    var rawTrim = trim(raw);
    if (!rawTrim) return { ok: false, error: '模糊时间为空' };
    var text = normalizeText(rawTrim);
    var tokens = scanDateTokens(text);
    if (tokens.some(function (t) { return t.invalid; })) return { ok: false, error: '模糊时间包含无效日期' };
    var firstToken = tokens.length ? tokens[0] : null;
    var year = firstToken ? firstToken.y : null;
    var season = findSeason(text);
    var part = findPart(text);
    if (season && year != null) return { ok: true, fields: fuzzySpec('season', year, season, null, null, null) };
    var monthToken = tokens.filter(function (t) { return t.precision === 'month' || t.precision === 'day'; })[0] || null;
    if (part && monthToken && year != null) return { ok: true, fields: fuzzySpec('month_part', year, null, monthToken.m, part, null) };
    if (/大约|大概|约|左右|前后|模糊/.test(text)) {
      var txt = cleanApproxText(rawTrim);
      if (!txt) return { ok: false, error: '模糊时间描述为空' };
      return { ok: true, fields: fuzzySpec('approx', year, null, null, null, txt) };
    }
    if (firstToken && firstToken.precision === 'year') return { ok: true, fields: fuzzySpec('year', year, null, null, null, null) };
    // 只有一个年份+月但无日且未标模糊时，若强制模糊，用自定义文本保留原文避免编造日期
    return { ok: true, fields: fuzzySpec('custom', null, null, null, null, rawTrim) };
  }

  /**
   * 自动识别一个时间单元格：时间点 / 时间段 / 开始至今 / 模糊时间。
   * 返回 {ok:true, fields:{...}} 或 {ok:false,error:'...'}。
   */
  function parseTimeCell(raw) {
    var rawTrim = trim(raw);
    if (!rawTrim) return { ok: false, error: '时间为空' };
    var text = normalizeText(rawTrim);
    var tokens = scanDateTokens(text);
    if (tokens.some(function (t) { return t.invalid; })) return { ok: false, error: '时间包含无效日期' };
    var approxWord = /大约|大概|左右|前后|模糊/.test(text);
    var season = findSeason(text);
    var part = findPart(text);
    var ongoingWord = /至今|现在|目前|直到现在|至今为止|今/.test(text);
    if (tokens.length >= 2) {
      var st = tokenEndpoint(tokens[0]);
      var en = tokenEndpoint(tokens[tokens.length - 1]);
      if (upperUtc(en) < lowerUtc(st)) return { ok: false, error: '时间段结束早于开始' };
      return { ok: true, fields: rangeSpec(st, en) };
    }
    if (tokens.length === 1) {
      var t = tokens[0];
      var ep = tokenEndpoint(t);
      if (ongoingWord) return { ok: true, fields: ongoingSpec(ep) };
      if (season && (t.precision === 'year' || t.precision === 'month')) {
        return { ok: true, fields: fuzzySpec('season', t.y, season, null, null, null) };
      }
      if (part && t.precision === 'month') {
        return { ok: true, fields: fuzzySpec('month_part', t.y, null, t.m, part, null) };
      }
      if (approxWord) {
        var txt = cleanApproxText(rawTrim);
        if (!txt) return { ok: false, error: '模糊时间描述为空' };
        return { ok: true, fields: fuzzySpec('approx', t.y, null, null, null, txt) };
      }
      return { ok: true, fields: pointSpec(ep) };
    }
    // 无数字日期：模糊时间
    if (approxWord) {
      var atxt = cleanApproxText(rawTrim);
      if (!atxt) return { ok: false, error: '模糊时间描述为空' };
      return { ok: true, fields: fuzzySpec('approx', null, null, null, null, atxt) };
    }
    return { ok: true, fields: fuzzySpec('custom', null, null, null, null, rawTrim) };
  }

  function splitEventText(text) {
    return String(text == null ? '' : text)
      .split(/\r?\n|[，,、;；|｜]+/)
      .map(function (x) { return trim(x); })
      .filter(Boolean);
  }
  function fillCommon(e) {
    return {
      entry_type: 'event',
      title: '', content: '', repeat_yearly: false, media_urls: [], emotion: '', tags: [],
      visibility: 'private', converted_from: null, is_shared: 0, detached_note: null, sub_events: [],
      calendar_type: 'solar', lunar_month: null, lunar_day: null, lunar_is_leap: 0, target_date: null
    };
  }
  function makeEvent(title, content, fields) {
    var t = trim(title);
    var c = trim(content);
    if (!t && c) { t = c.slice(0, 60); c = c.length > 60 ? c : ''; }
    if (!t) return null;
    var e = fillCommon();
    e.title = t.slice(0, 60);
    e.content = c.slice(0, 4000);
    Object.keys(fields || {}).forEach(function (k) { e[k] = fields[k]; });
    return e;
  }
  function cell(row, idx) {
    if (!row || idx == null || idx < 0) return '';
    return trim(row[idx]);
  }
  function normalizeHeader(s) { return normalizeText(s).replace(/\s+/g, '').replace(/[:：]/g, ''); }
  function detectHeader(rows) {
    var max = Math.min(rows.length, 10);
    for (var i = 0; i < max; i++) {
      var row = rows[i] || [];
      var labels = row.map(normalizeHeader);
      var nonEmpty = labels.filter(Boolean);
      if (nonEmpty.length < 2) continue;
      var hasTime = labels.some(function (x) { return /时间|日期/.test(x) && !/事件/.test(x); });
      var hasContent = labels.some(function (x) { return /事件内容|事件|内容|事项|标题|记录/.test(x); });
      if (!hasTime || !hasContent) continue;
      var map = {};
      labels.forEach(function (h, idx) {
        if (!h) return;
        if (/^(时间|日期|发生时间)$/.test(h)) map.time = idx;
        else if (/^(开始时间|起始时间|开始)$/.test(h)) map.start = idx;
        else if (/^(结束时间|截止时间|结束)$/.test(h)) map.end = idx;
        else if (/^(模糊时间)$/.test(h)) map.fuzzy = idx;
        else if (/^(事件内容|事件|内容|事项|记录)$/.test(h)) map.content = idx;
        else if (/^(标题)$/.test(h)) map.title = idx;
        else if (/^(事件类型|时间类型)$/.test(h)) map.type = idx;
        else if (/^(时间精度|开始精度)$/.test(h)) map.startPrecision = idx;
        else if (/^(结束精度)$/.test(h)) map.endPrecision = idx;
        else if (/^(心得|详情|备注|事件详情)$/.test(h)) map.note = idx;
      });
      var explicit = (map.content != null || map.title != null) && (map.start != null || map.end != null || map.type != null || map.startPrecision != null || map.endPrecision != null || map.fuzzy != null);
      return { rowIndex: i, map: map, explicit: !!explicit };
    }
    return null;
  }
  function parsePrecision(v) {
    var s = normalizeText(v).replace(/[（）()\s]/g, '');
    return PREC_FROM[s] || null;
  }
  function parseExplicitDate(raw, precision) {
    var text = normalizeText(raw);
    if (!text) return null;
    var tokens = scanDateTokens(text);
    if (!tokens.length || tokens[0].invalid) return null;
    var t = tokens[0];
    var pr = precision || t.precision;
    if (pr === 'year') {
      if (!validYear(t.y)) return null;
      return { precision: 'year', y: t.y, m: null, d: null };
    }
    if (pr === 'month') {
      if (!validYear(t.y) || t.m == null || !validMonth(t.m)) return null;
      return { precision: 'month', y: t.y, m: t.m, d: null };
    }
    if (!validYear(t.y) || t.m == null || t.d == null || !validMonth(t.m) || !validDay(t.y, t.m, t.d)) return null;
    return { precision: 'day', y: t.y, m: t.m, d: t.d };
  }
  function parseExplicitEvent(map, row) {
    var timeRaw = cell(row, map.time);
    var startRaw = cell(row, map.start);
    var endRaw = cell(row, map.end);
    var fuzzyRaw = cell(row, map.fuzzy);
    var title = cell(row, map.title) || cell(row, map.content);
    var note = cell(row, map.note);
    var type = TYPE_FROM[normalizeText(cell(row, map.type))] || null;
    var startPrec = parsePrecision(cell(row, map.startPrecision));
    var endPrec = parsePrecision(cell(row, map.endPrecision));
    if (!title && !note) return { ok: false, error: '事件内容为空' };
    if (!title) title = note.slice(0, 60);
    var fields = null;
    if (type === 'fuzzy' || (!type && fuzzyRaw && !startRaw && !timeRaw)) {
      var pf = parseFuzzyCell(fuzzyRaw || timeRaw);
      if (!pf.ok) return { ok: false, error: pf.error };
      fields = pf.fields;
    } else if (startRaw || endRaw) {
      var st = parseExplicitDate(startRaw, startPrec);
      if (!st) return { ok: false, error: '开始时间无法识别' };
      var endText = normalizeText(endRaw);
      var endOngoing = /至今|现在|目前|直到现在/.test(endText);
      if (type === 'ongoing' || endOngoing) {
        fields = ongoingSpec(st);
      } else if (type === 'range') {
        if (!endRaw) return { ok: false, error: '时间段缺少结束时间' };
        var en = parseExplicitDate(endRaw, endPrec);
        if (!en) return { ok: false, error: '结束时间无法识别' };
        if (upperUtc(en) < lowerUtc(st)) return { ok: false, error: '时间段结束早于开始' };
        fields = rangeSpec(st, en);
      } else if (type === 'point' || !endRaw) {
        fields = pointSpec(st);
      } else {
        var en2 = parseExplicitDate(endRaw, endPrec);
        if (!en2) return { ok: false, error: '结束时间无法识别' };
        if (upperUtc(en2) < lowerUtc(st)) return { ok: false, error: '时间段结束早于开始' };
        fields = rangeSpec(st, en2);
      }
    } else {
      var pt = parseTimeCell(timeRaw || fuzzyRaw);
      if (!pt.ok) return { ok: false, error: pt.error };
      fields = pt.fields;
    }
    var ev = makeEvent(title, note, fields);
    if (!ev) return { ok: false, error: '事件内容为空' };
    return { ok: true, event: ev };
  }

  /**
   * 智能解析二维表格。rows: [[cell,...],...]。返回 {events, skipped, emptyRows, totalRows}。
   */
  function parseRows(rows) {
    rows = Array.isArray(rows) ? rows : [];
    var out = { events: [], skipped: [], emptyRows: 0, totalRows: rows.length, mode: 'generic' };
    var header = detectHeader(rows);
    var startRow = 0;
    if (header) {
      startRow = header.rowIndex + 1;
      if (header.explicit) {
        out.mode = 'explicit';
        for (var i = startRow; i < rows.length; i++) {
          var er = rows[i] || [];
          if (!er.some(function (c) { return trim(c); })) { out.emptyRows++; continue; }
          var r = parseExplicitEvent(header.map, er);
          if (!r.ok) { out.skipped.push({ row: i + 1, reason: r.error }); continue; }
          if (out.events.length >= 5000) { out.skipped.push({ row: i + 1, reason: '超过单次导入 5000 条上限' }); continue; }
          out.events.push(r.event);
        }
        return out;
      }
    }
    // 通用：左列时间、右列事件；右列多件事拆分；同一时间段多件事都挂到该时间段
    for (var j = startRow; j < rows.length; j++) {
      var row = rows[j] || [];
      if (!row.some(function (c) { return trim(c); })) { out.emptyRows++; continue; }
      var timeRaw = cell(row, 0);
      var contentRaw = row.slice(1).map(trim).filter(Boolean).join('\n');
      if (!timeRaw || !contentRaw) { out.skipped.push({ row: j + 1, reason: !timeRaw ? '缺少时间' : '缺少事件内容' }); continue; }
      var pt = parseTimeCell(timeRaw);
      if (!pt.ok) { out.skipped.push({ row: j + 1, reason: pt.error }); continue; }
      var items = splitEventText(contentRaw);
      if (!items.length) { out.skipped.push({ row: j + 1, reason: '事件内容为空' }); continue; }
      items.forEach(function (item) {
        if (out.events.length >= 5000) { out.skipped.push({ row: j + 1, reason: '超过单次导入 5000 条上限' }); return; }
        var ev = makeEvent(item, item.length > 60 ? item : '', pt.fields);
        if (ev) out.events.push(ev);
        else out.skipped.push({ row: j + 1, reason: '事件内容为空' });
      });
    }
    return out;
  }

  /* ---------------- 导出 ---------------- */
  function precisionFromEntryPoint(e) {
    var pr = e.time_precision || 'day';
    if (pr === 'year') return { p: 'year', v: String(e.time_year || '') };
    if (pr === 'month') return { p: 'month', v: (e.time_year || '') + '-' + pad2(e.time_month || 1) };
    return { p: 'day', v: (e.time_year && e.time_month && e.time_day) ? fmtYMD(e.time_year, e.time_month, e.time_day) : String(e.occurred_at || '') };
  }
  function startValue(e) {
    if (e.time_type === 'point') return precisionFromEntryPoint(e);
    if (e.time_type === 'range' || e.time_type === 'ongoing') {
      var pr = e.start_precision || 'day';
      if (pr === 'year') return { p: 'year', v: String(e.start_year || '') };
      if (pr === 'month') return { p: 'month', v: (e.start_year || '') + '-' + pad2(e.start_month || 1) };
      return { p: 'day', v: (e.start_year && e.start_month && e.start_day) ? fmtYMD(e.start_year, e.start_month, e.start_day) : String(e.occurred_at || '') };
    }
    return { p: '', v: '' };
  }
  function endValue(e) {
    if (e.time_type !== 'range') return { p: '', v: '' };
    var pr = e.end_precision || 'day';
    if (pr === 'year') return { p: 'year', v: String(e.end_year || '') };
    if (pr === 'month') return { p: 'month', v: (e.end_year || '') + '-' + pad2(e.end_month || 1) };
    return { p: 'day', v: (e.end_year && e.end_month && e.end_day) ? fmtYMD(e.end_year, e.end_month, e.end_day) : '' };
  }
  function fuzzyLabel(e) {
    var kind = e.fuzzy_kind || 'custom';
    var y = e.fuzzy_year != null ? parseInt(e.fuzzy_year, 10) : null;
    if (kind === 'year') return y ? (y + '年') : '';
    if (kind === 'season') return (y ? y + '年 ' : '') + (SEASON_LABELS[e.fuzzy_season] || '');
    if (kind === 'month_part') return (y ? y + '年' : '') + (e.fuzzy_month ? parseInt(e.fuzzy_month, 10) + '月 ' : '') + (PART_LABELS[e.fuzzy_part] || '');
    if (kind === 'approx') return (y ? y + '年 · ' : '') + '大约：' + trim(e.fuzzy_text || '');
    return trim(e.fuzzy_text || '');
  }
  function formatEntryLabel(e) {
    if (e.time_type === 'point') {
      var sp = startValue(e);
      if (sp.p === 'year') return parseInt(e.time_year, 10) + '年';
      if (sp.p === 'month') return parseInt(e.time_year, 10) + '年' + parseInt(e.time_month, 10) + '月';
      return (e.time_year && e.time_month && e.time_day) ? fmtCN(parseInt(e.time_year, 10), parseInt(e.time_month, 10), parseInt(e.time_day, 10)) : (sp.v || '时间未知');
    }
    if (e.time_type === 'range' || e.time_type === 'ongoing') {
      var start = startValue(e);
      var startLabel = start.p === 'year' ? (start.v + '年') : (start.p === 'month' ? start.v.replace('-', '年') + '月' : (start.v ? fmtCN(parseInt(start.v.slice(0, 4), 10), parseInt(start.v.slice(5, 7), 10), parseInt(start.v.slice(8, 10), 10)) : '时间未知'));
      if (e.time_type === 'ongoing') return startLabel + ' — 至今';
      var end = endValue(e);
      var endLabel = end.p === 'year' ? (end.v + '年') : (end.p === 'month' ? end.v.replace('-', '年') + '月' : (end.v ? fmtCN(parseInt(end.v.slice(0, 4), 10), parseInt(end.v.slice(5, 7), 10), parseInt(end.v.slice(8, 10), 10)) : '时间未知'));
      return startLabel + ' — ' + endLabel;
    }
    return fuzzyLabel(e);
  }
  function entrySortKey(e) {
    if (window.LifeCal && LifeCal.entrySpan) {
      var sp = LifeCal.entrySpan(e);
      if (sp && sp.start) return sp.start;
    }
    var s = startValue(e); return s.v || '9999-99-99';
  }
  function buildExportRows(entries) {
    var list = (entries || []).filter(function (e) { return e && e.entry_type === 'event'; });
    list.sort(function (a, b) {
      var ka = entrySortKey(a), kb = entrySortKey(b);
      if (ka !== kb) return ka < kb ? -1 : 1;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
    var rows = [EXPORT_HEADERS.slice()];
    list.forEach(function (e) {
      var st = startValue(e), en = endValue(e);
      rows.push([
        formatEntryLabel(e),
        st.v || '', en.v || '',
        (e.time_type === 'fuzzy') ? fuzzyLabel(e) : '',
        e.title || '',
        TYPE_LABELS[e.time_type || 'point'] || '时间点',
        (e.time_type === 'fuzzy') ? '模糊' : (PREC_LABELS[st.p] || ''),
        (e.time_type === 'range') ? (PREC_LABELS[en.p] || '') : '',
        e.content || ''
      ]);
    });
    return rows;
  }

  /* ---------------- 导入到本机数据库 ---------------- */
  async function importEvents(events, mode) {
    var self = await VoiceDB.getSelfPersona();
    if (!self) self = await VoiceDB.ensureSelfPersona();
    if (!self) throw new Error('我的分身不存在');
    var deleted = 0;
    if (mode === 'overwrite') {
      if (typeof VoiceDB.clearLifeEventsForPersona === 'function') {
        deleted = await VoiceDB.clearLifeEventsForPersona(self.id);
      } else {
        var all = await VoiceDB.listOwnedLifeEntries(self.id);
        var evs = (all || []).filter(function (e) { return e.entry_type === 'event'; });
        for (var i = 0; i < evs.length; i++) { try { await VoiceDB.deleteLifeEntry(evs[i].id); deleted++; } catch (e) {} }
      }
    }
    var imported = 0, failed = 0, errors = [];
    for (var j = 0; j < (events || []).length; j++) {
      var ev = events[j] || {};
      var payload = Object.assign({}, ev, {
        owner_persona_id: self.id,
        entry_type: 'event',
        visibility: 'private',
        is_shared: 0,
        repeat_yearly: false,
        media_urls: [],
        tags: [],
        sub_events: []
      });
      try {
        await VoiceDB.saveLifeEntry(payload);
        imported++;
      } catch (err) {
        failed++;
        if (errors.length < 5) errors.push('第 ' + (j + 1) + ' 条：' + ((err && err.message) || err));
      }
    }
    try { document.dispatchEvent(new CustomEvent('vm2-data-changed', { detail: { type: 'life-excel-import', scope: 'self', imported: imported, deleted: deleted } })); } catch (e) {}
    try { if (window.LifeModule && typeof LifeModule.refresh === 'function') await LifeModule.refresh(); } catch (e) {}
    return { imported: imported, failed: failed, deleted: deleted, errors: errors };
  }
  async function getExportEntries() {
    var self = await VoiceDB.getSelfPersona();
    if (!self) return [];
    var rows = await VoiceDB.listOwnedLifeEntries(self.id);
    return (rows || []).filter(function (e) { return e.entry_type === 'event'; });
  }
  async function exportRows() {
    return buildExportRows(await getExportEntries());
  }

  window.LifeExcel = {
    EXPORT_HEADERS: EXPORT_HEADERS,
    normalizeText: normalizeText,
    scanDateTokens: scanDateTokens,
    parseTimeCell: parseTimeCell,
    parseFuzzyCell: parseFuzzyCell,
    splitEventText: splitEventText,
    parseRows: parseRows,
    buildExportRows: buildExportRows,
    formatEntryLabel: formatEntryLabel,
    importEvents: importEvents,
    exportRows: exportRows,
    getExportEntries: getExportEntries
  };
})();
