/* 声伴 VoiceMate · 数据清空管理员（P0）
 * 所有清空 = 物理删除 + deletion_log 审计；不保留可恢复副本（仅 deletion_log 审计保留）。
 */
(function () {
  'use strict';
  if (window.VoiceAdmin) return;
  var C = window.VoiceConst;

  function removeLegacyKeys(keys) {
    try { keys.forEach(function (k) { if (k) localStorage.removeItem(k); }); } catch (e) {}
  }
  function stripVoicesFromBase() {
    try {
      var raw = localStorage.getItem(C.BASE_KEY);
      if (!raw) return;
      var b = JSON.parse(raw);
      if (b && typeof b === 'object') {
        b.voices = [];
        b.currentVoiceId = null;
        localStorage.setItem(C.BASE_KEY, JSON.stringify(b));
      }
    } catch (e) {}
  }
  async function clearMy() {
    var res = await VoiceDB.clearMyData();
    // 旧版声音列表在主应用的 voicemate_v1.voices 中，也一并物理清除；保留设置/Key/聊天记录
    stripVoicesFromBase();
    removeLegacyKeys([C.LEGACY_LIFE_KEY, C.LEGACY_LIFE_KEY + '_backup_v2', 'voicemate_life_v1', 'voicemate_life_mock_v1']);
    try {
      var self = await VoiceDB.getSelfPersona();
      var prefs = await VoiceDB.getPreferences();
      var bindings = (prefs && prefs.personaVoiceBindings) || {};
      if (self && bindings[self.id]) delete bindings[self.id];
      await VoiceDB.setPreferences({ lastCall: {}, activePersonaId: null, selfVoiceProfileId: null, personaVoiceBindings: bindings });
    } catch (e) {}
    return res;
  }
  async function clearOthers() {
    var res = await VoiceDB.clearOthersData();
    // 旧 memory 备份键（含被跳过/未归属的旧数据）物理删除
    removeLegacyKeys([C.LEGACY_MEMORY_KEY, C.LEGACY_MEMORY_KEY + '_backup_v2', 'voicemate_memory_v1', 'voicemate_memory_mock_v1']);
    return res;
  }
  async function clearAll() {
    var res = await VoiceDB.clearAllData();
    // 物理删除所有本地设置/Key/聊天记录/旧备份（deletion_log 保留在 IndexedDB 中）
    removeLegacyKeys([
      C.BASE_KEY, C.LEGACY_LIFE_KEY, C.LEGACY_MEMORY_KEY,
      'voicemate_v1', 'voicemate_mock_v3',
      'voicemate_life_v1', 'voicemate_life_mock_v1',
      'voicemate_memory_v1', 'voicemate_memory_mock_v1',
      'voicemate_v1_backup_v2', 'voicemate_life_v1_backup_v2', 'voicemate_memory_v1_backup_v2'
    ]);
    try { await VoiceDB.setPreferences({}); } catch (e) {}
    return res;
  }
  window.VoiceAdmin = { clearMy: clearMy, clearOthers: clearOthers, clearAll: clearAll };
})();
