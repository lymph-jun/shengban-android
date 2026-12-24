/* 声伴 VoiceMate · 人物/分身领域逻辑（P0）
 * 强制他人信息授权留痕；默认私有；不涉及任何 API Key。
 */
(function () {
  'use strict';
  if (window.Persona) return;
  var C = window.VoiceConst;
  function nowISO() { return new Date().toISOString(); }

  async function ensureSelf() {
    return VoiceDB.ensureSelfPersona();
  }
  async function listAll() {
    return VoiceDB.listPersonas();
  }
  async function listOthers() {
    var all = await VoiceDB.listPersonas();
    return all.filter(function (p) { return p.kind !== 'self'; });
  }
  async function get(id) { return VoiceDB.getPersona(id); }
  function isAuthorized(p) {
    return !!p && (p.kind === 'self' || p.consent_confirmed === 1);
  }
  async function save(data) {
    if (!data) throw new Error('人物信息无效');
    var kind = data.kind === 'real' || data.kind === 'other_real' ? 'other_real' : 'other_ai';
    var name = String(data.display_name || '').trim();
    if (!name) throw new Error('请填写人物名称');
    if (!data.consent_confirmed) throw new Error('涉及他人信息，必须先勾选授权确认');
    var existing = data.id ? await VoiceDB.getPersona(data.id) : null;
    if (existing && existing.kind === 'self') throw new Error('我的分身固定创建，不能在此修改');
    var now = nowISO();
    var consentFresh = !existing || existing.consent_confirmed !== 1;
    var rec = {
      id: existing ? existing.id : undefined,
      kind: kind,
      display_name: name.slice(0, 24),
      relation: String(data.relation || '').trim().slice(0, 20),
      avatar_url: existing ? existing.avatar_url || '' : '',
      consent_confirmed: 1,
      consent_at: consentFresh ? now : (existing.consent_at || now),
      consent_text_ver: consentFresh ? C.CONSENT_TEXT_VER : (existing.consent_text_ver || C.CONSENT_TEXT_VER),
      created_at: existing ? existing.created_at : now
    };
    return VoiceDB.savePersona(rec);
  }
  async function revoke(id) {
    return VoiceDB.revokeConsent(id);
  }
  async function remove(id, opts) {
    return VoiceDB.deletePersonaCascade(id, opts || {});
  }
  function uid(prefix) { return VoiceDB.uid(prefix); }

  window.Persona = {
    ensureSelf: ensureSelf, listAll: listAll, listOthers: listOthers, get: get,
    save: save, revoke: revoke, remove: remove, isAuthorized: isAuthorized, uid: uid,
    CONSENT_TEXT: '我确认已获得该对象明确授权，或有权记录这些信息（真人对方须有权使用对方信息与声音）；仅用于本机私人记录，不公开传播。'
  };
})();
