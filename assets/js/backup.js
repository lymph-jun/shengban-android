/* 声伴 VoiceMate · 完整备份导出 / 导入（纯本地，不联网） */
(function () {
  'use strict';
  if (window.Backup) return;
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function stamp() { var d = new Date(); return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()); }
  function filename() { return 'VoiceMate-backup-' + stamp() + '.json'; }
  function fmtTime(iso) { try { var d = new Date(iso); if (isNaN(d.getTime())) return String(iso || ''); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); } catch (e) { return String(iso || ''); } }

  async function exportNow() {
    try {
      var data = await VoiceDB.exportBackup();
      var json = JSON.stringify(data, null, 2);
      var name = filename();
      var nativeRes = null;
      try {
        if (window.VoiceMateNative && typeof window.VoiceMateNative.saveBackup === 'function') {
          nativeRes = window.VoiceMateNative.saveBackup(name, json);
        }
      } catch (e) { nativeRes = null; }
      if (nativeRes && String(nativeRes).indexOf('OK:') === 0) {
        var path = String(nativeRes).slice(3);
        VoiceUI.toast('完整备份已保存到本机：' + path + '（不包含 API Key/Token）', 'ok');
        return { ok: true, native: true, path: path, filename: name };
      }
      if (nativeRes && String(nativeRes).indexOf('ERROR:') === 0) {
        VoiceUI.toast('导出失败：' + String(nativeRes).slice(6), 'error');
        return { ok: false, error: String(nativeRes).slice(6) };
      }
      // 浏览器 / 网页回退：生成下载文件（纯本地）
      var blob = new Blob([json], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      setTimeout(function () { try { a.remove(); URL.revokeObjectURL(url); } catch (e) {} }, 1200);
      VoiceUI.toast('已生成本地备份文件：' + name + '（不包含 API Key/Token）', 'ok');
      return { ok: true, native: false, filename: name };
    } catch (err) {
      VoiceUI.toast('导出失败：' + ((err && err.message) || err), 'error');
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  async function importFile(file) {
    if (!file) return { ok: false, error: '未选择备份文件' };
    try {
      var text = await file.text();
      var obj = JSON.parse(text);
      var check = VoiceDB.inspectBackup(obj);
      if (check.errors.length) throw new Error(check.errors.join('；'));
      var st = obj.stores || {};
      var counts = [];
      var labels = { persona: '人物', life_entry: '时间表', memory_item: '记忆', voice_profile: '声音档案', chat_message: '聊天记录', recycle_snapshot: '回收站快照', deletion_log: '审计记录' };
      Object.keys(labels).forEach(function (k) { if (Array.isArray(st[k]) && st[k].length) counts.push(labels[k] + ' ' + st[k].length); });
      var msg = '备份导出时间：' + fmtTime(obj.exportedAt) + '\n内容：' + (counts.length ? counts.join(' · ') : '空备份') + '\n\n导入后会替换当前本机的全部数据；导入前会自动为当前数据创建一份可恢复快照（在回收站可恢复）。备份不包含 API Key/Token，本机当前已填写的 Key 会保留。';
      msg += '\n\n备份不含录音音频；克隆音色需填写原服务商账号的 Key 才能使用。';
      // 接口地址决定 Key 发往哪里，与本机不同就明确告知
      var cur = {}; try { cur = JSON.parse(localStorage.getItem(window.VoiceConst.BASE_KEY) || '{}').settings || {}; } catch (e) {}
      var inc = (obj.legacyBase && obj.legacyBase.settings) || {};
      var hasKey = ['sfKey', 'mmKey', 'stepKey', 'elKey', 'llmKey', 'sttKey'].some(function (k) { return !!cur[k]; });
      var diff = [['llmBase', '大模型'], ['sttBase', '语音识别']].filter(function (f) { return inc[f[0]] && inc[f[0]] !== cur[f[0]]; });
      if (diff.length) {
        msg += '\n\n' + diff.map(function (f) {
          return f[1] + '接口地址：备份里是 ' + inc[f[0]] + (hasKey ? '，将继续使用本机地址。' : '。填写 Key 前请确认这是你信任的地址。');
        }).join('\n');
      }
      if (check.warnings.length) msg += '\n\n注意：' + check.warnings.join('；');
      var ok = await VoiceUI.confirm({ title: '导入完整备份并恢复？', message: msg, okText: '导入并恢复' });
      if (!ok) return { ok: false, cancelled: true };
      var res = await VoiceDB.importBackup(obj);
      VoiceUI.toast('备份导入成功，正在重新加载…', 'ok');
      setTimeout(function () { location.reload(); }, 800);
      return { ok: true, result: res };
    } catch (err) {
      VoiceUI.toast('导入失败：' + ((err && err.message) || err), 'error');
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  window.Backup = { exportNow: exportNow, importFile: importFile, filename: filename };
})();
