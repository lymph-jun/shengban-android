/* 声伴 VoiceMate · v2 公共常量（P0） */
(function () {
  'use strict';
  if (window.VoiceConst) return;
  var MOCK = /[?&]mock=1/.test(location.search);
  window.VoiceConst = {
    IS_MOCK: MOCK,
    DB_NAME: MOCK ? 'voicemate_v2_mock' : 'voicemate_v2',
    DB_VERSION: 2,
    CONSENT_TEXT_VER: '2026-12-24-v1',
    SELF_CONSENT_TEXT_VER: 'self-local',
    LEGACY_CONSENT_TEXT_VER: 'legacy-v1.1',
    BASE_KEY: MOCK ? 'voicemate_mock_v3' : 'voicemate_v1',
    LEGACY_LIFE_KEY: MOCK ? 'voicemate_life_mock_v1' : 'voicemate_life_v1',
    LEGACY_MEMORY_KEY: MOCK ? 'voicemate_memory_mock_v1' : 'voicemate_memory_v1',
    STORES: {
      persona: 'persona',
      life_entry: 'life_entry',
      memory_item: 'memory_item',
      entry_persona_link: 'entry_persona_link',
      voice_profile: 'voice_profile',
      persona_profile: 'persona_profile',
      injection_log: 'injection_log',
      deletion_log: 'deletion_log',
      extraction_pending: 'extraction_pending',
      meta: 'meta'
    },
    TIME_FORMATS: [
      { id: 'ymd', label: '年月日' },
      { id: 'ymd_week', label: '年月周天' },
      { id: 'ym', label: '年月' },
      { id: 'md', label: '月日' },
      { id: 'days_only', label: '仅天数' },
      { id: 'scifi', label: '科幻紧凑' }
    ]
  };
})();
