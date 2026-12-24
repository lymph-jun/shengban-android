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

  /* ---------------- 打开/升级数据库 ---------------- */
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('当前环境不支持本地数据库 IndexedDB')); return; }
      var req;
      try { req = indexedDB.open(C.DB_NAME, C.DB_VERSION); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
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
        profile = { persona_id: existing.id, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, updated_at: nowISO() };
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
      if (!prof) await tPut(tx, 'persona_profile', { persona_id: rec.id, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, updated_at: now });
      return rec;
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
    return p || { persona_id: personaId, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, updated_at: null };
  }
  async function savePersonaProfile(personaId, patch) {
    patch = patch || {};
    return withTx(['persona_profile', 'persona'], 'readwrite', async function (tx) {
      var persona = await tGet(tx, 'persona', personaId);
      if (!persona) throw new Error('人物不存在');
      var cur = await tGet(tx, 'persona_profile', personaId) || { persona_id: personaId, style_notes: '', catchphrases: '', values_notes: '', birth_date: null };
      var next = {
        persona_id: personaId,
        style_notes: patch.style_notes !== undefined ? String(patch.style_notes || '').slice(0, 500) : String(cur.style_notes || ''),
        catchphrases: patch.catchphrases !== undefined ? String(patch.catchphrases || '').slice(0, 500) : String(cur.catchphrases || ''),
        values_notes: patch.values_notes !== undefined ? String(patch.values_notes || '').slice(0, 500) : String(cur.values_notes || ''),
        birth_date: patch.birth_date !== undefined ? (isYMD(patch.birth_date) ? patch.birth_date : null) : (cur.birth_date || null),
        updated_at: nowISO()
      };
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
    var occurred = type === 'countdown' ? null : (isYMD(e.occurred_at) ? e.occurred_at : null);
    var target = type === 'countdown' ? (isYMD(e.target_date) ? e.target_date : null) : null;
    if (type === 'countdown' && !target) throw new Error('请选择有效的目标日期');
    if (type !== 'countdown' && !occurred) throw new Error(type === 'elapsed' ? '请选择有效的起点日期' : '请选择有效的发生日期');
    if (!e.owner_persona_id) throw new Error('缺少归属人物');
    return {
      id: typeof e.id === 'string' && e.id ? e.id : uid('l_'),
      user_id: userId,
      owner_persona_id: e.owner_persona_id,
      entry_type: type,
      title: title,
      content: String(e.content == null ? '' : e.content).slice(0, 4000),
      occurred_at: occurred,
      target_date: target,
      repeat_yearly: type === 'elapsed' ? 0 : (e.repeat_yearly ? 1 : 0),
      media_urls: JSON.stringify(cleanMedia(e.media_urls)),
      emotion: String(e.emotion == null ? '' : e.emotion).trim().slice(0, 16),
      tags: JSON.stringify(cleanTags(e.tags)),
      visibility: 'private',
      converted_from: typeof e.converted_from === 'string' && e.converted_from ? e.converted_from : null,
      is_shared: e.is_shared ? 1 : 0,
      detached_note: typeof e.detached_note === 'string' && e.detached_note.trim() ? e.detached_note.trim().slice(0, 200) : null,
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
        prof.style_notes = ''; prof.catchphrases = ''; prof.values_notes = ''; prof.birth_date = null; prof.updated_at = now;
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
      await putAll('life_entry', rows.life_entry);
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

  window.VoiceDB = {
    uid: uid, isYMD: isYMD,
    init: openDB, close: function () { dbPromise = null; },
    getMeta: getMeta, setMeta: setMeta, getPreferences: getPreferences, setPreferences: setPreferences, getUserId: getUserId,
    listPersonas: listPersonas, getPersona: getPersona, getSelfPersona: getSelfPersona, ensureSelfPersona: ensureSelfPersona,
    savePersona: savePersona, revokeConsent: revokeConsent,
    getPersonaProfile: getPersonaProfile, savePersonaProfile: savePersonaProfile,
    saveLifeEntry: saveLifeEntry, getLifeEntry: getLifeEntry, listOwnedLifeEntries: listOwnedLifeEntries,
    deleteLifeEntry: deleteLifeEntry, clearLifeEntriesForPersona: clearLifeEntriesForPersona,
    saveMemoryItem: saveMemoryItem, listOwnedMemoryItems: listOwnedMemoryItems, listUnassignedMemories: listUnassignedMemories,
    deleteMemoryItem: deleteMemoryItem, assignMemoryOwner: assignMemoryOwner,
    addSharedLink: addSharedLink, removeSharedLink: removeSharedLink, listSharedForPersona: listSharedForPersona,
    listLinksForTarget: listLinksForTarget, listLifeEntriesForPersona: listLifeEntriesForPersona, listMemoryItemsForPersona: listMemoryItemsForPersona,
    syncSharedParticipants: syncSharedParticipants,
    listVoiceProfiles: listVoiceProfiles, saveVoiceProfile: saveVoiceProfile,
    getVoiceProfile: getVoiceProfile, updateVoiceProfile: updateVoiceProfile, deleteVoiceProfile: deleteVoiceProfile,
    deletePersonaCascade: deletePersonaCascade, clearMyData: clearMyData, clearOthersData: clearOthersData, clearAllData: clearAllData,
    logDeletion: logDeletion, listDeletionLogs: listDeletionLogs, logInjection: logInjection, listInjectionLogs: listInjectionLogs,
    listChatMessages: listChatMessages, replaceChatMessages: replaceChatMessages,
    listExtractionPending: listExtractionPending, getExtractionPending: getExtractionPending, addExtractionPending: addExtractionPending,
    deleteExtractionPending: deleteExtractionPending, confirmExtractionPending: confirmExtractionPending,
    importLegacyRows: importLegacyRows, getCounts: getCounts
  };
})();
