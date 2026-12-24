/* 声伴 VoiceMate · 旧版 localStorage → v2 IndexedDB 迁移（P0）
 * - 事务导入；失败回滚且旧键保留；
 * - 成功后删除旧 life/memory 键（旧副本物理移除，避免残留敏感数据）；旧 voicemate_v1 保留给主应用使用；
 * - 未授权人物不迁移（skipped），此时保留旧 memory 键并警告，供用户处理；
 * - 幂等：meta.migration_v2_done。
 */
(function () {
  'use strict';
  if (window.VoiceMigrate) return;
  var C = window.VoiceConst;
/*
 * 声伴 VoiceMate · 旧版 localStorage 数据 → v2 行数据映射脚本（纯转换函数，可单测）
 * 输入：当前 v1.1.0 的三个 localStorage 值（已 JSON.parse），输出：符合 schema_v2.sql 的行集合。
 * 说明：本文件只负责把旧数据结构转换为 v2 行；写入由 P0 的 js/db.js 事务中完成，
 *       旧 localStorage 键保留为备份，直到用户确认或清空。
 */
var CONSENT_TEXT_VER = 'legacy-v1.1';
const PROVIDER_DEFAULT_MODEL = {
  siliconflow: 'FunAudioLLM/CosyVoice2-0.5B',
  minimax: 'speech-2.8-turbo',
  stepfun: 'stepaudio-3-tts',
  elevenlabs: 'eleven_multilingual_v2'
};

function isYMD(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
function clampImp(v) { v = parseInt(v, 10); return v >= 1 && v <= 5 ? v : 3; }

/**
 * @param {object} input
 * @param {object|null} input.baseState   localStorage['voicemate_v1']
 * @param {object|null} input.lifeState   localStorage['voicemate_life_v1']
 * @param {object|null} input.memoryState localStorage['voicemate_memory_v1']
 * @param {string} [input.userId]         可指定；否则取旧状态 userId 或 'local-user'
 * @param {string} [input.now]            默认 new Date().toISOString()
 * @returns {{rows: object, skipped: Array, warnings: Array, backupKeys: string[], preferences: object}}
 */
function migrateLegacyV1ToV2(input) {
  input = input || {};
  const baseState = input.baseState || null;
  const lifeState = input.lifeState || null;
  const memoryState = input.memoryState || null;
  const now = input.now || new Date().toISOString();
  const warnings = [];
  const skipped = [];
  const rows = {
    persona: [], life_entry: [], memory_item: [], entry_persona_link: [],
    voice_profile: [], persona_profile: [], injection_log: [], deletion_log: []
  };

  const legacyUserIds = [memoryState && memoryState.userId, lifeState && lifeState.userId].filter(Boolean);
  if (legacyUserIds.length > 1 && new Set(legacyUserIds).size > 1) {
    warnings.push('旧 life/memory 的 userId 不一致，统一使用 memoryState.userId');
  }
  const userId = input.userId || legacyUserIds[0] || 'local-user';
  const selfId = 'self_' + userId;

  // 1) 我的分身（self）
  rows.persona.push({
    id: selfId, user_id: userId, kind: 'self', display_name: '我', relation: '',
    avatar_url: '', is_public: 0, consent_confirmed: 1, consent_at: now,
    consent_text_ver: 'self-local', created_at: now, updated_at: now
  });
  rows.persona_profile.push({
    persona_id: selfId, style_notes: '', catchphrases: '', values_notes: '',
    birth_date: lifeState && isYMD(lifeState.birthDate) ? lifeState.birthDate : null,
    updated_at: now
  });

  // 2) 别人：旧 memory.people → persona（consent 必须已确认并留痕；未确认的隔离不入库）
  const personaIdSet = new Set([selfId]);
  const oldPeople = memoryState && Array.isArray(memoryState.people) ? memoryState.people : [];
  for (const p of oldPeople) {
    if (!p || !p.id || !String(p.display_name || '').trim()) { skipped.push({ type: 'persona', id: p && p.id, reason: 'invalid' }); continue; }
    if (!p.consent_confirmed) {
      skipped.push({ type: 'persona', id: p.id, reason: 'consent_not_confirmed', keptInLegacyBackup: true });
      warnings.push('人物「' + p.display_name + '」缺少授权确认，未迁移为活跃人物，请回到旧数据确认后手动处理');
      continue;
    }
    personaIdSet.add(p.id);
    rows.persona.push({
      id: p.id, user_id: userId,
      kind: p.person_type === 'real' ? 'other_real' : 'other_ai',
      display_name: String(p.display_name).trim().slice(0, 24),
      relation: String(p.relation || '').slice(0, 20),
      avatar_url: typeof p.avatar_url === 'string' && /^data:image\//.test(p.avatar_url) ? p.avatar_url : '',
      is_public: 0, consent_confirmed: 1,
      consent_at: p.created_at || p.consent_at || now, // 旧版创建时即强制勾选授权，用创建时间留痕
      consent_text_ver: CONSENT_TEXT_VER,
      created_at: p.created_at || now, updated_at: now
    });
    rows.persona_profile.push({
      persona_id: p.id, style_notes: '', catchphrases: '', values_notes: '',
      birth_date: null, updated_at: now
    });
  }

  // 3) 旧记忆 → memory_item（找不到有效人物的进入未归属池，不猜归属）
  const oldMemories = memoryState && Array.isArray(memoryState.memories) ? memoryState.memories : [];
  for (const m of oldMemories) {
    if (!m || !m.id || !String(m.content || '').trim()) { skipped.push({ type: 'memory_item', id: m && m.id, reason: 'invalid' }); continue; }
    let owner = m.person_id || null;
    if (owner && !personaIdSet.has(owner)) {
      warnings.push('记忆 ' + m.id + ' 的原人物未迁移（可能缺少授权），先进入未归属池');
      owner = null;
    }
    rows.memory_item.push({
      id: m.id, user_id: userId, owner_persona_id: owner,
      content: String(m.content).replace(/\s+/g, ' ').trim().slice(0, 800),
      occurred_at: isYMD(m.occurred_at) ? m.occurred_at : now.slice(0, 10),
      importance: clampImp(m.importance),
      source: ['manual', 'extracted', 'imported'].includes(m.source) ? m.source : 'manual',
      embedding: null, visibility: 'private', is_shared: 0, detached_note: null,
      created_at: m.created_at || now, updated_at: m.updated_at || now
    });
  }

  // 4) 旧时间表 → life_entry（归属我的分身；旧数据都是个人记录，is_shared=0）
  const oldEntries = lifeState && Array.isArray(lifeState.entries) ? lifeState.entries : [];
  for (const e of oldEntries) {
    if (!e || !e.id || !['countdown', 'elapsed', 'event'].includes(e.entry_type)) {
      skipped.push({ type: 'life_entry', id: e && e.id, reason: 'invalid' }); continue;
    }
    const isCountdown = e.entry_type === 'countdown';
    const dateOk = isCountdown ? isYMD(e.target_date) : isYMD(e.occurred_at);
    if (!dateOk) { skipped.push({ type: 'life_entry', id: e.id, reason: 'invalid_date' }); continue; }
    rows.life_entry.push({
      id: e.id, user_id: userId, owner_persona_id: selfId, entry_type: e.entry_type,
      title: String(e.title || '未命名').slice(0, 60),
      content: String(e.content || '').slice(0, 4000),
      occurred_at: isCountdown ? null : e.occurred_at,
      target_date: isCountdown ? e.target_date : null,
      repeat_yearly: e.entry_type === 'elapsed' ? 0 : (e.repeat_yearly ? 1 : 0),
      media_urls: JSON.stringify(Array.isArray(e.media_urls) ? e.media_urls.slice(0, 2) : []),
      emotion: String(e.emotion || '').slice(0, 16),
      tags: JSON.stringify(Array.isArray(e.tags) ? e.tags.slice(0, 8) : []),
      visibility: 'private', converted_from: e.converted_from || null,
      is_shared: 0, detached_note: null,
      created_at: e.created_at || now, updated_at: e.updated_at || now
    });
  }

  // 5) 旧版已克隆声音 → 我的 voice_profile（ready）；内置预设音色不迁移为档案
  const oldVoices = baseState && Array.isArray(baseState.voices) ? baseState.voices : [];
  for (const v of oldVoices) {
    if (!v || !v.id || v.builtin) continue;
    const provider = ['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].includes(v.provider) ? v.provider : 'siliconflow';
    rows.voice_profile.push({
      id: 'legacy_voice_' + v.id, user_id: userId, persona_id: selfId, name: String(v.name || '声音').slice(0, 30),
      sample_refs: '[]', sample_text_ref: null,
      provider, provider_voice_id: String(v.voice || ''),
      model_ref: PROVIDER_DEFAULT_MODEL[provider],
      status: 'ready', consent_confirmed: 1,
      consent_at: v.createdAt ? new Date(v.createdAt).toISOString() : now,
      consent_text_ver: CONSENT_TEXT_VER,
      created_at: v.createdAt ? new Date(v.createdAt).toISOString() : now,
      updated_at: now, last_error: null
    });
  }

  // 6) 旧 meta.lastCall 无对应表，作为 app 偏好保留（用于“距上次通话天数”初始化）
  const preferences = {
    lastCall: memoryState && memoryState.meta && memoryState.meta.lastCall ? memoryState.meta.lastCall : {},
    currentVoiceId: baseState ? baseState.currentVoiceId || null : null
  };

  return {
    rows, skipped, warnings, preferences, userId,
    backupKeys: ['voicemate_v1', 'voicemate_life_v1', 'voicemate_memory_v1']
  };
}

  function safeParse(raw) { try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; } }

  async function run() {
    await VoiceDB.init();
    var done = await VoiceDB.getMeta('migration_v2_done');
    if (done === '1') return { alreadyDone: true };
    var baseRaw = null, lifeRaw = null, memRaw = null;
    try {
      baseRaw = localStorage.getItem(C.BASE_KEY);
      lifeRaw = localStorage.getItem(C.LEGACY_LIFE_KEY);
      memRaw = localStorage.getItem(C.LEGACY_MEMORY_KEY);
    } catch (e) {}
    var res = migrateLegacyV1ToV2({
      baseState: safeParse(baseRaw),
      lifeState: safeParse(lifeRaw),
      memoryState: safeParse(memRaw),
      now: new Date().toISOString()
    });
    res.preferences.user_id = res.userId;
    // 若旧数据中没有任何偏好，也写入 user_id，保证 self persona id 稳定
    if (!res.rows.persona.length) {
      // 理论上 converter 总会生成 self；兜底
      var now = new Date().toISOString();
      res.rows.persona.push({ id: 'self_' + res.userId, user_id: res.userId, kind: 'self', display_name: '我', relation: '', avatar_url: '', is_public: 0, consent_confirmed: 1, consent_at: now, consent_text_ver: 'self-local', created_at: now, updated_at: now });
      res.rows.persona_profile.push({ persona_id: 'self_' + res.userId, style_notes: '', catchphrases: '', values_notes: '', birth_date: null, updated_at: now });
    }
    await VoiceDB.importLegacyRows(res.rows, res.preferences);
    // 成功后写入迁移标记与警告
    await VoiceDB.setMeta('migration_v2_done', '1');
    await VoiceDB.setMeta('migration_v2_at', new Date().toISOString());
    var shownWarnings = (res.warnings || []).filter(function (w) { return String(w).indexOf('userId') < 0; });
    await VoiceDB.setMeta('migration_v2_warnings', JSON.stringify(shownWarnings));
    await VoiceDB.setMeta('migration_v2_skipped', JSON.stringify(res.skipped || []));
    // 旧 life/memory 键：成功迁移后删除；若存在被跳过的人物则保留旧 memory 键并警告
    try {
      if (lifeRaw != null) localStorage.removeItem(C.LEGACY_LIFE_KEY);
      if (memRaw != null && !(res.skipped && res.skipped.some(function (x) { return x.type === 'persona'; }))) {
        localStorage.removeItem(C.LEGACY_MEMORY_KEY);
      }
    } catch (e) {}
    return res;
  }

  window.VoiceMigrate = {
    migrateLegacyV1ToV2: migrateLegacyV1ToV2,
    run: run
  };
})();
