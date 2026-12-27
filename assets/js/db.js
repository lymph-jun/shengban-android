/* 声伴 VoiceMate · v2 数据层（IndexedDB，P0）
 * 物理删除；约束校验（授权/私有/有效枚举）；无 API Key/Token/录音/keystore。
 * 对外：window.VoiceDB
 */
(function () {
  'use strict';
  if (window.VoiceDB) return;
  var C = window.VoiceConst;
  if (!C) throw new Error('VoiceConst missing');

  var dbPromise = null;

  function nowISO() { return new Date().toISOString(); }
  function todayStr() { var d = new Date(); var p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function uid(prefix) { return (prefix || 'id_') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function isYMD(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
  function cleanTags(v) {
    if (Array.isArray(v)) return v.filter(function (x) { return typeof x === 'string' && x.trim(); }).map(function (x) { return x.trim().slice(0, 16); }).slice(0, 8);
    if (typeof v === 'string') {
      try { var a = JSON.parse(v); if (Array.isArray(a)) return cleanTags(a); } catch (e) {}
    }
    return [];
  }
  function cleanMedia(v) {
    if (Array.isArray(v)) return v.filter(function (x) { return typeof x === 'string' && /^data:image\//.test(x) && x.length < 500000; }).slice(0, 2);
    if (typeof v === 'string') { try { var a = JSON.parse(v); if (Array.isArray(a)) return cleanMedia(a); } catch (e) {} }
    return [];
  }

  /* ---------------- 时间类型（v4：时间点 / 时间段 / 模糊时间） ---------------- */
  function toInt(v) { var n = parseInt(v, 10); return isFinite(n) ? n : null; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function validYear(y) { return y >= 1000 && y <= 9999; }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function checkYMD(y, m, d) {
    y = toInt(y); m = toInt(m); d = toInt(d);
    if (!validYear(y) || !(m >= 1 && m <= 12) || !(d >= 1)) return null;
    if (d > daysInMonth(y, m)) return null;
    return { y: y, m: m, d: d };
  }
  function fmtYMD3(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  function parseYMDStrict(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    return checkYMD(+m[1], +m[2], +m[3]);
  }
  function parseJsonArray(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') { try { var a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch (e) {} }
    return [];
  }
  function emptyTimeFields() {
    return {
      time_type: 'point', time_precision: 'day', time_year: null, time_month: null, time_day: null,
      start_precision: null, start_year: null, start_month: null, start_day: null,
      end_precision: null, end_year: null, end_month: null, end_day: null,
      fuzzy_kind: null, fuzzy_year: null, fuzzy_season: null, fuzzy_month: null, fuzzy_part: null, fuzzy_text: null
    };
  }
  function clearRangeAndFuzzy(out) {
    out.start_precision = null; out.start_year = null; out.start_month = null; out.start_day = null;
    out.end_precision = null; out.end_year = null; out.end_month = null; out.end_day = null;
    out.fuzzy_kind = null; out.fuzzy_year = null; out.fuzzy_season = null;
    out.fuzzy_month = null; out.fuzzy_part = null; out.fuzzy_text = null;
  }
  function normalizeEventTime(e) {
    e = e || {};
    var tt = ['point', 'range', 'ongoing', 'fuzzy'].indexOf(e.time_type) >= 0 ? e.time_type : 'point';
    var out = emptyTimeFields();
    out.time_type = tt;
    var baseP = parseYMDStrict(e.occurred_at);
    if (tt === 'point') {
      var precision = ['year', 'month', 'day'].indexOf(e.time_precision) >= 0 ? e.time_precision : 'day';
      out.time_precision = precision;
      if (precision === 'day') {
        var p = baseP;
        if (!p) p = checkYMD(e.time_year, e.time_month, e.time_day);
        if (!p) throw new Error('请选择有效的发生日期');
        out.time_year = p.y; out.time_month = p.m; out.time_day = p.d;
        out.occurred_at = fmtYMD3(p.y, p.m, p.d);
      } else if (precision === 'month') {
        var y = toInt(e.time_year); var m = toInt(e.time_month);
        if (!validYear(y) && baseP) { y = baseP.y; m = baseP.m; }
        if (!validYear(y) || !(m >= 1 && m <= 12)) throw new Error('请选择有效的发生年月');
        out.time_year = y; out.time_month = m; out.time_day = null;
        out.occurred_at = null;
      } else {
        var y2 = toInt(e.time_year);
        if (!validYear(y2) && baseP) y2 = baseP.y;
        if (!validYear(y2)) throw new Error('请选择有效的发生年份');
        out.time_year = y2; out.time_month = null; out.time_day = null;
        out.occurred_at = null;
      }
      clearRangeAndFuzzy(out);
      return out;
    }
    function endpoint(prefix, label) {
      var pr = ['year', 'month', 'day'].indexOf(e[prefix + '_precision']) >= 0 ? e[prefix + '_precision'] : 'day';
      var y = toInt(e[prefix + '_year']); var m = toInt(e[prefix + '_month']); var d = toInt(e[prefix + '_day']);
      if (pr === 'year') {
        if (!validYear(y)) throw new Error('请选择有效的时间段' + label + '年份');
        return { precision: 'year', y: y, m: null, d: null };
      }
      if (pr === 'month') {
        if (!validYear(y) || !(m >= 1 && m <= 12)) throw new Error('请选择有效的时间段' + label + '年月');
        return { precision: 'month', y: y, m: m, d: null };
      }
      var p = checkYMD(y, m, d);
      if (!p) throw new Error('请选择有效的时间段' + label + '日期');
      return { precision: 'day', y: p.y, m: p.m, d: p.d };
    }
    if (tt === 'ongoing') {
      out.time_precision = null; out.time_year = null; out.time_month = null; out.time_day = null;
      clearRangeAndFuzzy(out);
      var stO = endpoint('start', '开始');
      out.start_precision = stO.precision; out.start_year = stO.y; out.start_month = stO.m; out.start_day = stO.d;
      out.end_precision = null; out.end_year = null; out.end_month = null; out.end_day = null;
      out.occurred_at = stO.precision === 'day' ? fmtYMD3(stO.y, stO.m, stO.d) : null;
      return out;
    }
    if (tt === 'range') {
      out.time_precision = null; out.time_year = null; out.time_month = null; out.time_day = null;
      var st = endpoint('start', '开始');
      var en = endpoint('end', '结束');
      function lower(ep) {
        if (ep.precision === 'year') return Date.UTC(ep.y, 0, 1);
        if (ep.precision === 'month') return Date.UTC(ep.y, ep.m - 1, 1);
        return Date.UTC(ep.y, ep.m - 1, ep.d);
      }
      function upper(ep) {
        if (ep.precision === 'year') return Date.UTC(ep.y, 11, 31);
        if (ep.precision === 'month') return Date.UTC(ep.y, ep.m, 0);
        return Date.UTC(ep.y, ep.m - 1, ep.d);
      }
      if (upper(en) < lower(st)) throw new Error('时间段结束不能早于开始');
      out.start_precision = st.precision; out.start_year = st.y; out.start_month = st.m; out.start_day = st.d;
      out.end_precision = en.precision; out.end_year = en.y; out.end_month = en.m; out.end_day = en.d;
      out.occurred_at = st.precision === 'day' ? fmtYMD3(st.y, st.m, st.d) : null;
      // range 与 fuzzy 字段互斥
      out.fuzzy_kind = null; out.fuzzy_year = null; out.fuzzy_season = null;
      out.fuzzy_month = null; out.fuzzy_part = null; out.fuzzy_text = null;
      return out;
    }
    // fuzzy
    var kind = ['year', 'season', 'month_part', 'approx', 'custom'].indexOf(e.fuzzy_kind) >= 0 ? e.fuzzy_kind : 'custom';
    var fy = toInt(e.fuzzy_year);
    if (fy !== null && !validYear(fy)) throw new Error('请选择有效的年份');
    var season = null, fmonth = null, part = null, text = null;
    if (kind === 'year') {
      if (fy === null) throw new Error('请填写模糊时间的年份');
    } else if (kind === 'season') {
      if (fy === null) throw new Error('请填写模糊时间的年份');
      if (['spring', 'summer', 'autumn', 'winter'].indexOf(e.fuzzy_season) < 0) throw new Error('请选择模糊时间的季节');
      season = e.fuzzy_season;
    } else if (kind === 'month_part') {
      if (fy === null) throw new Error('请填写模糊时间的年份');
      fmonth = toInt(e.fuzzy_month);
      if (!(fmonth >= 1 && fmonth <= 12)) throw new Error('请选择模糊时间的月份');
      if (['early', 'mid', 'late'].indexOf(e.fuzzy_part) < 0) throw new Error('请选择模糊时间的上中下旬');
      part = e.fuzzy_part;
    } else {
      text = String(e.fuzzy_text == null ? '' : e.fuzzy_text).trim().slice(0, 120);
      if (!text) throw new Error('请填写模糊时间描述');
    }
    out.time_type = 'fuzzy';
    out.time_precision = 'fuzzy';
    out.time_year = null; out.time_month = null; out.time_day = null;
    out.start_precision = null; out.start_year = null; out.start_month = null; out.start_day = null;
    out.end_precision = null; out.end_year = null; out.end_month = null; out.end_day = null;
    out.fuzzy_kind = kind; out.fuzzy_year = fy; out.fuzzy_season = season;
    out.fuzzy_month = fmonth; out.fuzzy_part = part; out.fuzzy_text = text;
    out.occurred_at = null;
    return out;
  }
  function normalizeSubEvent(s, depth) {
    if (!s || typeof s !== 'object') throw new Error('内部事件无效');
    var title = String(s.title == null ? '' : s.title).trim().slice(0, 60);
    if (!title) throw new Error('请填写内部事件标题');
    var spec = normalizeEventTime(s);
    var rec = {
      id: typeof s.id === 'string' && s.id ? s.id : uid('s_'),
      title: title,
      content: String(s.content == null ? '' : s.content).slice(0, 1000),
      time_type: spec.time_type,
      time_precision: spec.time_precision,
      time_year: spec.time_year, time_month: spec.time_month, time_day: spec.time_day,
      occurred_at: spec.occurred_at || null,
      start_precision: spec.start_precision, start_year: spec.start_year, start_month: spec.start_month, start_day: spec.start_day,
      end_precision: spec.end_precision, end_year: spec.end_year, end_month: spec.end_month, end_day: spec.end_day,
      fuzzy_kind: spec.fuzzy_kind, fuzzy_year: spec.fuzzy_year, fuzzy_season: spec.fuzzy_season,
      fuzzy_month: spec.fuzzy_month, fuzzy_part: spec.fuzzy_part, fuzzy_text: spec.fuzzy_text,
      children: []
    };
    var kids = parseJsonArray(s.children);
    if (depth < 2 && kids.length) rec.children = kids.slice(0, 20).map(function (k) { return normalizeSubEvent(k, depth + 1); });
    return rec;
  }
  function migrateLifeEntryRecord(r) {
    if (!r || typeof r !== 'object') return r;
    var out = Object.assign({}, r);
    var type = out.entry_type;
    var tt = (type === 'countdown' || type === 'elapsed') ? 'point' : (['point', 'range', 'ongoing', 'fuzzy'].indexOf(out.time_type) >= 0 ? out.time_type : 'point');
    var defaults = emptyTimeFields();
    Object.keys(defaults).forEach(function (k) { if (out[k] === undefined) out[k] = defaults[k]; });
    out.time_type = tt;
    var base = type === 'countdown' ? out.target_date : out.occurred_at;
    var p = parseYMDStrict(base);
    if (tt === 'point') {
      var pr = ['year', 'month', 'day'].indexOf(out.time_precision) >= 0 ? out.time_precision : 'day';
      out.time_precision = pr;
      if (p) {
        if (out.time_year === null || out.time_year === undefined) out.time_year = p.y;
        if (out.time_month === null || out.time_month === undefined) out.time_month = p.m;
        if (out.time_day === null || out.time_day === undefined) out.time_day = p.d;
      }
      // 旧记录一律视为精确到日的时间点
      if (!out.time_precision && p) out.time_precision = 'day';
      clearRangeAndFuzzy(out);
    } else if (tt === 'range') {
      out.time_precision = null;
      out.time_year = null; out.time_month = null; out.time_day = null;
      out.fuzzy_kind = null; out.fuzzy_year = null; out.fuzzy_season = null;
      out.fuzzy_month = null; out.fuzzy_part = null; out.fuzzy_text = null;
    } else if (tt === 'ongoing') {
      out.time_precision = null;
      out.time_year = null; out.time_month = null; out.time_day = null;
      out.fuzzy_kind = null; out.fuzzy_year = null; out.fuzzy_season = null;
      out.fuzzy_month = null; out.fuzzy_part = null; out.fuzzy_text = null;
      out.end_precision = null; out.end_year = null; out.end_month = null; out.end_day = null;
    } else {
      out.time_precision = 'fuzzy';
      out.time_year = null; out.time_month = null; out.time_day = null;
      clearRangeAndFuzzy(out);
      out.fuzzy_kind = (['year', 'season', 'month_part', 'approx', 'custom'].indexOf(r.fuzzy_kind) >= 0) ? r.fuzzy_kind : 'custom';
      out.fuzzy_year = r.fuzzy_year === undefined ? null : r.fuzzy_year;
      out.fuzzy_season = r.fuzzy_season === undefined ? null : r.fuzzy_season;
      out.fuzzy_month = r.fuzzy_month === undefined ? null : r.fuzzy_month;
      out.fuzzy_part = r.fuzzy_part === undefined ? null : r.fuzzy_part;
      out.fuzzy_text = r.fuzzy_text === undefined ? null : r.fuzzy_text;
    }
    if (typeof out.sub_events === 'string') {
      // 保留原 JSON 字符串
    } else if (Array.isArray(out.sub_events)) {
      out.sub_events = JSON.stringify(out.sub_events);
    } else {
      out.sub_events = '[]';
    }
    return out;
  }

  /* ---------------- 打开/升级数据库 ---------------- */
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('当前环境不支持本地数据库 IndexedDB')); return; }
      var req;
      try { req = indexedDB.open(C.DB_NAME, C.DB_VERSION); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function (evUp) {
        var db = req.result;
        function mk(name, keyPath) {
          if (!db.objectStoreNames.contains(name)) return db.createObjectStore(name, { keyPath: keyPath });
          return null;
        }
        var s;
        s = mk('persona', 'id');
        if (s) {
          s.createIndex('user_id', 'user_id', { unique: false });
          s.createIndex('kind', 'kind', { unique: false });
          s.createIndex('user_kind', ['user_id', 'kind'], { unique: false });
        }
        s = mk('life_entry', 'id');
        if (s) {
          s.createIndex('owner_persona_id', 'owner_persona_id', { unique: false });
          s.createIndex('entry_type', 'entry_type', { unique: false });
          s.createIndex('occurred_at', 'occurred_at', { unique: false });
          s.createIndex('target_date', 'target_date', { unique: false });
          s.createIndex('converted_from', 'converted_from', { unique: false });
        }
        s = mk('memory_item', 'id');
        if (s) {
          s.createIndex('owner_persona_id', 'owner_persona_id', { unique: false });
          s.createIndex('occurred_at', 'occurred_at', { unique: false });
          s.createIndex('importance', 'importance', { unique: false });
          s.createIndex('source', 'source', { unique: false });
        }
        s = mk('entry_persona_link', 'id');
        if (s) {
          s.createIndex('target', ['target_type', 'target_id'], { unique: false });
          s.createIndex('persona_id', 'persona_id', { unique: false });
          s.createIndex('unique_link', ['target_type', 'target_id', 'persona_id'], { unique: true });
        }
        s = mk('voice_profile', 'id');
        if (s) {
          s.createIndex('persona_id', 'persona_id', { unique: false });
          s.createIndex('status', 'status', { unique: false });
        }
        mk('persona_profile', 'persona_id');
        s = mk('injection_log', 'id');
        if (s) {
          s.createIndex('persona_id', 'persona_id', { unique: false });
          s.createIndex('created_at', 'created_at', { unique: false });
        }
        s = mk('deletion_log', 'id');
        if (s) {
          s.createIndex('scope', 'scope', { unique: false });
          s.createIndex('deleted_at', 'deleted_at', { unique: false });
        }
        s = mk('extraction_pending', 'id');       // 待确认抽取队列（P3 使用；删除/清空必须一并物理删除）
        if (s) {
          s.createIndex('owner_persona_id', 'owner_persona_id', { unique: false });
          s.createIndex('created_at', 'created_at', { unique: false });
        }
        mk('meta', 'key');
        s = mk('chat_message', 'id');
        if (s) {
          s.createIndex('target_persona_id', 'target_persona_id', { unique: false });
          s.createIndex('ts', 'ts', { unique: false });
        }
        s = mk('recycle_snapshot', 'id');
        if (s) {
          s.createIndex('deleted_at', 'deleted_at', { unique: false });
          s.createIndex('scope', 'scope', { unique: false });
          s.createIndex('batch_id', 'batch_id', { unique: false });
        }
        // v3 → v4：旧时间表记录补齐时间类型字段（不改动原有日期字段，不丢数据）
        if (evUp.oldVersion > 0 && evUp.oldVersion < 4) {
          try {
            var upTx = req.transaction;
            if (upTx && db.objectStoreNames.contains('life_entry')) {
              var lifeStore = upTx.objectStore('life_entry');
              var cursorReq = lifeStore.openCursor();
              cursorReq.onsuccess = function (ev) {
                var cursor = ev.target.result;
                if (!cursor) return;
                try { cursor.update(migrateLifeEntryRecord(cursor.value)); } catch (err) {}
                cursor.continue();
              };
            }
          } catch (e) {}
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { dbPromise = null; reject(req.error || new Error('无法打开本地数据库')); };
      req.onblocked = function () { /* 另一个旧连接占用；等待升级完成后即可 */ };
    });
    return dbPromise;
  }

  /* ---------------- 事务与请求封装 ---------------- */
  function reqP(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('数据库请求失败')); };
    });
  }
  function withTx(stores, mode, work) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx;
        try { tx = db.transaction(stores, mode); } catch (e) { reject(e); return; }
        var settled = false, result;
        tx.oncomplete = function () { if (!settled) { settled = true; resolve(result); } };
        tx.onerror = function () { if (!settled) { settled = true; reject(tx.error || new Error('数据库事务失败')); } };
        tx.onabort = function () { if (!settled) { settled = true; reject(tx.error || new Error('数据库事务已回滚')); } };
        Promise.resolve().then(function () { return work(tx); }).then(function (r) { result = r; }, function (err) {
          if (!settled) { settled = true; try { tx.abort(); } catch (e) {} reject(err); }
        });
      });
    });
  }
  function tStore(tx, name) { return tx.objectStore(name); }
  function tGet(tx, store, key) { return reqP(tStore(tx, store).get(key)); }
  function tGetAll(tx, store) { return reqP(tStore(tx, store).getAll()); }
  function tGetIdx(tx, store, idx, query) { return reqP(tStore(tx, store).index(idx).getAll(query)); }
  function tPut(tx, store, value) { return reqP(tStore(tx, store).put(value)); }
  function tDel(tx, store, key) { return reqP(tStore(tx, store).delete(key)); }
  async function tDelByIndex(tx, store, idx, query) {
    var rows = await tGetIdx(tx, store, idx, query);
    var keyPath = tStore(tx, store).keyPath;
    for (var i = 0; i < rows.length; i++) await tDel(tx, store, rows[i][keyPath]);
    return rows;
  }

  /* ---------------- meta / preferences ---------------- */
  async function getMeta(key) {
    var txDb = await openDB();
    return new Promise(function (resolve, reject) {
      var tx = txDb.transaction(['meta'], 'readonly');
      var r = tx.objectStore('meta').get(key);
      r.onsuccess = function () { resolve(r.result ? r.result.value : null); };
      r.onerror = function () { reject(r.error || new Error('读取失败')); };
    });
  }
  async function setMeta(key, value) {
    return withTx(['meta'], 'readwrite', function (tx) { return tPut(tx, 'meta', { key: key, value: value }); });
  }
  async function getPreferences() {
    var v = await getMeta('preferences');
    return (v && typeof v === 'object') ? v : {};
  }
  async function setPreferences(patch) {
    var cur = await getPreferences();
    var next = Object.assign({}, cur, patch || {});
    await setMeta('preferences', next);
    return next;
  }
  async function getUserId() {
    var prefs = await getPreferences();
    if (prefs.user_id) return prefs.user_id;
    var uidv = uid('u_');
    await setPreferences({ user_id: uidv });
    return uidv;
  }

  /* ---------------- persona ---------------- */
  async function listPersonas() {
    return withTx(['persona'], 'readonly', function (tx) { return tGetAll(tx, 'persona'); });
  }
  async function getPersona(id) {
    if (!id) return null;
    return withTx(['persona'], 'readonly', function (tx) { return tGet(tx, 'persona', id); });
  }
  async function ensureSelfPersona() {
    var userId = await getUserId();
    var selfId = 'self_' + userId;
    return withTx(['persona', 'persona_profile'], 'readwrite', async function (tx) {
      var existing = await tGet(tx, 'persona', selfId);
      if (!existing) {
        var all = await tGetAll(tx, 'persona');
        existing = all.filter(function (p) { return p.kind === 'self'; })[0] || null;
      }
      if (!existing) {
        var now = nowISO();
        existing = {
          id: selfId, user_id: userId, kind: 'self', display_name: '我', relation: '',
          avatar_url: '', is_public: 0, consent_confirmed: 1,
          consent_at: now, consent_text_ver: C.SELF_CONSENT_TEXT_VER,
          created_at: now, updated_at: now
        };
        await tPut(tx, 'persona', existing);
      }
      var profile = await tGet(tx, 'persona_profile', existing.id);
      if (!profile) {
        profile = { persona_id: existing.id, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, life_expectancy: null, updated_at: nowISO() };
        await tPut(tx, 'persona_profile', profile);
      }
      return existing;
    });
  }
  async function getSelfPersona() {
    var all = await listPersonas();
    return all.filter(function (p) { return p.kind === 'self'; })[0] || null;
  }
  function validatePersona(p) {
    if (!p || typeof p !== 'object') throw new Error('人物信息无效');
    if (['self', 'other_ai', 'other_real'].indexOf(p.kind) < 0) throw new Error('人物类型无效');
    if (!String(p.display_name || '').trim()) throw new Error('请填写人物名称');
    if (p.kind !== 'self') {
      if (p.consent_confirmed !== 1 && p.consent_confirmed !== true) throw new Error('涉及他人信息，必须先勾选授权确认');
      if (!p.consent_at || !String(p.consent_text_ver || '').trim()) throw new Error('缺少授权留痕信息（时间/文本版本）');
    }
  }
  async function savePersona(p) {
    if (!p) throw new Error('人物信息无效');
    var userId = await getUserId();
    var kind = ['self', 'other_ai', 'other_real'].indexOf(p.kind) >= 0 ? p.kind : 'other_ai';
    if (kind === 'self') throw new Error('我的分身固定创建，不能在此新增');
    var now = nowISO();
    var rec = {
      id: p.id || uid('p_'),
      user_id: userId,
      kind: kind,
      display_name: String(p.display_name || '').trim().slice(0, 24),
      relation: String(p.relation || '').trim().slice(0, 20),
      avatar_url: typeof p.avatar_url === 'string' && /^data:image\//.test(p.avatar_url) && p.avatar_url.length < 200000 ? p.avatar_url : '',
      is_public: 0,
      consent_confirmed: (p.consent_confirmed === 1 || p.consent_confirmed === true) ? 1 : 0,
      consent_at: p.consent_at || null,
      consent_text_ver: p.consent_text_ver || null,
      created_at: p.created_at || now,
      updated_at: now
    };
    validatePersona(rec);
    return withTx(['persona', 'persona_profile'], 'readwrite', async function (tx) {
      var prev = p.id ? await tGet(tx, 'persona', p.id) : null;
      if (prev) {
        if (prev.kind === 'self') throw new Error('不能修改我的分身类型');
        rec.created_at = prev.created_at || rec.created_at;
        rec.user_id = prev.user_id || rec.user_id;
        // 若之前已授权、本次仍然授权但未传新留痕，沿用旧留痕
        if (rec.consent_confirmed === 1 && !p.consent_at && prev.consent_confirmed === 1) {
          rec.consent_at = prev.consent_at || rec.consent_at;
          rec.consent_text_ver = prev.consent_text_ver || rec.consent_text_ver;
          validatePersona(rec);
        }
      }
      if (!rec.consent_confirmed) throw new Error('涉及他人信息，必须先勾选授权确认');
      await tPut(tx, 'persona', rec);
      var prof = await tGet(tx, 'persona_profile', rec.id);
      if (!prof) await tPut(tx, 'persona_profile', { persona_id: rec.id, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, life_expectancy: null, updated_at: now });
      return rec;
    });
  }
  /* 仅更新人物头像，其它字段原样保留 */
  async function setPersonaAvatar(personaId, url) {
    url = String(url || '');
    if (url && !(/^data:image\//.test(url) && url.length < 200000)) throw new Error('头像图片无效或过大');
    return withTx(['persona'], 'readwrite', async function (tx) {
      var p = await tGet(tx, 'persona', personaId);
      if (!p) throw new Error('人物不存在');
      if (p.kind === 'self') throw new Error('仅支持为他人设置头像');
      if (p.consent_confirmed !== 1) throw new Error('授权已撤销，不能修改头像');
      p.avatar_url = url;
      p.updated_at = nowISO();
      await tPut(tx, 'persona', p);
      return p;
    });
  }
  async function revokeConsent(personaId) {
    var now = nowISO();
    return withTx(['persona'], 'readwrite', async function (tx) {
      var p = await tGet(tx, 'persona', personaId);
      if (!p) throw new Error('人物不存在');
      if (p.kind === 'self') throw new Error('我的分身无需授权撤销');
      p.consent_confirmed = 0;
      p.updated_at = now;
      await tPut(tx, 'persona', p);
      return p;
    });
  }
  async function getPersonaProfile(personaId) {
    var p = await withTx(['persona_profile'], 'readonly', function (tx) { return tGet(tx, 'persona_profile', personaId); });
    return p || { persona_id: personaId, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, life_expectancy: null, updated_at: null };
  }
  async function savePersonaProfile(personaId, patch) {
    patch = patch || {};
    return withTx(['persona_profile', 'persona'], 'readwrite', async function (tx) {
      var persona = await tGet(tx, 'persona', personaId);
      if (!persona) throw new Error('人物不存在');
      var cur = await tGet(tx, 'persona_profile', personaId) || { persona_id: personaId, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, life_expectancy: null };
      var exp = null;
      if (patch.life_expectancy !== undefined) {
        var expNum = parseInt(patch.life_expectancy, 10);
        exp = (expNum >= 1 && expNum <= 150) ? expNum : null;
      } else {
        var curExp = parseInt(cur.life_expectancy, 10);
        exp = (curExp >= 1 && curExp <= 150) ? curExp : null;
      }
      var next = {
        persona_id: personaId,
        style_notes: patch.style_notes !== undefined ? String(patch.style_notes || '').slice(0, 500) : String(cur.style_notes || ''),
        catchphrases: patch.catchphrases !== undefined ? String(patch.catchphrases || '').slice(0, 500) : String(cur.catchphrases || ''),
        values_notes: patch.values_notes !== undefined ? String(patch.values_notes || '').slice(0, 500) : String(cur.values_notes || ''),
        birth_date: patch.birth_date !== undefined ? (isYMD(patch.birth_date) ? patch.birth_date : null) : (cur.birth_date || null),
        life_expectancy: exp,
        updated_at: nowISO()
      };
      // 独立人设：undefined 表示尚未用新编辑器保存过（沿用旧字段），'' 表示用户留空
      if (patch.persona_text !== undefined) next.persona_text = String(patch.persona_text || '').slice(0, 4000);
      else if (cur.persona_text !== undefined) next.persona_text = cur.persona_text;
      await tPut(tx, 'persona_profile', next);
      return next;
    });
  }

  /* ---------------- life_entry ---------------- */
  function normalizeLifeEntry(e, userId, now) {
    if (!e) throw new Error('记录无效');
    var type = e.entry_type;
    if (['countdown', 'elapsed', 'event'].indexOf(type) < 0) throw new Error('记录类型无效');
    var title = String(e.title == null ? '' : e.title).trim().slice(0, 60);
    if (!title) throw new Error('请填写标题');
    if (!e.owner_persona_id) throw new Error('缺少归属人物');
    var occurred = null, target = null;
    var time = null;
    var calendarType = 'solar';
    var lunarMonth = null, lunarDay = null, lunarLeap = 0;
    if (type === 'countdown') {
      calendarType = e.calendar_type === 'lunar' ? 'lunar' : 'solar';
      var tp = parseYMDStrict(e.target_date);
      if (!tp) throw new Error('请选择有效的目标日期');
      target = fmtYMD3(tp.y, tp.m, tp.d);
      if (calendarType === 'lunar') {
        lunarMonth = parseInt(e.lunar_month, 10); lunarDay = parseInt(e.lunar_day, 10);
        if (!(lunarMonth >= 1 && lunarMonth <= 12)) throw new Error('请选择有效的农历月份');
        if (!(lunarDay >= 1 && lunarDay <= 30)) throw new Error('请选择有效的农历日期');
        lunarLeap = e.lunar_is_leap ? 1 : 0;
      }
      time = emptyTimeFields();
      time.time_type = 'point'; time.time_precision = 'day';
      time.time_year = tp.y; time.time_month = tp.m; time.time_day = tp.d;
      time.occurred_at = null;
    } else if (type === 'elapsed') {
      var ep = parseYMDStrict(e.occurred_at);
      if (!ep) throw new Error('请选择有效的起点日期');
      occurred = fmtYMD3(ep.y, ep.m, ep.d);
      time = emptyTimeFields();
      time.time_type = 'point'; time.time_precision = 'day';
      time.time_year = ep.y; time.time_month = ep.m; time.time_day = ep.d;
      time.occurred_at = occurred;
    } else {
      time = normalizeEventTime(e);
      occurred = time.occurred_at || null;
      target = null;
    }
    var repeat = type === 'elapsed' ? 0 : (e.repeat_yearly ? 1 : 0);
    if (type === 'event' && repeat && !(time.time_type === 'point' && time.time_precision === 'day')) repeat = 0;
    var subEvents = [];
    if (type === 'event') {
      var rawSubs = parseJsonArray(e.sub_events).slice(0, 30);
      subEvents = rawSubs.map(function (s) { return normalizeSubEvent(s, 0); });
    }
    return {
      id: typeof e.id === 'string' && e.id ? e.id : uid('l_'),
      user_id: userId,
      owner_persona_id: e.owner_persona_id,
      entry_type: type,
      title: title,
      content: String(e.content == null ? '' : e.content).slice(0, 4000),
      occurred_at: occurred,
      target_date: target,
      calendar_type: calendarType,
      lunar_month: lunarMonth,
      lunar_day: lunarDay,
      lunar_is_leap: lunarLeap,
      repeat_yearly: repeat,
      media_urls: JSON.stringify(cleanMedia(e.media_urls)),
      emotion: String(e.emotion == null ? '' : e.emotion).trim().slice(0, 16),
      tags: JSON.stringify(cleanTags(e.tags)),
      visibility: 'private',
      converted_from: typeof e.converted_from === 'string' && e.converted_from ? e.converted_from : null,
      is_shared: e.is_shared ? 1 : 0,
      detached_note: typeof e.detached_note === 'string' && e.detached_note.trim() ? e.detached_note.trim().slice(0, 200) : null,
      time_type: time.time_type,
      time_precision: time.time_precision,
      time_year: time.time_year,
      time_month: time.time_month,
      time_day: time.time_day,
      start_precision: time.start_precision,
      start_year: time.start_year,
      start_month: time.start_month,
      start_day: time.start_day,
      end_precision: time.end_precision,
      end_year: time.end_year,
      end_month: time.end_month,
      end_day: time.end_day,
      fuzzy_kind: time.fuzzy_kind,
      fuzzy_year: time.fuzzy_year,
      fuzzy_season: time.fuzzy_season,
      fuzzy_month: time.fuzzy_month,
      fuzzy_part: time.fuzzy_part,
      fuzzy_text: time.fuzzy_text,
      sub_events: JSON.stringify(subEvents),
      created_at: typeof e.created_at === 'string' && e.created_at ? e.created_at : now,
      updated_at: now
    };
  }
  async function saveLifeEntry(e) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(['life_entry', 'persona'], 'readwrite', async function (tx) {
      var persona = await tGet(tx, 'persona', e.owner_persona_id);
      if (!persona) throw new Error('归属人物不存在');
      if (e.owner_persona_id !== (await getSelfIdFromPersonas(tx)) && persona.kind !== 'self' && !persona.consent_confirmed) {
        // 其他人物未授权（或已撤销）：不允许再保存其数据
        throw new Error('该人物未授权或授权已撤销，不能保存记录');
      }
      var prev = e.id ? await tGet(tx, 'life_entry', e.id) : null;
      if (prev) {
        e.created_at = prev.created_at || e.created_at;
        if (e.is_shared === undefined) e.is_shared = prev.is_shared;
        if (e.detached_note === undefined) e.detached_note = prev.detached_note;
        // 老调用方只更新部分字段时，保留原有时间类型信息
        ['time_type', 'time_precision', 'time_year', 'time_month', 'time_day', 'start_precision', 'start_year', 'start_month', 'start_day', 'end_precision', 'end_year', 'end_month', 'end_day', 'fuzzy_kind', 'fuzzy_year', 'fuzzy_season', 'fuzzy_month', 'fuzzy_part', 'fuzzy_text', 'sub_events'].forEach(function (k) {
          if (e[k] === undefined && prev[k] !== undefined) e[k] = prev[k];
        });
      }
      var rec = normalizeLifeEntry(e, userId, now);
      await tPut(tx, 'life_entry', rec);
      return rec;
    });
  }
  async function getSelfIdFromPersonas(tx) {
    var all = await tGetAll(tx, 'persona');
    var self = all.filter(function (p) { return p.kind === 'self'; })[0];
    return self ? self.id : null;
  }
  async function listOwnedLifeEntries(personaId) {
    var rows = await withTx(['life_entry'], 'readonly', function (tx) { return tGetIdx(tx, 'life_entry', 'owner_persona_id', personaId); });
    return rows || [];
  }
  async function getLifeEntry(id) {
    return withTx(['life_entry'], 'readonly', function (tx) { return tGet(tx, 'life_entry', id); });
  }
  async function deleteLifeEntry(id) {
    var userId = await getUserId();
    return withTx(['life_entry', 'entry_persona_link', 'deletion_log'], 'readwrite', async function (tx) {
      var rec = await tGet(tx, 'life_entry', id);
      if (!rec) return false;
      var links = await tGetIdx(tx, 'entry_persona_link', 'target', ['life_entry', id]);
      for (var i = 0; i < links.length; i++) await tDel(tx, 'entry_persona_link', links[i].id);
      // converted_from 指向本记录的子记录：按 schema 置空（ON DELETE SET NULL）
      var children = await tGetIdx(tx, 'life_entry', 'converted_from', id);
      for (var j = 0; j < children.length; j++) {
        children[j].converted_from = null; children[j].updated_at = nowISO();
        await tPut(tx, 'life_entry', children[j]);
      }
      await tDel(tx, 'life_entry', id);
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'life_entry', target_id: id, deleted_at: nowISO() });
      return true;
    });
  }
  async function clearLifeEntriesForPersona(personaId) {
    var userId = await getUserId();
    return withTx(['life_entry', 'entry_persona_link', 'deletion_log'], 'readwrite', async function (tx) {
      var owned = await tGetIdx(tx, 'life_entry', 'owner_persona_id', personaId);
      var count = 0;
      for (var i = 0; i < owned.length; i++) {
        var e = owned[i];
        var links = await tGetIdx(tx, 'entry_persona_link', 'target', ['life_entry', e.id]);
        for (var j = 0; j < links.length; j++) await tDel(tx, 'entry_persona_link', links[j].id);
        await tDel(tx, 'life_entry', e.id);
        count++;
      }
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'life_entry', target_id: personaId, deleted_at: nowISO() });
      return count;
    });
  }

  /* ---------------- memory_item ---------------- */
  function normalizeMemory(m, userId, now) {
    if (!m) throw new Error('记忆无效');
    var content = String(m.content == null ? '' : m.content).replace(/\s+/g, ' ').trim().slice(0, 800);
    if (!content) throw new Error('请填写记忆内容');
    if (!isYMD(m.occurred_at)) throw new Error('请选择有效的日期');
    var importance = parseInt(m.importance, 10);
    if (!(importance >= 1 && importance <= 5)) importance = 3;
    var source = ['manual', 'extracted', 'imported'].indexOf(m.source) >= 0 ? m.source : 'manual';
    return {
      id: typeof m.id === 'string' && m.id ? m.id : uid('m_'),
      user_id: userId,
      owner_persona_id: m.owner_persona_id || null,
      content: content,
      occurred_at: m.occurred_at,
      importance: importance,
      source: source,
      embedding: null,
      visibility: 'private',
      is_shared: m.is_shared ? 1 : 0,
      detached_note: typeof m.detached_note === 'string' && m.detached_note.trim() ? m.detached_note.trim().slice(0, 200) : null,
      created_at: typeof m.created_at === 'string' && m.created_at ? m.created_at : now,
      updated_at: now
    };
  }
  async function saveMemoryItem(m) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(['memory_item', 'persona'], 'readwrite', async function (tx) {
      if (m.owner_persona_id) {
        var persona = await tGet(tx, 'persona', m.owner_persona_id);
        if (!persona) throw new Error('归属人物不存在');
        if (persona.kind !== 'self' && !persona.consent_confirmed) throw new Error('该人物未授权或授权已撤销，不能保存记忆');
      }
      var prev = m.id ? await tGet(tx, 'memory_item', m.id) : null;
      if (prev) {
        m.created_at = prev.created_at || m.created_at;
        if (m.source === undefined) m.source = prev.source;
        if (m.is_shared === undefined) m.is_shared = prev.is_shared;
        if (m.detached_note === undefined && !m.manual_detached_note) m.detached_note = prev.detached_note;
      }
      var rec = normalizeMemory(m, userId, now);
      await tPut(tx, 'memory_item', rec);
      return rec;
    });
  }
  async function listOwnedMemoryItems(personaId) {
    var rows = await withTx(['memory_item'], 'readonly', function (tx) { return tGetIdx(tx, 'memory_item', 'owner_persona_id', personaId); });
    return rows || [];
  }
  async function listUnassignedMemories() {
    var rows = await withTx(['memory_item'], 'readonly', function (tx) { return tGetAll(tx, 'memory_item'); });
    return (rows || []).filter(function (m) { return !m.owner_persona_id; });
  }
  async function deleteMemoryItem(id) {
    var userId = await getUserId();
    return withTx(['memory_item', 'entry_persona_link', 'deletion_log'], 'readwrite', async function (tx) {
      var rec = await tGet(tx, 'memory_item', id);
      if (!rec) return false;
      var links = await tGetIdx(tx, 'entry_persona_link', 'target', ['memory_item', id]);
      for (var i = 0; i < links.length; i++) await tDel(tx, 'entry_persona_link', links[i].id);
      await tDel(tx, 'memory_item', id);
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'memory_item', target_id: id, deleted_at: nowISO() });
      return true;
    });
  }
  async function assignMemoryOwner(memoryId, personaId) {
    return withTx(['memory_item', 'persona'], 'readwrite', async function (tx) {
      var mem = await tGet(tx, 'memory_item', memoryId);
      if (!mem) throw new Error('记忆不存在');
      if (!personaId) { mem.owner_persona_id = null; mem.updated_at = nowISO(); await tPut(tx, 'memory_item', mem); return mem; }
      var p = await tGet(tx, 'persona', personaId);
      if (!p) throw new Error('人物不存在');
      if (p.kind !== 'self' && !p.consent_confirmed) throw new Error('该人物未授权或授权已撤销，不能归属记忆');
      mem.owner_persona_id = personaId;
      mem.updated_at = nowISO();
      await tPut(tx, 'memory_item', mem);
      return mem;
    });
  }

  /* ---------------- 共同经历 links ---------------- */
  async function addSharedLink(targetType, targetId, otherPersonaId) {
    if (['life_entry', 'memory_item'].indexOf(targetType) < 0) throw new Error('关联类型无效');
    return withTx(['persona', 'life_entry', 'memory_item', 'entry_persona_link'], 'readwrite', async function (tx) {
      var self = (await tGetAll(tx, 'persona')).filter(function (p) { return p.kind === 'self'; })[0];
      if (!self) throw new Error('我的分身不存在');
      if (!otherPersonaId || otherPersonaId === self.id) throw new Error('请选择另一个已授权的人物');
      var other = await tGet(tx, 'persona', otherPersonaId);
      if (!other || other.kind === 'self') throw new Error('目标人物不存在');
      if (!other.consent_confirmed) throw new Error('目标人物未授权或授权已撤销，不能建立关联');
      var store = targetType === 'life_entry' ? 'life_entry' : 'memory_item';
      var rec = await tGet(tx, store, targetId);
      if (!rec) throw new Error('目标记录不存在');
      if (rec.owner_persona_id !== self.id) throw new Error('共同经历主记录必须归属于我的分身');
      var now = nowISO();
      var links = await tGetIdx(tx, 'entry_persona_link', 'target', [targetType, targetId]);
      var hasOwner = links.some(function (l) { return l.role === 'owner' && l.persona_id === self.id; });
      if (!hasOwner) await tPut(tx, 'entry_persona_link', { id: uid('k_'), user_id: self.user_id, target_type: targetType, target_id: targetId, persona_id: self.id, role: 'owner', created_at: now });
      if (!links.some(function (l) { return l.persona_id === other.id; })) {
        await tPut(tx, 'entry_persona_link', { id: uid('k_'), user_id: self.user_id, target_type: targetType, target_id: targetId, persona_id: other.id, role: 'participant', created_at: now });
      }
      rec.is_shared = 1; rec.updated_at = now;
      await tPut(tx, store, rec);
      return true;
    });
  }
  async function removeSharedLink(targetType, targetId, otherPersonaId) {
    return withTx(['life_entry', 'memory_item', 'entry_persona_link'], 'readwrite', async function (tx) {
      var links = await tGetIdx(tx, 'entry_persona_link', 'target', [targetType, targetId]);
      var toRemove = links.filter(function (l) { return l.persona_id === otherPersonaId && l.role === 'participant'; });
      for (var i = 0; i < toRemove.length; i++) await tDel(tx, 'entry_persona_link', toRemove[i].id);
      var remaining = links.filter(function (l) { return !toRemove.some(function (r) { return r.id === l.id; }); });
      var store = targetType === 'life_entry' ? 'life_entry' : 'memory_item';
      if (!remaining.some(function (l) { return l.role === 'participant'; })) {
        var rec = await tGet(tx, store, targetId);
        if (rec) { rec.is_shared = 0; rec.updated_at = nowISO(); await tPut(tx, store, rec); }
      }
      return true;
    });
  }
  async function listSharedForPersona(otherPersonaId) {
    return withTx(['entry_persona_link', 'life_entry', 'memory_item'], 'readonly', async function (tx) {
      var links = await tGetIdx(tx, 'entry_persona_link', 'persona_id', otherPersonaId);
      var out = [];
      for (var i = 0; i < links.length; i++) {
        var l = links[i]; if (l.role !== 'participant') continue;
        var store = l.target_type === 'life_entry' ? 'life_entry' : 'memory_item';
        var rec = await tGet(tx, store, l.target_id);
        if (rec) out.push({ type: l.target_type, link: l, record: rec });
      }
      return out;
    });
  }

  /* ---------------- voice_profile ---------------- */
  async function listVoiceProfiles(personaId) {
    var rows = await withTx(['voice_profile'], 'readonly', function (tx) { return tGetIdx(tx, 'voice_profile', 'persona_id', personaId); });
    return rows || [];
  }
  async function saveVoiceProfile(v) {
    if (!v) throw new Error('声音档案无效');
    if (['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].indexOf(v.provider) < 0) throw new Error('声音服务商无效');
    if (['pending', 'ready', 'failed'].indexOf(v.status) < 0) throw new Error('声音状态无效');
    if (v.consent_confirmed !== 1 || !v.consent_at || !String(v.consent_text_ver || '').trim()) throw new Error('缺少声音授权留痕');
    var userId = await getUserId();
    var rec = {
      id: v.id || uid('v_'), user_id: userId, persona_id: v.persona_id,
      name: String(v.name || '').trim().slice(0, 30) || '声音',
      sample_refs: typeof v.sample_refs === 'string' ? v.sample_refs : JSON.stringify(Array.isArray(v.sample_refs) ? v.sample_refs : []),
      sample_text_ref: v.sample_text_ref == null ? null : String(v.sample_text_ref),
      provider: v.provider, provider_voice_id: v.provider_voice_id || null,
      model_ref: v.model_ref || null, status: v.status,
      consent_confirmed: 1, consent_at: v.consent_at, consent_text_ver: v.consent_text_ver,
      created_at: v.created_at || nowISO(), updated_at: nowISO(), last_error: v.last_error || null
    };
    return withTx(['voice_profile', 'persona'], 'readwrite', async function (tx) {
      var persona = await tGet(tx, 'persona', v.persona_id);
      if (!persona) throw new Error('声音档案归属人物不存在');
      if (persona.kind !== 'self' && persona.consent_confirmed !== 1) throw new Error('该人物未授权或授权已撤销，不能保存声音档案');
      await tPut(tx, 'voice_profile', rec);
      return rec;
    });
  }
  async function getVoiceProfile(id) {
    if (!id) return null;
    return withTx(['voice_profile'], 'readonly', function (tx) { return tGet(tx, 'voice_profile', id); });
  }
  async function updateVoiceProfile(id, patch) {
    patch = patch || {};
    return withTx(['voice_profile'], 'readwrite', async function (tx) {
      var cur = await tGet(tx, 'voice_profile', id);
      if (!cur) throw new Error('声音档案不存在');
      if (patch.status !== undefined) {
        if (['pending', 'ready', 'failed'].indexOf(patch.status) < 0) throw new Error('声音状态无效');
        cur.status = patch.status;
      }
      if (patch.provider_voice_id !== undefined) cur.provider_voice_id = patch.provider_voice_id || null;
      if (patch.model_ref !== undefined) cur.model_ref = patch.model_ref || null;
      if (patch.last_error !== undefined) cur.last_error = patch.last_error == null ? null : String(patch.last_error).slice(0, 300);
      if (patch.name !== undefined) cur.name = String(patch.name || '').trim().slice(0, 30) || cur.name || '声音';
      if (patch.sample_refs !== undefined) cur.sample_refs = typeof patch.sample_refs === 'string' ? patch.sample_refs : JSON.stringify(Array.isArray(patch.sample_refs) ? patch.sample_refs : []);
      if (patch.sample_text_ref !== undefined) cur.sample_text_ref = patch.sample_text_ref == null ? null : String(patch.sample_text_ref);
      cur.updated_at = nowISO();
      await tPut(tx, 'voice_profile', cur);
      return cur;
    });
  }
  async function deleteVoiceProfile(id) {
    var userId = await getUserId();
    return withTx(['voice_profile', 'deletion_log'], 'readwrite', async function (tx) {
      var cur = await tGet(tx, 'voice_profile', id);
      if (!cur) return false;
      await tDel(tx, 'voice_profile', id);
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'voice_profile', target_id: id, deleted_at: nowISO() });
      return true;
    });
  }

  /* ---------------- 删除 / 清空（物理删除 + 审计） ---------------- */
  async function deletePersonaCore(tx, p, opts, userId, now, summary) {
    if (p.kind === 'self') throw new Error('不能删除我的分身');
    // 共同经历：找出该人物作为 participant 的关联
    var links = await tGetAll(tx, 'entry_persona_link');
    var myLinks = links.filter(function (l) { return l.persona_id === p.id; });
    var participantLinks = myLinks.filter(function (l) { return l.role === 'participant'; });
    for (var i = 0; i < participantLinks.length; i++) {
      var l = participantLinks[i];
      var store = l.target_type === 'life_entry' ? 'life_entry' : 'memory_item';
      var rec = await tGet(tx, store, l.target_id);
      if (opts.deleteShared) {
        // 连同共同经历一起删：删除主记录及它的全部 link
        await tDelByIndex(tx, 'entry_persona_link', 'target', [l.target_type, l.target_id]);
        if (rec) await tDel(tx, store, l.target_id);
      } else {
        // 保留我的侧主记录：仅删除该人物的 participant link；不自动写 detached_note
        await tDel(tx, 'entry_persona_link', l.id);
        if (rec && rec.owner_persona_id !== p.id) {
          var remaining = (await tGetIdx(tx, 'entry_persona_link', 'target', [l.target_type, l.target_id]))
            .filter(function (x) { return x.role === 'participant'; });
          if (!remaining.length) { rec.is_shared = 0; rec.updated_at = now; await tPut(tx, store, rec); }
        }
      }
    }
    // 删除剩余属于该人物的 link（owner link 等）
    var rest = await tGetIdx(tx, 'entry_persona_link', 'persona_id', p.id);
    for (var x = 0; x < rest.length; x++) await tDel(tx, 'entry_persona_link', rest[x].id);
    // 级联删除声音、独立时间表/记忆、人物档案、人物
    var voices = await tGetIdx(tx, 'voice_profile', 'persona_id', p.id);
    for (var v = 0; v < voices.length; v++) await tDel(tx, 'voice_profile', voices[v].id);
    var ownedLife = await tGetIdx(tx, 'life_entry', 'owner_persona_id', p.id);
    for (var a = 0; a < ownedLife.length; a++) {
      var childLinks = await tGetIdx(tx, 'entry_persona_link', 'target', ['life_entry', ownedLife[a].id]);
      for (var cl = 0; cl < childLinks.length; cl++) await tDel(tx, 'entry_persona_link', childLinks[cl].id);
      await tDel(tx, 'life_entry', ownedLife[a].id);
    }
    var ownedMem = await tGetIdx(tx, 'memory_item', 'owner_persona_id', p.id);
    for (var b = 0; b < ownedMem.length; b++) {
      var mlinks = await tGetIdx(tx, 'entry_persona_link', 'target', ['memory_item', ownedMem[b].id]);
      for (var ml = 0; ml < mlinks.length; ml++) await tDel(tx, 'entry_persona_link', mlinks[ml].id);
      await tDel(tx, 'memory_item', ownedMem[b].id);
    }
    await tDel(tx, 'persona_profile', p.id);
    await tDel(tx, 'persona', p.id);
    var injLogs = await tGetIdx(tx, 'injection_log', 'persona_id', p.id);
    for (var il = 0; il < injLogs.length; il++) await tDel(tx, 'injection_log', injLogs[il].id);
    var chatRows = await tGetIdx(tx, 'chat_message', 'target_persona_id', p.id);
    for (var cm = 0; cm < chatRows.length; cm++) await tDel(tx, 'chat_message', chatRows[cm].id);
    await tDelByIndex(tx, 'extraction_pending', 'owner_persona_id', p.id);
    summary.deletedPersona = true;
    summary.lifeDeleted = ownedLife.length;
    summary.memoryDeleted = ownedMem.length;
    summary.voiceDeleted = voices.length;
    if (opts.writeLog !== false) {
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'persona', target_id: p.id, deleted_at: now });
    }
    return summary;
  }
  async function deletePersonaCascade(personaId, opts) {
    opts = opts || {};
    var userId = await getUserId();
    var now = nowISO();
    return withTx(['persona', 'persona_profile', 'life_entry', 'memory_item', 'entry_persona_link', 'voice_profile', 'extraction_pending', 'deletion_log', 'injection_log', 'chat_message'], 'readwrite', async function (tx) {
      var p = await tGet(tx, 'persona', personaId);
      if (!p) throw new Error('人物不存在');
      return deletePersonaCore(tx, p, { deleteShared: !!opts.deleteShared, writeLog: true }, userId, now, {});
    });
  }
  async function clearMyData() {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(['persona', 'persona_profile', 'life_entry', 'memory_item', 'entry_persona_link', 'voice_profile', 'extraction_pending', 'deletion_log', 'injection_log'], 'readwrite', async function (tx) {
      var self = (await tGetAll(tx, 'persona')).filter(function (p) { return p.kind === 'self'; })[0];
      if (!self) return { deleted: false };
      var summary = {};
      // 我的时间表
      var ownedLife = await tGetIdx(tx, 'life_entry', 'owner_persona_id', self.id);
      for (var i = 0; i < ownedLife.length; i++) {
        var ll = await tGetIdx(tx, 'entry_persona_link', 'target', ['life_entry', ownedLife[i].id]);
        for (var a = 0; a < ll.length; a++) await tDel(tx, 'entry_persona_link', ll[a].id);
        await tDel(tx, 'life_entry', ownedLife[i].id);
      }
      // 我的记忆
      var ownedMem = await tGetIdx(tx, 'memory_item', 'owner_persona_id', self.id);
      for (var j = 0; j < ownedMem.length; j++) {
        var ml = await tGetIdx(tx, 'entry_persona_link', 'target', ['memory_item', ownedMem[j].id]);
        for (var b = 0; b < ml.length; b++) await tDel(tx, 'entry_persona_link', ml[b].id);
        await tDel(tx, 'memory_item', ownedMem[j].id);
      }
      // 我的声音档案、待确认队列、人物档案
      var voices = await tGetIdx(tx, 'voice_profile', 'persona_id', self.id);
      for (var k = 0; k < voices.length; k++) await tDel(tx, 'voice_profile', voices[k].id);
      var myInj = await tGetIdx(tx, 'injection_log', 'persona_id', self.id);
      for (var mi = 0; mi < myInj.length; mi++) await tDel(tx, 'injection_log', myInj[mi].id);
      await tDelByIndex(tx, 'extraction_pending', 'owner_persona_id', self.id);
      var prof = await tGet(tx, 'persona_profile', self.id);
      if (prof) {
        prof.style_notes = ''; prof.catchphrases = ''; prof.values_notes = ''; prof.persona_text = ''; prof.birth_date = null; prof.updated_at = now;
        await tPut(tx, 'persona_profile', prof);
      }
      // 保留 self persona 本身、未归属池（属于别人）、别人的独立数据、设置/API Key/聊天记录
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'self_data', target_id: self.id, deleted_at: now });
      // 偏好中保留 user_id/记忆开关/时间显示格式；清除 activePersonaId 若为当前? self 仍在
      summary.lifeDeleted = ownedLife.length; summary.memoryDeleted = ownedMem.length; summary.voiceDeleted = voices.length;
      return summary;
    });
  }
  async function clearOthersData() {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(['persona', 'persona_profile', 'life_entry', 'memory_item', 'entry_persona_link', 'voice_profile', 'extraction_pending', 'deletion_log', 'injection_log', 'meta', 'chat_message'], 'readwrite', async function (tx) {
      var all = await tGetAll(tx, 'persona');
      var self = all.filter(function (p) { return p.kind === 'self'; })[0];
      var others = all.filter(function (p) { return p.kind !== 'self'; });
      var summary = { personas: 0, life: 0, memory: 0, voice: 0 };
      for (var i = 0; i < others.length; i++) {
        var s = await deletePersonaCore(tx, others[i], { deleteShared: false, writeLog: false }, userId, now, {});
        summary.personas++;
        summary.life += s.lifeDeleted || 0;
        summary.memory += s.memoryDeleted || 0;
        summary.voice += s.voiceDeleted || 0;
      }
      // 未归属池（属于“别人”范围）物理删除 + 相关 link + 待确认队列中的未归属项
      var allMem = await tGetAll(tx, 'memory_item');
      var unassigned = allMem.filter(function (m) { return !m.owner_persona_id; });
      for (var j = 0; j < unassigned.length; j++) {
        var lk = await tGetIdx(tx, 'entry_persona_link', 'target', ['memory_item', unassigned[j].id]);
        for (var z = 0; z < lk.length; z++) await tDel(tx, 'entry_persona_link', lk[z].id);
        await tDel(tx, 'memory_item', unassigned[j].id);
      }
      var pending = await tGetAll(tx, 'extraction_pending');
      for (var q = 0; q < pending.length; q++) {
        if (!pending[q].owner_persona_id || (self && pending[q].owner_persona_id !== self.id)) {
          await tDel(tx, 'extraction_pending', pending[q].id);
        }
      }
      // 删除别人的注入日志（保留 self 的注入记录）
      var allInj = await tGetAll(tx, 'injection_log');
      for (var ii = 0; ii < allInj.length; ii++) {
        if (!self || allInj[ii].persona_id !== self.id) await tDel(tx, 'injection_log', allInj[ii].id);
      }
      // 删除别人的聊天记录（保留 self 的对话）
      var allChats = await tGetAll(tx, 'chat_message');
      for (var ch = 0; ch < allChats.length; ch++) {
        if (!self || allChats[ch].target_persona_id !== self.id) await tDel(tx, 'chat_message', allChats[ch].id);
      }
      // 我的侧共同经历保留（已解绑、is_shared=0）；detached_note 不自动写
      // 偏好中的当前对话对象若指向别人则回退到 self；清理别人的声音绑定
      var prefRec = await tGet(tx, 'meta', 'preferences');
      if (prefRec && prefRec.value) {
        if (self && prefRec.value.activePersonaId && prefRec.value.activePersonaId !== self.id) prefRec.value.activePersonaId = self.id;
        if (prefRec.value.personaVoiceBindings && typeof prefRec.value.personaVoiceBindings === 'object' && self) {
          var keepBind = {};
          if (prefRec.value.personaVoiceBindings[self.id]) keepBind[self.id] = prefRec.value.personaVoiceBindings[self.id];
          prefRec.value.personaVoiceBindings = keepBind;
        }
        await tPut(tx, 'meta', prefRec);
      }
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'other_data', target_id: null, deleted_at: now });
      summary.unassignedDeleted = unassigned.length;
      return summary;
    });
  }
  async function clearAllData() {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(['persona', 'persona_profile', 'life_entry', 'memory_item', 'entry_persona_link', 'voice_profile', 'injection_log', 'extraction_pending', 'deletion_log', 'meta', 'chat_message'], 'readwrite', async function (tx) {
      await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'all', target_id: null, deleted_at: now });
      // 业务表 + 关联 + 注入日志 + 待确认队列物理清空；deletion_log 保留；meta 仅清偏好，保留迁移标记
      var stores = ['persona', 'persona_profile', 'life_entry', 'memory_item', 'entry_persona_link', 'voice_profile', 'injection_log', 'extraction_pending', 'chat_message'];
      for (var s = 0; s < stores.length; s++) {
        var keys = await reqP(tStore(tx, stores[s]).getAllKeys());
        for (var k = 0; k < keys.length; k++) await tDel(tx, stores[s], keys[k]);
      }
      var prefs = await tGet(tx, 'meta', 'preferences');
      var userIdKeep = userId;
      await tPut(tx, 'meta', { key: 'preferences', value: { user_id: userIdKeep } });
      // 保留 schema_meta migration flags 等
      return { cleared: true };
    });
  }
  async function logDeletion(scope, targetId) {
    var userId = await getUserId();
    return withTx(['deletion_log'], 'readwrite', function (tx) {
      return tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: scope, target_id: targetId || null, deleted_at: nowISO() });
    });
  }
  async function listDeletionLogs(limit) {
    var rows = await withTx(['deletion_log'], 'readonly', function (tx) { return tGetAll(tx, 'deletion_log'); });
    rows.sort(function (a, b) { return String(b.deleted_at).localeCompare(String(a.deleted_at)); });
    return limit ? rows.slice(0, limit) : rows;
  }
  async function logInjection(personaId, memoryIds, tokens, meta) {
    var userId = await getUserId();
    var rec = { id: uid('i_'), user_id: userId, persona_id: personaId, memory_ids: JSON.stringify(memoryIds || []), tokens: tokens || 0, created_at: nowISO() };
    if (meta && typeof meta === 'object') {
      Object.keys(meta).forEach(function (k) { if (meta[k] !== undefined) rec[k] = meta[k]; });
    }
    return withTx(['injection_log'], 'readwrite', function (tx) {
      return tPut(tx, 'injection_log', rec);
    });
  }
  async function listInjectionLogs(limit) {
    var rows = await withTx(['injection_log'], 'readonly', function (tx) { return tGetAll(tx, 'injection_log'); });
    rows.sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
    return limit ? rows.slice(0, limit) : rows;
  }
  async function importLegacyRows(rows, preferences) {
    var stores = ['persona', 'persona_profile', 'life_entry', 'memory_item', 'voice_profile', 'entry_persona_link', 'meta'];
    return withTx(stores, 'readwrite', async function (tx) {
      function putAll(store, arr) { return (async function () { for (var i = 0; i < (arr || []).length; i++) await tPut(tx, store, arr[i]); })(); }
      await putAll('persona', rows.persona);
      await putAll('persona_profile', rows.persona_profile);
      await putAll('life_entry', (rows.life_entry || []).map(migrateLifeEntryRecord));
      await putAll('memory_item', rows.memory_item);
      await putAll('voice_profile', rows.voice_profile);
      await putAll('entry_persona_link', rows.entry_persona_link);
      var prefsRec = await tGet(tx, 'meta', 'preferences');
      var prefs = prefsRec && prefsRec.value ? prefsRec.value : {};
      if (preferences && typeof preferences === 'object') {
        Object.keys(preferences).forEach(function (k) {
          if (preferences[k] !== undefined) prefs[k] = preferences[k];
        });
      }
      await tPut(tx, 'meta', { key: 'preferences', value: prefs });
      return true;
    });
  }
  /* ---------------- P1–P4 扩展辅助 ---------------- */
  async function listLinksForTarget(targetType, targetId) {
    return withTx(['entry_persona_link'], 'readonly', function (tx) { return tGetIdx(tx, 'entry_persona_link', 'target', [targetType, targetId]); });
  }
  async function listLifeEntriesForPersona(personaId) {
    return withTx(['life_entry', 'entry_persona_link'], 'readonly', async function (tx) {
      var owned = await tGetIdx(tx, 'life_entry', 'owner_persona_id', personaId);
      var links = await tGetIdx(tx, 'entry_persona_link', 'persona_id', personaId);
      var map = {};
      (owned || []).forEach(function (e) { map[e.id] = e; });
      for (var i = 0; i < (links || []).length; i++) {
        var l = links[i];
        if (l.role !== 'participant' || l.target_type !== 'life_entry') continue;
        if (!map[l.target_id]) {
          var e = await tGet(tx, 'life_entry', l.target_id);
          if (e) map[e.id] = e;
        }
      }
      return Object.keys(map).map(function (k) { return map[k]; });
    });
  }
  async function listMemoryItemsForPersona(personaId) {
    return withTx(['memory_item', 'entry_persona_link'], 'readonly', async function (tx) {
      var owned = await tGetIdx(tx, 'memory_item', 'owner_persona_id', personaId);
      var links = await tGetIdx(tx, 'entry_persona_link', 'persona_id', personaId);
      var map = {};
      (owned || []).forEach(function (m) { map[m.id] = m; });
      for (var i = 0; i < (links || []).length; i++) {
        var l = links[i];
        if (l.role !== 'participant' || l.target_type !== 'memory_item') continue;
        if (!map[l.target_id]) {
          var m = await tGet(tx, 'memory_item', l.target_id);
          if (m) map[m.id] = m;
        }
      }
      return Object.keys(map).map(function (k) { return map[k]; });
    });
  }
  async function syncSharedParticipants(targetType, targetId, otherPersonaIds) {
    if (['life_entry', 'memory_item'].indexOf(targetType) < 0) throw new Error('关联类型无效');
    var ids = Array.from(new Set((otherPersonaIds || []).filter(Boolean)));
    return withTx(['persona', 'life_entry', 'memory_item', 'entry_persona_link'], 'readwrite', async function (tx) {
      var all = await tGetAll(tx, 'persona');
      var self = all.filter(function (p) { return p.kind === 'self'; })[0];
      if (!self) throw new Error('我的分身不存在');
      var store = targetType === 'life_entry' ? 'life_entry' : 'memory_item';
      var rec = await tGet(tx, store, targetId);
      if (!rec) throw new Error('目标记录不存在');
      if (rec.owner_persona_id !== self.id) throw new Error('共同经历主记录必须归属于我的分身');
      var personas = {};
      all.forEach(function (p) { personas[p.id] = p; });
      for (var i = 0; i < ids.length; i++) {
        var p = personas[ids[i]];
        if (!p || p.kind === 'self') throw new Error('目标人物不存在');
        if (p.consent_confirmed !== 1) throw new Error('未授权或授权已撤销的人物不能加入共同经历');
      }
      var now = nowISO();
      var links = await tGetIdx(tx, 'entry_persona_link', 'target', [targetType, targetId]);
      var hasOwner = links.some(function (l) { return l.role === 'owner' && l.persona_id === self.id; });
      if (!hasOwner) {
        await tPut(tx, 'entry_persona_link', { id: uid('k_'), user_id: self.user_id, target_type: targetType, target_id: targetId, persona_id: self.id, role: 'owner', created_at: now });
      }
      var existingParticipants = links.filter(function (l) { return l.role === 'participant'; });
      for (var j = 0; j < existingParticipants.length; j++) {
        if (ids.indexOf(existingParticipants[j].persona_id) < 0) await tDel(tx, 'entry_persona_link', existingParticipants[j].id);
      }
      for (var k = 0; k < ids.length; k++) {
        if (!existingParticipants.some(function (l) { return l.persona_id === ids[k]; })) {
          await tPut(tx, 'entry_persona_link', { id: uid('k_'), user_id: self.user_id, target_type: targetType, target_id: targetId, persona_id: ids[k], role: 'participant', created_at: now });
        }
      }
      rec.is_shared = ids.length ? 1 : 0;
      rec.updated_at = now;
      await tPut(tx, store, rec);
      return { is_shared: rec.is_shared, participantIds: ids };
    });
  }
  async function listChatMessages(targetPersonaId) {
    var rows = await withTx(['chat_message'], 'readonly', function (tx) { return tGetIdx(tx, 'chat_message', 'target_persona_id', targetPersonaId); });
    (rows || []).sort(function (a, b) { return (Number(a.ts) || 0) - (Number(b.ts) || 0) || String(a.id).localeCompare(String(b.id)); });
    return rows || [];
  }
  async function replaceChatMessages(targetPersonaId, messages) {
    var userId = await getUserId();
    return withTx(['chat_message'], 'readwrite', async function (tx) {
      var old = await tGetIdx(tx, 'chat_message', 'target_persona_id', targetPersonaId);
      for (var i = 0; i < (old || []).length; i++) await tDel(tx, 'chat_message', old[i].id);
      var arr = Array.isArray(messages) ? messages : [];
      for (var j = 0; j < arr.length; j++) {
        var m = arr[j];
        if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
        await tPut(tx, 'chat_message', {
          id: typeof m.id === 'string' && m.id ? m.id : uid('msg_'),
          user_id: userId, target_persona_id: targetPersonaId,
          role: m.role, content: m.content, ts: Number(m.ts) || Date.now()
        });
      }
      return true;
    });
  }
  async function listExtractionPending(ownerPersonaId) {
    var rows = await withTx(['extraction_pending'], 'readonly', function (tx) { return tGetAll(tx, 'extraction_pending'); });
    var want = ownerPersonaId || null;
    return (rows || []).filter(function (r) { return (r.owner_persona_id || null) === want; }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
  }
  async function getExtractionPending(id) {
    return withTx(['extraction_pending'], 'readonly', function (tx) { return tGet(tx, 'extraction_pending', id); });
  }
  async function addExtractionPending(item) {
    if (!item) throw new Error('待确认条目无效');
    var content = String(item.content || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!content) throw new Error('抽取内容为空');
    var quote = String(item.quote || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!quote) throw new Error('缺少原文依据，不保存');
    var confidence = Number(item.confidence);
    if (!isFinite(confidence)) confidence = 0;
    if (confidence < 0) confidence = 0; if (confidence > 1) confidence = 1;
    var occurred = isYMD(item.occurred_at) ? item.occurred_at : todayStr();
    var importance = parseInt(item.importance, 10); if (!(importance >= 1 && importance <= 5)) importance = 3;
    var owner = item.owner_persona_id || null;
    var userId = await getUserId();
    return withTx(['extraction_pending', 'persona', 'memory_item'], 'readwrite', async function (tx) {
      if (owner) {
        var p = await tGet(tx, 'persona', owner);
        if (!p) throw new Error('归属人物不存在');
        if (p.kind !== 'self' && !p.consent_confirmed) throw new Error('该人物未授权或授权已撤销，不能加入待确认队列');
      }
      var rows = await tGetAll(tx, 'extraction_pending');
      if ((rows || []).some(function (r) { return (r.owner_persona_id || null) === owner && String(r.content || '').trim() === content; })) {
        return null; // 去重
      }
      var mems = await tGetAll(tx, 'memory_item');
      if ((mems || []).some(function (m) { return (m.owner_persona_id || null) === owner && String(m.content || '').trim() === content; })) {
        return null; // 已入库
      }
      var rec = {
        id: uid('x_'), user_id: userId, owner_persona_id: owner,
        content: content, occurred_at: occurred, importance: importance,
        confidence: confidence, quote: quote, source: 'auto_extract',
        status: 'pending', created_at: nowISO()
      };
      await tPut(tx, 'extraction_pending', rec);
      return rec;
    });
  }
  async function deleteExtractionPending(id) {
    return withTx(['extraction_pending'], 'readwrite', async function (tx) {
      var r = await tGet(tx, 'extraction_pending', id);
      if (!r) return false;
      await tDel(tx, 'extraction_pending', id);
      return true;
    });
  }
  async function confirmExtractionPending(id, ownerPersonaId, overrides) {
    var userId = await getUserId();
    var now = nowISO();
    overrides = overrides || {};
    return withTx(['extraction_pending', 'memory_item', 'persona'], 'readwrite', async function (tx) {
      var r = await tGet(tx, 'extraction_pending', id);
      if (!r) throw new Error('待确认条目不存在');
      var owner = ownerPersonaId === undefined ? (r.owner_persona_id || null) : (ownerPersonaId || null);
      if (owner) {
        var p = await tGet(tx, 'persona', owner);
        if (!p) throw new Error('归属人物不存在');
        if (p.kind !== 'self' && !p.consent_confirmed) throw new Error('该人物未授权或授权已撤销，不能确认归属');
      }
      var content = String(overrides.content || r.content || '').replace(/\s+/g, ' ').trim().slice(0, 800);
      if (!content) throw new Error('记忆内容为空');
      var rec = {
        id: uid('m_'), user_id: userId, owner_persona_id: owner, content: content,
        occurred_at: isYMD(overrides.occurred_at) ? overrides.occurred_at : r.occurred_at,
        importance: overrides.importance || r.importance || 3,
        source: 'extracted', embedding: null, visibility: 'private', is_shared: 0,
        detached_note: null, created_at: now, updated_at: now
      };
      await tPut(tx, 'memory_item', rec);
      await tDel(tx, 'extraction_pending', id);
      return rec;
    });
  }

  async function getCounts() {
    var stores = ['persona', 'life_entry', 'memory_item', 'entry_persona_link', 'voice_profile', 'deletion_log', 'extraction_pending', 'injection_log', 'chat_message'];
    var out = {};
    await withTx(stores, 'readonly', async function (tx) {
      for (var i = 0; i < stores.length; i++) out[stores[i]] = await reqP(tStore(tx, stores[i]).count());
    });
    return out;
  }


  /* ================================================================
   * v2.2：可恢复软删除 / 回收站快照 / 完整备份（纯本地）
   * user-facing 删除先写入 recycle_snapshot 再移除活跃数据；
   * 只有 permanentlyDeleteSnapshot / 自动裁剪才物理抹除快照。
   * ================================================================ */
  var VM_BUSINESS_STORES = ['persona', 'persona_profile', 'life_entry', 'memory_item', 'entry_persona_link', 'voice_profile', 'injection_log', 'extraction_pending', 'chat_message'];
  var VM_ALL_STORES = VM_BUSINESS_STORES.concat(['deletion_log', 'meta', 'recycle_snapshot']);
  var VM_LOCAL_KEYS_ALL = Array.from(new Set([
    C.BASE_KEY, C.LEGACY_LIFE_KEY, C.LEGACY_MEMORY_KEY,
    'voicemate_v1', 'voicemate_mock_v3', 'voicemate_life_v1', 'voicemate_life_mock_v1',
    'voicemate_memory_v1', 'voicemate_memory_mock_v1',
    'voicemate_v1_backup_v2', 'voicemate_life_v1_backup_v2', 'voicemate_memory_v1_backup_v2'
  ].filter(Boolean)));
  var VM_LOCAL_KEYS_SELF = Array.from(new Set([
    C.BASE_KEY, C.LEGACY_LIFE_KEY, C.LEGACY_LIFE_KEY ? C.LEGACY_LIFE_KEY + '_backup_v2' : '',
    'voicemate_life_v1', 'voicemate_life_mock_v1'
  ].filter(Boolean)));
  var VM_LOCAL_KEYS_OTHER = Array.from(new Set([
    C.LEGACY_MEMORY_KEY, C.LEGACY_MEMORY_KEY ? C.LEGACY_MEMORY_KEY + '_backup_v2' : '',
    'voicemate_memory_v1', 'voicemate_memory_mock_v1'
  ].filter(Boolean)));
  var VM_BACKUP_KEY_FIELDS = ['sfKey', 'mmKey', 'stepKey', 'elKey', 'llmKey', 'sttKey'];

  function vmReadLS(k) { try { return (typeof window !== 'undefined' && window.localStorage) ? window.localStorage.getItem(k) : null; } catch (e) { return null; } }
  function vmWriteLS(k, v) {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      if (v === null || v === undefined) window.localStorage.removeItem(k);
      else window.localStorage.setItem(k, v);
    } catch (e) {}
  }
  function vmCaptureLS(keys) { var o = {}; (keys || []).forEach(function (k) { var v = vmReadLS(k); if (v !== null && v !== undefined) o[k] = v; }); return o; }
  async function vmGetPrefsTx(tx) {
    var r = await tGet(tx, 'meta', 'preferences');
    return (r && r.value && typeof r.value === 'object') ? r.value : {};
  }
  function vmDedupe(rows, key) {
    var seen = {}, out = [];
    (rows || []).forEach(function (r) {
      if (!r) return;
      var k = r[key];
      if (k === undefined || k === null) k = JSON.stringify(r);
      if (seen[k]) return;
      seen[k] = 1; out.push(r);
    });
    return out;
  }
  function vmStoreMap(storesData) {
    var out = {};
    VM_BUSINESS_STORES.forEach(function (store) {
      if (storesData && storesData[store] && storesData[store].length) {
        out[store] = vmDedupe(storesData[store], store === 'persona_profile' ? 'persona_id' : 'id');
      }
    });
    return out;
  }
  function vmCountsOf(storesData) {
    var counts = {}, total = 0;
    VM_BUSINESS_STORES.forEach(function (store) {
      var n = (storesData && storesData[store]) ? storesData[store].length : 0;
      if (n) { counts[store] = n; total += n; }
    });
    return { counts: counts, totalRecords: total };
  }
  function vmMakeSnapshot(scope, targetId, storesData, prefs, localMap, summary, now, userId) {
    var ci = vmCountsOf(storesData);
    return {
      id: uid('snap_'), batch_id: uid('b_'), user_id: userId, scope: scope, target_id: targetId || null,
      deleted_at: now,
      summary: Object.assign({ label: '数据删除', counts: ci.counts, totalRecords: ci.totalRecords }, summary || {}),
      data: { stores: vmStoreMap(storesData), preferences: prefs || null, localStorage: localMap || {} },
      last_restored_at: null, restored_count: 0
    };
  }
  async function vmPruneSnapshots(tx, userId, now) {
    var prefs = await vmGetPrefsTx(tx);
    var limit = parseInt(prefs.recycleLimit, 10);
    if (!(limit >= 1)) limit = 10;
    if (limit > 100) limit = 100;
    var snaps = await tGetAll(tx, 'recycle_snapshot');
    snaps.sort(function (a, b) {
      return String(b.deleted_at || '').localeCompare(String(a.deleted_at || '')) || String(b.id).localeCompare(String(a.id));
    });
    var excess = snaps.slice(limit);
    for (var i = 0; i < excess.length; i++) {
      await tDel(tx, 'recycle_snapshot', excess[i].id);
      await tPut(tx, 'deletion_log', {
        id: uid('d_'), user_id: userId, scope: 'permanent_delete', target_id: excess[i].id,
        deleted_at: now, mode: 'auto_prune', reason: '超过回收站保留批次数', batch_id: excess[i].batch_id,
        snapshot_scope: excess[i].scope, summary: excess[i].summary || null
      });
    }
    return excess.length;
  }
  async function vmWriteSnapshot(tx, snap, userId, now) {
    await tPut(tx, 'recycle_snapshot', snap);
    await vmPruneSnapshots(tx, userId, now);
    return snap;
  }
  function vmLogSoft(tx, userId, scope, targetId, now, snap, extra) {
    var rec = {
      id: uid('d_'), user_id: userId, scope: scope, target_id: targetId || null, deleted_at: now,
      mode: 'soft', snapshot_id: snap ? snap.id : null, batch_id: snap ? snap.batch_id : null
    };
    if (extra && typeof extra === 'object') Object.assign(rec, extra);
    return tPut(tx, 'deletion_log', rec);
  }
  function vmSanitizeSnapshotForBackup(snap) {
    var copy = JSON.parse(JSON.stringify(snap));
    var ls = copy && copy.data && copy.data.localStorage;
    if (ls) {
      Object.keys(ls).forEach(function (k) {
        if (typeof ls[k] === 'string') {
          try {
            var b = JSON.parse(ls[k]);
            if (b && typeof b === 'object' && b.settings && typeof b.settings === 'object') {
              VM_BACKUP_KEY_FIELDS.forEach(function (kf) { b.settings[kf] = ''; });
              ls[k] = JSON.stringify(b);
            }
          } catch (e) {}
        }
      });
    }
    return copy;
  }
  var VM_ENDPOINT_FIELDS = ['llmBase', 'sttBase'];
  /* 有本机 Key 时保留本机接口地址，避免外来备份把 Key 发到别的服务器 */
  function vmKeepLocalEndpoints(incoming, local) {
    if (!local || !VM_BACKUP_KEY_FIELDS.some(function (k) { return !!local[k]; })) return incoming;
    VM_ENDPOINT_FIELDS.forEach(function (k) {
      if (local[k] !== undefined) incoming[k] = local[k]; else delete incoming[k];
    });
    return incoming;
  }
  function vmMergeBaseForRestore(raw) {
    try {
      var snap = JSON.parse(raw);
      if (!snap || typeof snap !== 'object' || !snap.settings || typeof snap.settings !== 'object') return raw;
      var cur = null; try { cur = JSON.parse(vmReadLS(C.BASE_KEY) || 'null'); } catch (e) { cur = null; }
      if (cur && cur.settings && typeof cur.settings === 'object') {
        VM_BACKUP_KEY_FIELDS.forEach(function (k) {
          if ((snap.settings[k] === undefined || snap.settings[k] === null || snap.settings[k] === '') && cur.settings[k]) snap.settings[k] = cur.settings[k];
        });
        vmKeepLocalEndpoints(snap.settings, cur.settings);
      }
      return JSON.stringify(snap);
    } catch (e) { return raw; }
  }
  function vmBuildLocalOps(snap) {
    var scope = snap.scope, map = (snap.data && snap.data.localStorage) || {}, ops = [];
    function push(k, v) { ops.push({ key: k, value: v }); }
    if (scope === 'all' || scope === 'pre_import') {
      VM_LOCAL_KEYS_ALL.forEach(function (k) { push(k, null); });
      Object.keys(map).forEach(function (k) { push(k, k === C.BASE_KEY ? vmMergeBaseForRestore(map[k]) : map[k]); });
    } else if (scope === 'self_data') {
      var snapBase = null;
      try { snapBase = map[C.BASE_KEY] ? JSON.parse(map[C.BASE_KEY]) : null; } catch (e) {}
      if (snapBase) {
        var cur = null; try { cur = JSON.parse(vmReadLS(C.BASE_KEY) || 'null'); } catch (e) {}
        if (!cur || typeof cur !== 'object') cur = {};
        cur.voices = Array.isArray(snapBase.voices) ? snapBase.voices : [];
        cur.currentVoiceId = snapBase.currentVoiceId || null;
        push(C.BASE_KEY, JSON.stringify(cur));
      }
      VM_LOCAL_KEYS_SELF.forEach(function (k) {
        if (k === C.BASE_KEY) return;
        push(k, Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null);
      });
    } else if (scope === 'other_data') {
      VM_LOCAL_KEYS_OTHER.forEach(function (k) {
        push(k, Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null);
      });
    }
    return ops;
  }
  function vmApplyLocalOps(ops) { (ops || []).forEach(function (o) { vmWriteLS(o.key, o.value); }); }

  /* ---------- 单条记录软删除 ---------- */
  async function deleteLifeEntryV2(id) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var rec = await tGet(tx, 'life_entry', id);
      if (!rec) return false;
      var links = await tGetIdx(tx, 'entry_persona_link', 'target', ['life_entry', id]);
      var children = await tGetIdx(tx, 'life_entry', 'converted_from', id);
      var childrenSnapshot = (children || []).map(function (c) { return Object.assign({}, c); });
      var storesData = { life_entry: [rec].concat(childrenSnapshot), entry_persona_link: (links || []).map(function (l) { return Object.assign({}, l); }) };
      var prefs = await vmGetPrefsTx(tx);
      for (var i = 0; i < (links || []).length; i++) await tDel(tx, 'entry_persona_link', links[i].id);
      for (var j = 0; j < (children || []).length; j++) {
        children[j].converted_from = null; children[j].updated_at = now;
        await tPut(tx, 'life_entry', children[j]);
      }
      await tDel(tx, 'life_entry', id);
      var snap = vmMakeSnapshot('life_entry', id, storesData, prefs, {}, { label: '删除时间表记录', title: rec.title || '' }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'life_entry', id, now, snap);
      return snap;
    });
  }
  async function clearLifeEntriesForPersonaV2(personaId) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var owned = await tGetIdx(tx, 'life_entry', 'owner_persona_id', personaId);
      owned = owned || [];
      if (!owned.length) {
        await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'life_entry', target_id: personaId, deleted_at: now, mode: 'soft', snapshot_id: null, batch_id: null, empty: true });
        return 0;
      }
      var ownedIds = {}; owned.forEach(function (e) { ownedIds[e.id] = 1; });
      var allLinks = await tGetAll(tx, 'entry_persona_link');
      var links = allLinks.filter(function (l) { return l.target_type === 'life_entry' && ownedIds[l.target_id]; });
      var storesData = { life_entry: owned, entry_persona_link: links };
      var prefs = await vmGetPrefsTx(tx);
      for (var j = 0; j < links.length; j++) await tDel(tx, 'entry_persona_link', links[j].id);
      for (var i = 0; i < owned.length; i++) await tDel(tx, 'life_entry', owned[i].id);
      var snap = vmMakeSnapshot('life_entry', personaId, storesData, prefs, {}, { label: '清空时间表', clearTimeline: true }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'life_entry', personaId, now, snap, { clearTimeline: true });
      return owned.length;
    });
  }
  // 仅清空/覆盖「人生事件」（时间线/年历共用），保留倒计时与正计时
  async function clearLifeEventsForPersonaV2(personaId) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var owned = await tGetIdx(tx, 'life_entry', 'owner_persona_id', personaId);
      var events = (owned || []).filter(function (e) { return e && e.entry_type === 'event'; });
      if (!events.length) {
        await tPut(tx, 'deletion_log', { id: uid('d_'), user_id: userId, scope: 'life_entry', target_id: personaId, deleted_at: now, mode: 'soft', snapshot_id: null, batch_id: null, empty: true, clearEventsOnly: true });
        return 0;
      }
      var ids = {}; events.forEach(function (e) { ids[e.id] = 1; });
      var allLinks = await tGetAll(tx, 'entry_persona_link');
      var links = allLinks.filter(function (l) { return l.target_type === 'life_entry' && ids[l.target_id]; });
      var storesData = { life_entry: events, entry_persona_link: links };
      var prefs = await vmGetPrefsTx(tx);
      for (var j = 0; j < links.length; j++) await tDel(tx, 'entry_persona_link', links[j].id);
      for (var i = 0; i < events.length; i++) await tDel(tx, 'life_entry', events[i].id);
      var snap = vmMakeSnapshot('life_entry', personaId, storesData, prefs, {}, { label: '覆盖导入时间线事件', clearEventsOnly: true }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'life_entry', personaId, now, snap, { clearEventsOnly: true });
      return events.length;
    });
  }
  async function deleteMemoryItemV2(id) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var rec = await tGet(tx, 'memory_item', id);
      if (!rec) return false;
      var links = await tGetIdx(tx, 'entry_persona_link', 'target', ['memory_item', id]);
      var storesData = { memory_item: [rec], entry_persona_link: links || [] };
      var prefs = await vmGetPrefsTx(tx);
      for (var i = 0; i < (links || []).length; i++) await tDel(tx, 'entry_persona_link', links[i].id);
      await tDel(tx, 'memory_item', id);
      var snap = vmMakeSnapshot('memory_item', id, storesData, prefs, {}, { label: '删除记忆', preview: String(rec.content || '').slice(0, 40) }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'memory_item', id, now, snap);
      return snap;
    });
  }
  async function deleteVoiceProfileV2(id) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var cur = await tGet(tx, 'voice_profile', id);
      if (!cur) return false;
      var prefs = await vmGetPrefsTx(tx);
      await tDel(tx, 'voice_profile', id);
      var snap = vmMakeSnapshot('voice_profile', id, { voice_profile: [cur] }, prefs, {}, { label: '删除声音档案', name: cur.name || '' }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'voice_profile', id, now, snap);
      return snap;
    });
  }
  async function deleteExtractionPendingV2(id) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var r = await tGet(tx, 'extraction_pending', id);
      if (!r) return false;
      var prefs = await vmGetPrefsTx(tx);
      await tDel(tx, 'extraction_pending', id);
      var snap = vmMakeSnapshot('pending_item', id, { extraction_pending: [r] }, prefs, {}, { label: '拒绝抽取候选', preview: String(r.content || '').slice(0, 40) }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'pending_item', id, now, snap);
      return true;
    });
  }

  async function deletePersonaCascadeV2(personaId, opts) {
    opts = opts || {};
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var p = await tGet(tx, 'persona', personaId);
      if (!p) throw new Error('人物不存在');
      if (p.kind === 'self') throw new Error('不能删除我的分身');
      var allLife = await tGetAll(tx, 'life_entry');
      var allMem = await tGetAll(tx, 'memory_item');
      var allLinks = await tGetAll(tx, 'entry_persona_link');
      var allPersonas = await tGetAll(tx, 'persona');
      var lifeMap = {}, memMap = {}, linkMap = {}, voiceMap = {}, pendingMap = {}, chatMap = {}, injMap = {}, profileMap = {};
      allLife.forEach(function (r) { lifeMap[r.id] = r; });
      allMem.forEach(function (r) { memMap[r.id] = r; });
      var prof = await tGet(tx, 'persona_profile', p.id);
      if (prof) profileMap[p.id] = prof;
      var ownedLife = allLife.filter(function (r) { return r.owner_persona_id === p.id; });
      var ownedMem = allMem.filter(function (r) { return r.owner_persona_id === p.id; });
      var ownedLifeIds = {}, ownedMemIds = {};
      ownedLife.forEach(function (r) { ownedLifeIds[r.id] = 1; lifeMap[r.id] = r; });
      ownedMem.forEach(function (r) { ownedMemIds[r.id] = 1; memMap[r.id] = r; });
      (await tGetIdx(tx, 'voice_profile', 'persona_id', p.id) || []).forEach(function (v) { voiceMap[v.id] = v; });
      (await tGetIdx(tx, 'extraction_pending', 'owner_persona_id', p.id) || []).forEach(function (v) { pendingMap[v.id] = v; });
      (await tGetIdx(tx, 'chat_message', 'target_persona_id', p.id) || []).forEach(function (v) { chatMap[v.id] = v; });
      (await tGetIdx(tx, 'injection_log', 'persona_id', p.id) || []).forEach(function (v) { injMap[v.id] = v; });
      allLinks.forEach(function (l) {
        if (l.persona_id === p.id || (l.target_type === 'life_entry' && ownedLifeIds[l.target_id]) || (l.target_type === 'memory_item' && ownedMemIds[l.target_id])) {
          linkMap[l.id] = l;
        }
        if (l.persona_id === p.id && l.role === 'participant') {
          if (l.target_type === 'life_entry' && !lifeMap[l.target_id]) {
            var lr = allLife.filter(function (x) { return x.id === l.target_id; })[0]; if (lr) lifeMap[lr.id] = lr;
          }
          if (l.target_type === 'memory_item' && !memMap[l.target_id]) {
            var mr = allMem.filter(function (x) { return x.id === l.target_id; })[0]; if (mr) memMap[mr.id] = mr;
          }
          if (opts.deleteShared) {
            allLinks.forEach(function (l2) { if (l2.target_type === l.target_type && l2.target_id === l.target_id) linkMap[l2.id] = l2; });
          }
        }
      });
      var storesData = {
        persona: allPersonas.filter(function (p2) { return p2.id === p.id; }),
        persona_profile: Object.keys(profileMap).map(function (k) { return profileMap[k]; }),
        life_entry: Object.keys(lifeMap).map(function (k) { return lifeMap[k]; }),
        memory_item: Object.keys(memMap).map(function (k) { return memMap[k]; }),
        entry_persona_link: Object.keys(linkMap).map(function (k) { return linkMap[k]; }),
        voice_profile: Object.keys(voiceMap).map(function (k) { return voiceMap[k]; }),
        extraction_pending: Object.keys(pendingMap).map(function (k) { return pendingMap[k]; }),
        chat_message: Object.keys(chatMap).map(function (k) { return chatMap[k]; }),
        injection_log: Object.keys(injMap).map(function (k) { return injMap[k]; })
      };
      var prefs = await vmGetPrefsTx(tx);
      var summary = await deletePersonaCore(tx, p, { deleteShared: !!opts.deleteShared, writeLog: false }, userId, now, {});
      var snap = vmMakeSnapshot('persona', p.id, storesData, prefs, {}, { label: '删除人物（级联）', targetName: p.display_name || '', deleteShared: !!opts.deleteShared }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'persona', p.id, now, snap, { deleteShared: !!opts.deleteShared });
      summary.snapshotId = snap.id; summary.batchId = snap.batch_id;
      return summary;
    });
  }

  async function clearMyDataV2() {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var self = (await tGetAll(tx, 'persona')).filter(function (p) { return p.kind === 'self'; })[0];
      if (!self) return { deleted: false };
      var ownedLife = (await tGetIdx(tx, 'life_entry', 'owner_persona_id', self.id)) || [];
      var ownedMem = (await tGetIdx(tx, 'memory_item', 'owner_persona_id', self.id)) || [];
      var lifeIds = {}, memIds = {};
      ownedLife.forEach(function (e) { lifeIds[e.id] = 1; });
      ownedMem.forEach(function (m) { memIds[m.id] = 1; });
      var allLinks = await tGetAll(tx, 'entry_persona_link');
      var links = allLinks.filter(function (l) {
        return (l.target_type === 'life_entry' && lifeIds[l.target_id]) || (l.target_type === 'memory_item' && memIds[l.target_id]);
      });
      var voices = (await tGetIdx(tx, 'voice_profile', 'persona_id', self.id)) || [];
      var pending = (await tGetIdx(tx, 'extraction_pending', 'owner_persona_id', self.id)) || [];
      var inj = (await tGetIdx(tx, 'injection_log', 'persona_id', self.id)) || [];
      var prof = await tGet(tx, 'persona_profile', self.id);
      var prefs = await vmGetPrefsTx(tx);
      var localMap = vmCaptureLS(VM_LOCAL_KEYS_SELF);
      var storesData = {
        life_entry: ownedLife, memory_item: ownedMem, entry_persona_link: links,
        voice_profile: voices, extraction_pending: pending, injection_log: inj
      };
      if (prof) storesData.persona_profile = [Object.assign({}, prof)];
      for (var i = 0; i < links.length; i++) await tDel(tx, 'entry_persona_link', links[i].id);
      for (var j = 0; j < ownedLife.length; j++) await tDel(tx, 'life_entry', ownedLife[j].id);
      for (var k = 0; k < ownedMem.length; k++) await tDel(tx, 'memory_item', ownedMem[k].id);
      for (var v = 0; v < voices.length; v++) await tDel(tx, 'voice_profile', voices[v].id);
      for (var q = 0; q < pending.length; q++) await tDel(tx, 'extraction_pending', pending[q].id);
      for (var n = 0; n < inj.length; n++) await tDel(tx, 'injection_log', inj[n].id);
      if (prof) {
        prof.style_notes = ''; prof.catchphrases = ''; prof.values_notes = ''; prof.persona_text = ''; prof.birth_date = null; prof.updated_at = now;
        await tPut(tx, 'persona_profile', prof);
      }
      var snap = vmMakeSnapshot('self_data', self.id, storesData, prefs, localMap, { label: '清空我的数据' }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'self_data', self.id, now, snap);
      return { lifeDeleted: ownedLife.length, memoryDeleted: ownedMem.length, voiceDeleted: voices.length, snapshotId: snap.id, batchId: snap.batch_id };
    });
  }

  async function clearOthersDataV2() {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var all = await tGetAll(tx, 'persona');
      var self = all.filter(function (p) { return p.kind === 'self'; })[0];
      var others = all.filter(function (p) { return p.kind !== 'self'; });
      var otherIds = {};
      others.forEach(function (p) { otherIds[p.id] = 1; });
      var allLife = await tGetAll(tx, 'life_entry');
      var allMem = await tGetAll(tx, 'memory_item');
      var allLinks = await tGetAll(tx, 'entry_persona_link');
      var allProfiles = await tGetAll(tx, 'persona_profile');
      var allVoice = await tGetAll(tx, 'voice_profile');
      var allPending = await tGetAll(tx, 'extraction_pending');
      var allChat = await tGetAll(tx, 'chat_message');
      var allInj = await tGetAll(tx, 'injection_log');
      var otherOwnedLife = {}, otherOwnedMem = {}, unassigned = {}, sharedMainLife = {}, sharedMainMem = {};
      allLife.forEach(function (r) { if (otherIds[r.owner_persona_id]) otherOwnedLife[r.id] = 1; });
      allMem.forEach(function (r) {
        if (otherIds[r.owner_persona_id]) otherOwnedMem[r.id] = 1;
        if (!r.owner_persona_id) unassigned[r.id] = 1;
      });
      allLinks.forEach(function (l) {
        if (l.role === 'participant' && otherIds[l.persona_id]) {
          if (l.target_type === 'life_entry') sharedMainLife[l.target_id] = 1;
          if (l.target_type === 'memory_item') sharedMainMem[l.target_id] = 1;
        }
      });
      var captures = {
        persona: all.filter(function (p) { return otherIds[p.id]; }),
        persona_profile: allProfiles.filter(function (p) { return otherIds[p.persona_id]; }),
        life_entry: allLife.filter(function (r) { return otherOwnedLife[r.id] || sharedMainLife[r.id]; }),
        memory_item: allMem.filter(function (r) { return otherOwnedMem[r.id] || unassigned[r.id] || sharedMainMem[r.id]; }),
        entry_persona_link: allLinks.filter(function (l) {
          if (otherIds[l.persona_id]) return true;
          if (l.target_type === 'life_entry' && otherOwnedLife[l.target_id]) return true;
          if (l.target_type === 'memory_item' && (otherOwnedMem[l.target_id] || unassigned[l.target_id])) return true;
          return false;
        }),
        voice_profile: allVoice.filter(function (v) { return otherIds[v.persona_id]; }),
        extraction_pending: allPending.filter(function (r) { return !r.owner_persona_id || otherIds[r.owner_persona_id] || (self && r.owner_persona_id !== self.id); }),
        chat_message: allChat.filter(function (r) { return !self || r.target_persona_id !== self.id; }),
        injection_log: allInj.filter(function (r) { return !self || r.persona_id !== self.id; })
      };
      var prefs = await vmGetPrefsTx(tx);
      var localMap = vmCaptureLS(VM_LOCAL_KEYS_OTHER);
      var summary = { personas: 0, life: 0, memory: 0, voice: 0 };
      for (var i = 0; i < others.length; i++) {
        var s = await deletePersonaCore(tx, others[i], { deleteShared: false, writeLog: false }, userId, now, {});
        summary.personas++;
        summary.life += s.lifeDeleted || 0;
        summary.memory += s.memoryDeleted || 0;
        summary.voice += s.voiceDeleted || 0;
      }
      var allMemNow = await tGetAll(tx, 'memory_item');
      var unassignedNow = allMemNow.filter(function (m) { return !m.owner_persona_id; });
      for (var j = 0; j < unassignedNow.length; j++) {
        var lk = await tGetIdx(tx, 'entry_persona_link', 'target', ['memory_item', unassignedNow[j].id]) || [];
        for (var z = 0; z < lk.length; z++) await tDel(tx, 'entry_persona_link', lk[z].id);
        await tDel(tx, 'memory_item', unassignedNow[j].id);
      }
      var pendingNow = await tGetAll(tx, 'extraction_pending');
      for (var p = 0; p < pendingNow.length; p++) {
        if (!pendingNow[p].owner_persona_id || (self && pendingNow[p].owner_persona_id !== self.id)) await tDel(tx, 'extraction_pending', pendingNow[p].id);
      }
      var injNow = await tGetAll(tx, 'injection_log');
      for (var x = 0; x < injNow.length; x++) if (!self || injNow[x].persona_id !== self.id) await tDel(tx, 'injection_log', injNow[x].id);
      var chatNow = await tGetAll(tx, 'chat_message');
      for (var c = 0; c < chatNow.length; c++) if (!self || chatNow[c].target_persona_id !== self.id) await tDel(tx, 'chat_message', chatNow[c].id);
      var prefRec = await tGet(tx, 'meta', 'preferences');
      if (prefRec && prefRec.value) {
        if (self && prefRec.value.activePersonaId && prefRec.value.activePersonaId !== self.id) prefRec.value.activePersonaId = self.id;
        if (prefRec.value.personaVoiceBindings && typeof prefRec.value.personaVoiceBindings === 'object' && self) {
          var keepBind = {};
          if (prefRec.value.personaVoiceBindings[self.id]) keepBind[self.id] = prefRec.value.personaVoiceBindings[self.id];
          prefRec.value.personaVoiceBindings = keepBind;
        }
        await tPut(tx, 'meta', prefRec);
      }
      var snap = vmMakeSnapshot('other_data', null, captures, prefs, localMap, { label: '清空别人数据' }, now, userId);
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'other_data', null, now, snap);
      summary.unassignedDeleted = unassignedNow.length;
      summary.snapshotId = snap.id; summary.batchId = snap.batch_id;
      return summary;
    });
  }

  async function clearAllDataV2() {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var storesData = {};
      for (var i = 0; i < VM_BUSINESS_STORES.length; i++) storesData[VM_BUSINESS_STORES[i]] = (await tGetAll(tx, VM_BUSINESS_STORES[i])) || [];
      var prefs = await vmGetPrefsTx(tx);
      var localMap = vmCaptureLS(VM_LOCAL_KEYS_ALL);
      var snap = vmMakeSnapshot('all', null, storesData, prefs, localMap, { label: '清空全部数据' }, now, userId);
      for (var s = 0; s < VM_BUSINESS_STORES.length; s++) {
        var store = VM_BUSINESS_STORES[s];
        var keys = await reqP(tStore(tx, store).getAllKeys());
        for (var k = 0; k < keys.length; k++) await tDel(tx, store, keys[k]);
      }
      var keepPrefs = { user_id: userId };
      if (prefs.recycleLimit) keepPrefs.recycleLimit = prefs.recycleLimit;
      await tPut(tx, 'meta', { key: 'preferences', value: keepPrefs });
      await vmWriteSnapshot(tx, snap, userId, now);
      await vmLogSoft(tx, userId, 'all', null, now, snap);
      return { cleared: true, snapshotId: snap.id, batchId: snap.batch_id };
    });
  }

  /* ---------- 回收站 / 恢复 / 彻底删除 ---------- */
  async function listRecycleSnapshots() {
    var rows = await withTx(['recycle_snapshot'], 'readonly', function (tx) { return tGetAll(tx, 'recycle_snapshot'); });
    rows = (rows || []).slice().sort(function (a, b) { return String(b.deleted_at || '').localeCompare(String(a.deleted_at || '')); });
    return rows.map(function (s) { var o = Object.assign({}, s); delete o.data; return o; });
  }
  async function restoreRecycleSnapshotV2(id) {
    var userId = await getUserId();
    var now = nowISO();
    var localOps = [];
    var res = await withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var snap = await tGet(tx, 'recycle_snapshot', id);
      if (!snap) throw new Error('快照不存在或已被彻底删除');
      var scope = snap.scope;
      var data = snap.data || {};
      var storesData = data.stores || {};
      if (scope === 'all' || scope === 'pre_import') {
        for (var i = 0; i < VM_BUSINESS_STORES.length; i++) {
          var st = VM_BUSINESS_STORES[i];
          var keys = await reqP(tStore(tx, st).getAllKeys());
          for (var k = 0; k < keys.length; k++) await tDel(tx, st, keys[k]);
        }
        for (var j = 0; j < VM_BUSINESS_STORES.length; j++) {
          var st2 = VM_BUSINESS_STORES[j];
          var rows = storesData[st2] || [];
          if (st2 === 'life_entry') rows = rows.map(migrateLifeEntryRecord);
          for (var r = 0; r < rows.length; r++) await tPut(tx, st2, rows[r]);
        }
        if (data.preferences) await tPut(tx, 'meta', { key: 'preferences', value: data.preferences });
      } else {
        for (var s = 0; s < VM_BUSINESS_STORES.length; s++) {
          var st3 = VM_BUSINESS_STORES[s];
          var rows2 = storesData[st3] || [];
          if (st3 === 'life_entry') rows2 = rows2.map(migrateLifeEntryRecord);
          for (var q = 0; q < rows2.length; q++) await tPut(tx, st3, rows2[q]);
        }
        if (scope === 'self_data' || scope === 'other_data') {
          var allP = await tGetAll(tx, 'persona');
          var self = allP.filter(function (p) { return p.kind === 'self'; })[0];
          var selfId = self ? self.id : null;
          var prefRec = await tGet(tx, 'meta', 'preferences');
          var curPrefs = (prefRec && prefRec.value && typeof prefRec.value === 'object') ? prefRec.value : {};
          var sp = data.preferences || {};
          if (scope === 'self_data' && selfId) {
            var bind = Object.assign({}, curPrefs.personaVoiceBindings || {});
            if (sp.personaVoiceBindings && sp.personaVoiceBindings[selfId]) bind[selfId] = sp.personaVoiceBindings[selfId];
            else delete bind[selfId];
            curPrefs.personaVoiceBindings = bind;
            curPrefs.selfVoiceProfileId = sp.selfVoiceProfileId !== undefined ? sp.selfVoiceProfileId : null;
            if (sp.lastCall) curPrefs.lastCall = sp.lastCall;
          } else if (scope === 'other_data') {
            var bind2 = Object.assign({}, curPrefs.personaVoiceBindings || {});
            if (sp.personaVoiceBindings && typeof sp.personaVoiceBindings === 'object') {
              Object.keys(sp.personaVoiceBindings).forEach(function (k) { if (k !== selfId) bind2[k] = sp.personaVoiceBindings[k]; });
            }
            curPrefs.personaVoiceBindings = bind2;
          }
          await tPut(tx, 'meta', { key: 'preferences', value: curPrefs });
        }
      }
      localOps = vmBuildLocalOps(snap);
      snap.last_restored_at = now;
      snap.restored_count = (snap.restored_count || 0) + 1;
      await tPut(tx, 'recycle_snapshot', snap);
      await tPut(tx, 'deletion_log', {
        id: uid('d_'), user_id: userId, scope: 'restore', target_id: snap.id, deleted_at: now,
        mode: 'restore', batch_id: snap.batch_id, snapshot_scope: snap.scope
      });
      return { restored: true, id: snap.id, scope: snap.scope, batch_id: snap.batch_id };
    });
    vmApplyLocalOps(localOps);
    return res;
  }
  async function permanentlyDeleteSnapshotV2(id) {
    var userId = await getUserId();
    var now = nowISO();
    return withTx(['recycle_snapshot', 'deletion_log'], 'readwrite', async function (tx) {
      var snap = await tGet(tx, 'recycle_snapshot', id);
      if (!snap) return false;
      await tDel(tx, 'recycle_snapshot', id);
      await tPut(tx, 'deletion_log', {
        id: uid('d_'), user_id: userId, scope: 'permanent_delete', target_id: id, deleted_at: now,
        mode: 'manual', batch_id: snap.batch_id, snapshot_scope: snap.scope, summary: snap.summary || null
      });
      return true;
    });
  }
  async function setRecycleLimitV2(limit) {
    var n = parseInt(limit, 10);
    if (!(n >= 1)) throw new Error('回收站保留批次数至少为 1');
    if (n > 100) n = 100;
    var userId = await getUserId();
    var now = nowISO();
    return withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var prefRec = await tGet(tx, 'meta', 'preferences');
      var prefs = (prefRec && prefRec.value && typeof prefRec.value === 'object') ? prefRec.value : {};
      prefs.recycleLimit = n;
      await tPut(tx, 'meta', { key: 'preferences', value: prefs });
      await vmPruneSnapshots(tx, userId, now);
      return n;
    });
  }
  async function logDeletionV2(scope, targetId, meta) {
    var userId = await getUserId();
    var rec = { id: uid('d_'), user_id: userId, scope: scope, target_id: targetId || null, deleted_at: nowISO(), mode: 'event' };
    if (meta && typeof meta === 'object') Object.assign(rec, meta);
    return withTx(['deletion_log'], 'readwrite', function (tx) { return tPut(tx, 'deletion_log', rec); });
  }

  /* ---------- 完整备份导出 / 导入 ---------- */
  async function exportBackupV2() {
    var now = nowISO();
    var userId = await getUserId();
    var stores = await withTx(VM_ALL_STORES, 'readonly', async function (tx) {
      var out = {};
      for (var i = 0; i < VM_ALL_STORES.length; i++) out[VM_ALL_STORES[i]] = (await tGetAll(tx, VM_ALL_STORES[i])) || [];
      out.recycle_snapshot = (out.recycle_snapshot || []).map(vmSanitizeSnapshotForBackup);
      return out;
    });
    var legacyBase = null;
    try {
      var raw = vmReadLS(C.BASE_KEY);
      if (raw) {
        var b = JSON.parse(raw);
        if (b && typeof b === 'object') {
          var settings = Object.assign({}, b.settings || {});
          VM_BACKUP_KEY_FIELDS.forEach(function (k) { settings[k] = ''; });
          legacyBase = { settings: settings, voices: Array.isArray(b.voices) ? b.voices : [], currentVoiceId: b.currentVoiceId || null, messages: [] };
        }
      }
    } catch (e) { legacyBase = null; }
    var uiPrefs = { theme: vmReadLS('vm_theme') || 'dark' };
    var counts = {};
    VM_ALL_STORES.forEach(function (s) { counts[s] = (stores[s] || []).length; });
    return {
      app: 'VoiceMate', backupVersion: 1, appVersion: '2.6.1', formatRevision: 2, exportedAt: now,
      uiPrefs: uiPrefs, counts: counts, checksum: vmChecksum(stores, legacyBase),
      note: '完整备份包含本机人物、时间表、记忆、共同经历关联、声音档案元数据、聊天记录、回收站快照、审计与偏好；不包含任何 API Key / Token；应用不保存录音原始音频，故备份中没有音频文件；克隆音色保存在服务商账号中，恢复后需填写同一账号的 Key 才能使用。请妥善保管本备份文件。',
      keyFieldsExcluded: VM_BACKUP_KEY_FIELDS,
      stores: stores, legacyBase: legacyBase, userId: userId
    };
  }
  /* 完整性校验值（FNV-1a），用于发现文件被截断或改动 */
  function vmChecksum(stores, legacyBase) {
    var s = JSON.stringify([stores, legacyBase || null]), h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16) + ':' + s.length;
  }
  var VM_KEY_PATHS = { persona_profile: 'persona_id', meta: 'key' };
  /* 导入前检查：errors 非空则拒绝导入，warnings 需向用户提示 */
  function inspectBackupV2(backup) {
    var errors = [], warnings = [];
    if (!backup || backup.app !== 'VoiceMate' || backup.backupVersion !== 1 || !backup.stores || typeof backup.stores !== 'object') {
      return { errors: ['不是有效的声伴备份文件'], warnings: warnings };
    }
    var st = backup.stores;
    VM_ALL_STORES.forEach(function (name) {
      var rows = st[name], kp = VM_KEY_PATHS[name] || 'id';
      if (rows === undefined) { warnings.push('缺少数据表 ' + name); return; }
      if (!Array.isArray(rows)) { errors.push('数据表 ' + name + ' 格式错误'); return; }
      if (rows.some(function (r) { return !r || typeof r !== 'object' || r[kp] === undefined || r[kp] === null || r[kp] === ''; })) errors.push('数据表 ' + name + ' 有损坏的记录');
      if (backup.counts && backup.counts[name] !== undefined && backup.counts[name] !== rows.length) errors.push('数据表 ' + name + ' 条数与导出时不符');
    });
    if (!Array.isArray(st.persona) || !st.persona.some(function (p) { return p && p.kind === 'self'; })) errors.push('缺少身份资料');
    if (backup.formatRevision >= 2 && backup.checksum !== vmChecksum(st, backup.legacyBase)) errors.push('校验值不符，文件可能已损坏或被修改');
    if (!errors.length) {
      var ids = {}; st.persona.forEach(function (p) { ids[p.id] = true; });
      var lost = (st.chat_message || []).filter(function (m) { return m.persona_id && !ids[m.persona_id]; }).length;
      if (lost) warnings.push(lost + ' 条聊天记录找不到对应身份');
      var voiceLost = (st.voice_profile || []).filter(function (v) { return v.persona_id && !ids[v.persona_id]; }).length;
      if (voiceLost) warnings.push(voiceLost + ' 个声音档案找不到对应身份');
    }
    return { errors: errors, warnings: warnings };
  }
  async function importBackupV2(backup) {
    if (!backup || typeof backup !== 'object' || backup.app !== 'VoiceMate' || backup.backupVersion !== 1 || !backup.stores || typeof backup.stores !== 'object') {
      throw new Error('备份文件无效或版本不受支持（需要 VoiceMate backupVersion 1）');
    }
    var check = inspectBackupV2(backup);
    if (check.errors.length) throw new Error(check.errors.join('；'));
    var userId = await getUserId();
    var now = nowISO();
    var currentBase = null;
    try { currentBase = JSON.parse(vmReadLS(C.BASE_KEY) || 'null'); } catch (e) { currentBase = null; }
    var keptKeys = {};
    VM_BACKUP_KEY_FIELDS.forEach(function (k) { keptKeys[k] = (currentBase && currentBase.settings && currentBase.settings[k]) ? currentBase.settings[k] : ''; });
    var result = await withTx(VM_ALL_STORES, 'readwrite', async function (tx) {
      var preStoresData = {};
      for (var i = 0; i < VM_BUSINESS_STORES.length; i++) preStoresData[VM_BUSINESS_STORES[i]] = (await tGetAll(tx, VM_BUSINESS_STORES[i])) || [];
      var prePrefs = await vmGetPrefsTx(tx);
      var preLocal = vmCaptureLS(VM_LOCAL_KEYS_ALL);
      var preSnap = vmMakeSnapshot('pre_import', null, preStoresData, prePrefs, preLocal, { label: '导入备份前自动快照' }, now, userId);
      for (var s = 0; s < VM_ALL_STORES.length; s++) {
        var store = VM_ALL_STORES[s];
        var keys = await reqP(tStore(tx, store).getAllKeys());
        for (var k = 0; k < keys.length; k++) await tDel(tx, store, keys[k]);
      }
      var incoming = backup.stores || {};
      for (var s2 = 0; s2 < VM_ALL_STORES.length; s2++) {
        var st = VM_ALL_STORES[s2];
        var rows = Array.isArray(incoming[st]) ? incoming[st] : [];
        if (st === 'life_entry') rows = rows.map(migrateLifeEntryRecord);
        for (var r = 0; r < rows.length; r++) await tPut(tx, st, rows[r]);
      }
      var prefRec = await tGet(tx, 'meta', 'preferences');
      var prefs = (prefRec && prefRec.value && typeof prefRec.value === 'object') ? prefRec.value : {};
      if (!prefs.user_id) prefs.user_id = userId;
      await tPut(tx, 'meta', { key: 'preferences', value: prefs });
      await tPut(tx, 'meta', { key: 'migration_v2_done', value: '1' });
      await tPut(tx, 'meta', { key: 'chat_v2_migrated', value: '1' });
      await tPut(tx, 'recycle_snapshot', preSnap);
      await vmPruneSnapshots(tx, userId, now);
      await tPut(tx, 'deletion_log', {
        id: uid('d_'), user_id: userId, scope: 'restore', target_id: 'import', deleted_at: now,
        mode: 'import', pre_import_snapshot_id: preSnap.id, backup_exported_at: backup.exportedAt || null
      });
      return { imported: true, preImportSnapshotId: preSnap.id, importedAt: now };
    });
    if (backup.legacyBase && typeof backup.legacyBase === 'object') {
      var lb = backup.legacyBase;
      var newBase = {
        settings: vmKeepLocalEndpoints(Object.assign({}, lb.settings || {}, keptKeys), currentBase && currentBase.settings),
        voices: Array.isArray(lb.voices) ? lb.voices : [],
        currentVoiceId: lb.currentVoiceId || null,
        messages: []
      };
      vmWriteLS(C.BASE_KEY, JSON.stringify(newBase));
    } else {
      try {
        var raw = vmReadLS(C.BASE_KEY);
        if (raw) { var b = JSON.parse(raw); b.messages = []; vmWriteLS(C.BASE_KEY, JSON.stringify(b)); }
      } catch (e) {}
    }
    if (backup.uiPrefs && backup.uiPrefs.theme) vmWriteLS('vm_theme', backup.uiPrefs.theme);
    vmWriteLS(C.LEGACY_LIFE_KEY, null);
    vmWriteLS(C.LEGACY_MEMORY_KEY, null);
    return result;
  }

  window.VoiceDB = {
    setPersonaAvatar: setPersonaAvatar,
    uid: uid, isYMD: isYMD,
    init: openDB, close: function () { dbPromise = null; },
    getMeta: getMeta, setMeta: setMeta, getPreferences: getPreferences, setPreferences: setPreferences, getUserId: getUserId,
    listPersonas: listPersonas, getPersona: getPersona, getSelfPersona: getSelfPersona, ensureSelfPersona: ensureSelfPersona,
    savePersona: savePersona, revokeConsent: revokeConsent,
    getPersonaProfile: getPersonaProfile, savePersonaProfile: savePersonaProfile,
    saveLifeEntry: saveLifeEntry, getLifeEntry: getLifeEntry, listOwnedLifeEntries: listOwnedLifeEntries,
    deleteLifeEntry: deleteLifeEntryV2, clearLifeEntriesForPersona: clearLifeEntriesForPersonaV2, clearLifeEventsForPersona: clearLifeEventsForPersonaV2,
    saveMemoryItem: saveMemoryItem, listOwnedMemoryItems: listOwnedMemoryItems, listUnassignedMemories: listUnassignedMemories,
    deleteMemoryItem: deleteMemoryItemV2, assignMemoryOwner: assignMemoryOwner,
    addSharedLink: addSharedLink, removeSharedLink: removeSharedLink, listSharedForPersona: listSharedForPersona,
    listLinksForTarget: listLinksForTarget, listLifeEntriesForPersona: listLifeEntriesForPersona, listMemoryItemsForPersona: listMemoryItemsForPersona,
    syncSharedParticipants: syncSharedParticipants,
    listVoiceProfiles: listVoiceProfiles, saveVoiceProfile: saveVoiceProfile,
    getVoiceProfile: getVoiceProfile, updateVoiceProfile: updateVoiceProfile, deleteVoiceProfile: deleteVoiceProfileV2,
    deletePersonaCascade: deletePersonaCascadeV2, clearMyData: clearMyDataV2, clearOthersData: clearOthersDataV2, clearAllData: clearAllDataV2,
    logDeletion: logDeletionV2, listDeletionLogs: listDeletionLogs, logInjection: logInjection, listInjectionLogs: listInjectionLogs,
    listRecycleSnapshots: listRecycleSnapshots, restoreRecycleSnapshot: restoreRecycleSnapshotV2,
    permanentlyDeleteSnapshot: permanentlyDeleteSnapshotV2, setRecycleLimit: setRecycleLimitV2,
    exportBackup: exportBackupV2, importBackup: importBackupV2, inspectBackup: inspectBackupV2,
    listChatMessages: listChatMessages, replaceChatMessages: replaceChatMessages,
    listExtractionPending: listExtractionPending, getExtractionPending: getExtractionPending, addExtractionPending: addExtractionPending,
    deleteExtractionPending: deleteExtractionPendingV2, confirmExtractionPending: confirmExtractionPending,
    importLegacyRows: importLegacyRows, getCounts: getCounts
  };
})();
