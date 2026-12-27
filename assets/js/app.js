/*
 * 声伴 VoiceMate · 界面与业务逻辑
 * 纯前端静态页面：录音/上传 → 截取片段 → 声音克隆 → 文字/语音聊天 → 语音通话
 */
(function () {
  'use strict';

  var API = window.VoiceAPI;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var MOCK_MODE = /[?&]mock=1/.test(location.search);
  var LS_KEY = MOCK_MODE ? 'voicemate_mock_v3' : 'voicemate_v1';

  var DEFAULT_SETTINGS = {
    cloneProvider: 'siliconflow',
    sfKey: '', mmKey: '', stepKey: '', elKey: '',
    mmModel: 'speech-2.8-turbo', elModel: 'eleven_multilingual_v2',
    speed: 1,
    llmBase: 'https://api.deepseek.com', llmKey: '', llmModel: 'deepseek-chat',
    sttMode: 'api', sttBase: 'https://api.siliconflow.cn/v1', sttKey: '', sttModel: 'FunAudioLLM/SenseVoiceSmall',
    personaName: '小伴',
    personaDesc: '',
    autoSpeak: true
  };

  var PROVIDER_INFO = {
    siliconflow: {
      label: '硅基流动',
      needsTranscript: true,
      cloneHint: ''
    },
    minimax: {
      label: 'MiniMax',
      needsTranscript: false,
      cloneHint: '需先实名认证'
    },
    stepfun: {
      label: 'StepFun',
      needsTranscript: false,
      cloneHint: ''
    },
    elevenlabs: {
      label: 'ElevenLabs',
      needsTranscript: false,
      cloneHint: ''
    }
  };

  var LLM_PRESETS = {
    deepseek: { base: 'https://api.deepseek.com', model: 'deepseek-chat' },
    siliconflow: { base: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
    minimax: { base: 'https://api.minimax.cn/v1', model: 'MiniMax-M3.1-Flash' },
    stepfun: { base: 'https://api.stepfun.com/v1', model: 'step-3.5-flash' }
  };

  var STT_PRESETS = {
    siliconflow: { base: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall' },
    minimax: { base: 'https://api.minimax.cn/v1', model: 'asr-1.0' },
    stepfun: { base: 'https://api.stepfun.com/v1', model: 'stepaudio-2.5-asr' }
  };

  /* ============================================================
   * 小工具
   * ============================================================ */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function initialOf(name) {
    var s = String(name || '').trim();
    if (!s) return '伴';
    var chars = Array.from(s);
    return chars[0].toUpperCase();
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtDate(ts) {
    var d = new Date(ts || Date.now()); var now = new Date();
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }
  function formatSpeed(v) { v = Number(v); if (!isFinite(v)) v = 1; return (Math.round(v * 100) / 100).toString() + '×'; }
  function proc(fn, delay) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(self, args); }, delay);
    };
  }

  /* ============================================================
   * 状态与持久化
   * ============================================================ */
  function loadState() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { saved = null; }
    var s = Object.assign({}, DEFAULT_SETTINGS);
    if (saved && saved.settings && typeof saved.settings === 'object') {
      Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
        if (saved.settings[k] !== undefined && saved.settings[k] !== null) s[k] = saved.settings[k];
      });
    }
    s.speed = Number(s.speed); if (!isFinite(s.speed)) s.speed = 1;
    s.speed = Math.min(1.6, Math.max(0.6, s.speed));
    if (['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].indexOf(s.cloneProvider) < 0) s.cloneProvider = 'siliconflow';
    if (!s.sttBase) { s.sttBase = 'https://api.siliconflow.cn/v1'; s.sttModel = 'FunAudioLLM/SenseVoiceSmall'; s.sttKey = ''; }
    if (['api', 'browser'].indexOf(s.sttMode) < 0) s.sttMode = 'api';
    s.autoSpeak = !!s.autoSpeak;
    ['sfKey', 'mmKey', 'stepKey', 'elKey', 'llmBase', 'llmKey', 'llmModel', 'sttBase', 'sttKey', 'sttModel', 'personaName', 'personaDesc', 'mmModel', 'elModel'].forEach(function (k) {
      if (typeof s[k] !== 'string') s[k] = String(s[k] == null ? '' : s[k]);
    });
    var voices = saved && Array.isArray(saved.voices) ? saved.voices.filter(function (v) {
      return v && typeof v.id === 'string' && typeof v.voice === 'string' && ['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].indexOf(v.provider) >= 0;
    }).map(function (v) {
      return { id: v.id, name: String(v.name || '声音'), provider: v.provider, voice: v.voice, createdAt: v.createdAt || Date.now(), builtin: !!v.builtin };
    }) : [];
    var messages = saved && Array.isArray(saved.messages) ? saved.messages.filter(function (m) {
      return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
    }).map(function (m) {
      return { id: m.id || uid(), role: m.role, content: m.content, ts: m.ts || Date.now() };
    }) : [];
    if (messages.length > 200) messages = messages.slice(-200);
    var currentVoiceId = saved && typeof saved.currentVoiceId === 'string' ? saved.currentVoiceId : null;
    if (currentVoiceId && !voices.some(function (v) { return v.id === currentVoiceId; })) currentVoiceId = null;
    return { settings: s, voices: voices, currentVoiceId: currentVoiceId, messages: messages };
  }

  var state = loadState();
  var activeTarget = null;
  var saveTimer = null;

  function saveState() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        settings: state.settings,
        voices: state.voices,
        currentVoiceId: state.currentVoiceId,
        messages: state.messages.slice(-200)
      }));
    } catch (e) {
      toast('保存失败：浏览器存储空间不足或被禁用', 'error');
    }
  }
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveTimer = null; saveState(); }, 200);
  }

  /* ============================================================
   * 轻提示与弹窗
   * ============================================================ */
  var toastTimer = null;
  function toast(msg, kind) {
    var t = $('#toast'); if (!t) return;
    t.textContent = String(msg == null ? '' : msg);
    t.className = 'toast show' + (kind === 'ok' ? ' ok' : kind === 'error' ? ' error' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, Math.min(6500, 1900 + String(msg).length * 35));
  }

  var modalHandlers = { ok: null, cancel: null };
  function showModal(opts) {
    opts = opts || {};
    var m = $('#modal'); if (!m) return;
    $('#modalTitle').textContent = opts.title || '提示';
    $('#modalBody').innerHTML = opts.html || '';
    var ok = $('#modalOk'), cancel = $('#modalCancel');
    ok.textContent = opts.okText || '确定';
    ok.className = 'btn ' + (opts.danger ? 'danger' : 'primary');
    cancel.textContent = opts.cancelText || '取消';
    cancel.hidden = !!opts.hideCancel;
    modalHandlers.ok = opts.onOk || null;
    modalHandlers.cancel = opts.onCancel || null;
    m.hidden = false;
  }
  function closeModal(result) {
    var m = $('#modal'); if (!m || m.hidden) return;
    m.hidden = true;
    var cb = result ? modalHandlers.ok : modalHandlers.cancel;
    modalHandlers = { ok: null, cancel: null };
    if (cb) { try { cb(); } catch (e) { console.error(e); } }
  }
  function confirmModal(opts) {
    return new Promise(function (resolve) {
      showModal({
        title: opts.title, html: opts.html, okText: opts.okText, cancelText: opts.cancelText,
        danger: opts.danger, hideCancel: opts.hideCancel,
        onOk: function () { resolve(true); },
        onCancel: function () { resolve(false); }
      });
    });
  }

  /* ============================================================
   * 音频播放（单例，任意时刻只播放一个）
   * ============================================================ */
  var player = { el: null, urls: [], stopCb: null, playing: false };
  function ensurePlayer() {
    if (!player.el) {
      player.el = new Audio();
      player.el.preload = 'auto';
      player.el.setAttribute('playsinline', '');
    }
    return player.el;
  }
  function revokePlayerUrls() {
    player.urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} });
    player.urls = [];
  }
  function stopPlayback() {
    var el = player.el;
    var cb = player.stopCb;
    player.stopCb = null;
    if (el) {
      el.onended = null; el.onerror = null;
      try { el.pause(); } catch (e) {}
      try { el.removeAttribute('src'); el.load(); } catch (e) {}
    }
    revokePlayerUrls();
    player.playing = false;
    if (cb) { try { cb({ stopped: true }); } catch (e) {} }
  }
  function playBlobs(blobs, opts) {
    stopPlayback();
    opts = opts || {};
    var gapMs = opts.gapMs || 40;
    return new Promise(function (resolve, reject) {
      if (!blobs || !blobs.length) { resolve({ stopped: false }); return; }
      var el = ensurePlayer();
      player.playing = true;
      var idx = 0, settled = false;
      function cleanup() { el.onended = null; el.onerror = null; revokePlayerUrls(); }
      function settle(fn, val) {
        if (settled) return;
        settled = true; player.stopCb = null; player.playing = false; cleanup(); fn(val);
      }
      player.stopCb = function () { settle(resolve, { stopped: true }); };
      function next() {
        if (settled) return;
        if (idx >= blobs.length) { settle(resolve, { stopped: false }); return; }
        var url = URL.createObjectURL(blobs[idx++]);
        player.urls.push(url);
        el.onended = function () { setTimeout(function () { if (!settled) next(); }, gapMs); };
        el.onerror = function () { settle(reject, new Error('音频播放失败，可能是音频格式不受支持')); };
        el.src = url;
        var p;
        try { p = el.play(); } catch (e) { settle(reject, new Error('音频播放失败：' + ((e && e.message) || e))); return; }
        if (p && typeof p.catch === 'function') {
          p.catch(function (err) {
            if (settled) return;
            var msg = (err && err.name === 'NotAllowedError')
              ? '浏览器拦截了自动播放，请点击气泡上的「朗读」按钮播放'
              : ('音频播放失败：' + ((err && err.message) || err));
            settle(reject, new Error(msg));
          });
        }
      }
      next();
    });
  }

  /* ============================================================
   * 音频处理：解码 / 裁剪 / 导出 WAV
   * ============================================================ */
  function getAudioCtor() { return window.AudioContext || window.webkitAudioContext; }
  function getOfflineCtor() { return window.OfflineAudioContext || window.webkitOfflineAudioContext; }

  async function decodeToBuffer(blob) {
    var arr = await blob.arrayBuffer();
    var ctx = new (getAudioCtor())();
    try {
      return await ctx.decodeAudioData(arr);
    } catch (e) {
      throw new Error('音频解码失败：可能是这个文件/编码不受浏览器支持。若是视频，可先把里面的声音导出成 mp3 或 wav 再上传' + (e && e.message ? '（' + e.message + '）' : ''));
    } finally {
      try { ctx.close(); } catch (x) {}
    }
  }

  function probeMediaDuration(file) {
    return new Promise(function (resolve) {
      var done = false;
      var url = URL.createObjectURL(file);
      var isVideo = (file.type || '').indexOf('video') === 0 || /\.(mp4|mov|mkv|webm|3gp|avi|m4v)$/i.test(file.name || '');
      var el = document.createElement(isVideo ? 'video' : 'audio');
      function finish(v) {
        if (done) return; done = true;
        try { el.removeAttribute('src'); el.load(); } catch (e) {}
        try { URL.revokeObjectURL(url); } catch (e) {}
        resolve(v);
      }
      el.preload = 'metadata';
      el.onloadedmetadata = function () {
        var d = el.duration;
        finish(isFinite(d) && d > 0 ? d : null);
      };
      el.onerror = function () { finish(null); };
      setTimeout(function () { finish(null); }, 5000);
      el.src = url;
    });
  }

  async function extractClip(buffer, start, dur, sampleRate) {
    start = Math.max(0, Math.min(start, buffer.duration));
    dur = Math.max(0.05, Math.min(dur, buffer.duration - start));
    var rate = sampleRate || 24000;
    var frames = Math.max(1, Math.ceil(dur * rate));
    var OAC = getOfflineCtor();
    var off = new OAC(1, frames, rate);
    var src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination);
    src.start(0, start, dur);
    return await off.startRendering();
  }

  function encodeWav(audioBuffer) {
    var channels = audioBuffer.numberOfChannels;
    var sr = audioBuffer.sampleRate;
    var len = audioBuffer.length;
    var buf = new ArrayBuffer(44 + len * 2);
    var view = new DataView(buf);
    function writeStr(off, s) { for (var i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); }
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + len * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);   // PCM
    view.setUint16(22, 1, true);   // mono
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, len * 2, true);
    var chans = [];
    for (var c = 0; c < channels; c++) chans.push(audioBuffer.getChannelData(c));
    var off = 44;
    for (var i = 0; i < len; i++) {
      var s = 0;
      for (var k = 0; k < channels; k++) s += chans[k][i];
      s /= channels;
      s = Math.max(-1, Math.min(1, s));
      view.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7FFF), true);
      off += 2;
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  async function blobToWav(blob, rate) {
    var buffer = await decodeToBuffer(blob);
    var rendered = await extractClip(buffer, 0, buffer.duration, rate || 16000);
    return encodeWav(rendered);
  }

  function pickMime() {
    if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== 'function') return '';
    var list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return '';
  }
  function recorderOptions() {
    var mime = pickMime();
    return mime ? { mimeType: mime } : undefined;
  }
  function stopStream(stream) {
    if (!stream) return;
    try { stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
  }
  function micErrMsg(err) {
    var n = (err && err.name) || '';
    if (n === 'NotAllowedError' || n === 'SecurityError') return '麦克风权限被拒绝，请在浏览器设置里允许本页面使用麦克风';
    if (n === 'NotFoundError' || n === 'DevicesNotFoundError') return '没有找到可用的麦克风';
    if (n === 'NotReadableError' || n === 'TrackStartError') {
      return '麦克风启动失败（可能被其他应用占用，或系统/WebView 未能启动录音）' + (err && err.message ? '：' + err.message : '');
    }
    if (n === 'OverconstrainedError') return '麦克风参数不被支持';
    if (n === 'AbortError') return '麦克风启动被中断';
    return (err && err.message) || '未知错误';
  }

  /* ---------------- 麦克风申请协调（统一切换/防重入） ---------------- */
  var micAcquiring = false;
  var mediaEpoch = 0;

  function releaseAllMedia() {
    mediaEpoch += 1;
    if (call.active) endCall();
    abortChatRecording();
    abortSampleRecording();
    abortBrowserSTT();
    ++speakSeq; stopPlayback();
  }

  function releaseOtherMic(owner) {
    if (owner !== 'call' && call.active) endCall();
    if (owner !== 'sample') abortSampleRecording();
    if (owner !== 'chat') abortChatRecording();
    if (owner !== 'chat') abortBrowserSTT();
  }

  async function requestMicStream(owner, constraints) {
    if (micAcquiring) {
      var busy = new Error('麦克风正在启动，请稍候');
      busy.name = 'AbortError';
      throw busy;
    }
    micAcquiring = true;
    var epoch = mediaEpoch;
    releaseOtherMic(owner);
    try {
      var stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        var n = (err && err.name) || '';
        if (n === 'NotReadableError' || n === 'TrackStartError') {
          // 部分机型/WebView 对回音消除等约束敏感：稍等后改用最简约束重试一次
          await sleep(200);
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw err;
        }
      }
      if (epoch !== mediaEpoch) {
        stopStream(stream);
        var aborted = new Error('麦克风启动已取消');
        aborted.name = 'AbortError';
        throw aborted;
      }
      return stream;
    } finally {
      micAcquiring = false;
    }
  }

  /* ============================================================
   * 克隆片段状态与界面
   * ============================================================ */
  var sample = {
    buffer: null, name: '', total: 0, start: 0, len: 10, sourceBlob: null,
    peaks: null, wavCache: null, wavKey: '', autoTried: false, transcriptSource: '',
    loading: false, transcribing: false, decodeSeq: 0, transcribeSeq: 0
  };
  var sampleRec = { recording: false, mr: null, stream: null, chunks: [], timer: null, startTs: 0, discard: false };
  var chatRec = { recording: false, mr: null, stream: null, chunks: [], timer: null, startTs: 0 };
  var browserSTT = { active: false, rec: null };
  var cloneBusy = false;

  function currentClipLen() {
    if (!sample.buffer) return 0;
    return Math.max(0, Math.min(sample.len, sample.total - sample.start));
  }
  function needsTranscript() {
    var info = PROVIDER_INFO[state.settings.cloneProvider];
    return !!(info && info.needsTranscript);
  }
  function setCloneError(msg) { var el = $('#cloneError'); if (el) el.textContent = msg || ''; }
  function setTranscribeStatus(text) { var el = $('#transcribeStatus'); if (el) el.textContent = text || ''; }

  function computePeaks(buffer, buckets) {
    buckets = buckets || 200;
    var peaks = new Float32Array(buckets);
    var len = buffer.length;
    if (!len) return peaks;
    var chCount = Math.min(2, buffer.numberOfChannels);
    var chs = [];
    for (var c = 0; c < chCount; c++) chs.push(buffer.getChannelData(c));
    var step = len / buckets, maxP = 0;
    for (var i = 0; i < buckets; i++) {
      var s = Math.floor(i * step), e = Math.min(len, Math.floor((i + 1) * step));
      var stride = Math.max(1, Math.floor((e - s) / 600));
      var peak = 0;
      for (var cc = 0; cc < chCount; cc++) {
        var d = chs[cc];
        for (var j = s; j < e; j += stride) {
          var v = Math.abs(d[j]);
          if (v > peak) peak = v;
        }
      }
      peaks[i] = peak;
      if (peak > maxP) maxP = peak;
    }
    if (maxP > 0) for (var k = 0; k < buckets; k++) peaks[k] = Math.min(1, peaks[k] / maxP);
    return peaks;
  }

  function roundRectPath(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r);
    g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  }

  function drawWaveform() {
    var canvas = $('#waveCanvas');
    if (!canvas || !sample.buffer || !sample.peaks) return;
    var width = canvas.clientWidth || (canvas.parentElement ? canvas.parentElement.clientWidth : 300) || 300;
    var h = 64;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var pw = Math.max(1, Math.round(width * dpr)), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    var g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, h);
    var peaks = sample.peaks, n = peaks.length, bw = width / n;
    var total = Math.max(0.001, sample.total);
    var selA = sample.start / total;
    var selB = Math.min(1, (sample.start + currentClipLen()) / total);
    for (var i = 0; i < n; i++) {
      var t = (i + 0.5) / n;
      var inSel = t >= selA && t <= selB;
      var bh = Math.max(2, peaks[i] * (h - 14));
      var x = i * bw, y = (h - bh) / 2;
      g.fillStyle = inSel ? 'rgba(178,158,255,0.95)' : 'rgba(255,255,255,0.15)';
      roundRectPath(g, x + bw * 0.12, y, Math.max(1.2, bw * 0.76), bh, 1.3);
      g.fill();
    }
    g.fillStyle = 'rgba(255,92,154,0.95)';
    [selA, selB].forEach(function (tt) {
      var xx = Math.max(1, Math.min(width - 1, tt * width));
      g.fillRect(xx - 1, 0, 2, h);
    });
  }

  function refreshTrimLengths() {
    var sel = $('#trimLen'); if (!sel) return;
    var total = sample.total;
    var provider = state.settings.cloneProvider;
    var allowedMax = provider === 'stepfun' ? 10 : 30;
    var base = provider === 'stepfun' ? [5, 8, 10] : [8, 10, 15, 20, 30];
    var opts = [];
    base.forEach(function (v) { if (v < total - 0.05 && v <= allowedMax) opts.push(v); });
    var maxVal = Math.min(allowedMax, Math.floor(total * 10) / 10);
    if (maxVal >= 3) opts.push(maxVal);
    opts = opts.filter(function (v, i, arr) { return v >= 3 && v <= allowedMax && arr.indexOf(v) === i; }).sort(function (a, b) { return a - b; });
    if (!opts.length) opts = [Math.max(1, Math.min(allowedMax, Math.floor(total * 10) / 10))];
    sel.innerHTML = opts.map(function (v) {
      var label = (Math.round(v * 10) / 10);
      return '<option value="' + v + '">' + label + ' 秒' + (Math.abs(v - 10) < 0.01 ? '（推荐）' : '') + '</option>';
    }).join('');
  }

  function updateTrimUI() {
    var sw = $('#sampleWarn');
    if (!sample.buffer) { if (sw) sw.textContent = ''; return; }
    var len = currentClipLen();
    var maxStart = Math.max(0, Math.floor((sample.total - sample.len) * 10) / 10);
    var range = $('#trimStart');
    if (range) {
      range.min = '0'; range.max = String(maxStart); range.step = '0.1';
      range.disabled = maxStart <= 0;
      range.value = String(Math.min(sample.start, maxStart));
    }
    var sv = $('#trimStartVal'); if (sv) sv.textContent = sample.start.toFixed(1) + 's';
    var sd = $('#sampleDur'); if (sd) sd.textContent = '总时长 ' + sample.total.toFixed(1) + 's · 片段 ' + len.toFixed(1) + 's';
    var provider = state.settings.cloneProvider;
    var warn = '';
    if (provider === 'minimax') {
      if (len < 9.95) warn = 'MiniMax 要求参考音频至少 10 秒，请选择更长的片段，或换一段更长的录音。';
    } else if (provider === 'stepfun') {
      if (len < 4.95) warn = 'StepFun 要求参考音频至少 5 秒，请选择更长的片段，或换一段更长的录音。';
    } else if (provider === 'siliconflow') {
      if (len < 8) warn = '片段较短，克隆效果可能不稳定（建议 8~10 秒）。';
      else if (len > 15) warn = '片段较长，建议 8~10 秒，过长可能降低相似度（上限 30 秒）。';
    } else if (provider === 'elevenlabs') {
      if (len < 8) warn = '片段较短，克隆效果可能不稳定（建议 8~10 秒）。';
      else if (len > 25) warn = '片段较长，建议 8~10 秒清晰人声即可。';
    }
    if (sw) sw.textContent = warn;
    requestAnimationFrame(drawWaveform);
  }

  function setSampleLoading(loading, text) {
    sample.loading = !!loading;
    var pick = $('#pickBtn'), rec = $('#recBtn');
    if (pick) { pick.disabled = !!loading || sampleRec.recording; pick.textContent = loading ? (text || '正在处理…') : '上传音频 / 视频'; }
    if (rec) { rec.disabled = !!loading; }
    updateCloneButton();
  }

  function renderRecUI() {
    var recording = sampleRec.recording;
    var rb = $('#recBar'), recBtn = $('#recBtn'), pick = $('#pickBtn');
    if (rb) rb.hidden = !recording;
    if (recBtn) {
      recBtn.textContent = recording ? '停止录音' : '直接录音';
      recBtn.classList.toggle('danger', recording);
      recBtn.disabled = sample.loading;
    }
    if (pick) pick.disabled = recording || sample.loading;
    updateCloneButton();
  }

  async function adoptSample(buffer, name, sourceBlob) {
    var total = buffer.duration;
    if (!isFinite(total) || total < 3) throw new Error('音频太短：至少需要 3 秒（建议 8~10 秒）。');
    if (total > 10 * 60 + 1) throw new Error('音频超过 10 分钟，请先裁剪出一段（8~10 秒最佳）再上传。');
    sample.buffer = buffer;
    sample.name = name || '录音';
    sample.total = total;
    sample.start = 0;
    sample.sourceBlob = sourceBlob || null;
    sample.peaks = computePeaks(buffer, 200);
    sample.wavCache = null; sample.wavKey = '';
    sample.autoTried = false; sample.transcriptSource = ''; sample.transcribing = false;
    sample.transcribeSeq += 1;
    var ab = $('#autoTranscribeBtn'); if (ab) { ab.disabled = false; ab.textContent = '自动识别文字'; }
    if (!sample.buffer) return;
    refreshTrimLengths();
    var sel = $('#trimLen');
    var vals = sel ? $$('option', sel).map(function (o) { return parseFloat(o.value); }) : [10];
    var def = vals.indexOf(10) >= 0 ? 10 : (vals.filter(function (v) { return v <= 10; }).pop() || vals[vals.length - 1] || 3);
    sample.len = def;
    if (sel) sel.value = String(def);
    sample.start = 0;
    var range = $('#trimStart'); if (range) range.value = '0';
    var ti = $('#transcriptInput'); if (ti) ti.value = '';
    var cc = $('#consentCheck'); if (cc) cc.checked = false;
    setTranscribeStatus(''); setCloneError('');
    var nameInp = $('#voiceNameInput'); if (nameInp && !nameInp.value.trim()) nameInp.value = '我的声音';
    var sb = $('#sampleBox'), ib = $('#infoBox');
    if (sb) sb.hidden = false;
    if (ib) ib.hidden = false;
    var sn = $('#sampleName'); if (sn) sn.textContent = sample.name;
    renderProviderUI();
    requestAnimationFrame(drawWaveform);
  }

  function onTrimChanged() {
    if (!sample.buffer) return;
    var maxStart = Math.max(0, Math.floor((sample.total - sample.len) * 10) / 10);
    if (sample.start > maxStart) sample.start = maxStart;
    if (sample.start < 0) sample.start = 0;
    var range = $('#trimStart'); if (range) range.value = String(sample.start);
    sample.wavCache = null; sample.wavKey = '';
    updateTrimUI();
    // 片段变了：原来的自动识别文字不再可信
    sample.transcribeSeq += 1;
    sample.transcribing = false;
    var ab = $('#autoTranscribeBtn'); if (ab) { ab.disabled = false; ab.textContent = '自动识别文字'; }
    var t = $('#transcriptInput');
    if (t && needsTranscript()) {
      if (sample.transcriptSource === 'auto') {
        t.value = ''; sample.transcriptSource = ''; sample.autoTried = false; setTranscribeStatus('');
        maybeAutoTranscribe();
      } else if (sample.transcriptSource === 'manual') {
        setTranscribeStatus('片段已调整，请确认文字与录音仍然一致');
      } else {
        setTranscribeStatus(''); sample.autoTried = false; maybeAutoTranscribe();
      }
    }
    updateCloneButton();
  }

  async function getSampleWav() {
    if (!sample.buffer) throw new Error('还没有选择录音片段。');
    var dur = currentClipLen();
    if (dur < 1) throw new Error('录音片段太短。');
    var key = sample.start.toFixed(2) + '|' + dur.toFixed(2);
    if (sample.wavCache && sample.wavKey === key) return sample.wavCache;
    var rendered = await extractClip(sample.buffer, sample.start, dur, 24000);
    var blob = encodeWav(rendered);
    sample.wavCache = blob; sample.wavKey = key;
    return blob;
  }

  function maybeAutoTranscribe() {
    if (!needsTranscript() || !sample.buffer || sample.transcribing) return;
    var field = $('#transcriptField'); if (field) field.hidden = false;
    var input = $('#transcriptInput'); if (!input) return;
    if (input.value.trim()) return;
    if (sample.autoTried) return;
    if (!sttConfig()) {
      setTranscribeStatus('未配置 API 语音识别，请手动填写录音原文（可在「设置 → 语音识别」配置）');
      return;
    }
    void autoTranscribeSample(false);
  }

  async function autoTranscribeSample(force) {
    if (!sample.buffer || sample.transcribing) return;
    var cfg = sttConfig();
    if (!cfg) { setTranscribeStatus('未配置 API 语音识别，请手动填写录音原文'); return; }
    var seq = ++sample.transcribeSeq;
    sample.transcribing = true; sample.autoTried = true;
    var btn = $('#autoTranscribeBtn');
    if (btn) { btn.disabled = true; btn.textContent = '识别中…'; }
    setTranscribeStatus('正在识别录音内容…');
    try {
      var wav = await getSampleWav();
      var text = await API.transcribe({ baseUrl: cfg.baseUrl, apiKey: cfg.key, model: cfg.model, audioBlob: wav });
      if (seq !== sample.transcribeSeq || !sample.buffer) return;
      var input = $('#transcriptInput');
      if (!input) return;
      if (!force && sample.transcriptSource === 'manual' && input.value.trim()) {
        setTranscribeStatus('已保留你手动填写的内容');
      } else if (text) {
        input.value = text; sample.transcriptSource = 'auto';
        setTranscribeStatus('已自动识别，请核对是否与录音完全一致；有出入请直接修改');
      } else {
        setTranscribeStatus('没有识别到内容，请手动填写');
      }
    } catch (err) {
      if (seq === sample.transcribeSeq) setTranscribeStatus('自动识别失败：' + ((err && err.message) || err));
    } finally {
      if (seq === sample.transcribeSeq) {
        sample.transcribing = false;
        if (btn) { btn.disabled = false; btn.textContent = '自动识别文字'; }
        updateCloneButton();
      }
    }
  }

  function resetSample(silent) {
    sample.decodeSeq += 1;
    sample.transcribeSeq += 1;
    if (sampleRec.recording) { sampleRec.discard = true; stopSampleRec(); }
    if (sampleRec.timer) { clearInterval(sampleRec.timer); sampleRec.timer = null; }
    sample.buffer = null; sample.name = ''; sample.total = 0; sample.start = 0; sample.len = 10;
    sample.sourceBlob = null; sample.peaks = null; sample.wavCache = null; sample.wavKey = '';
    sample.autoTried = false; sample.transcriptSource = ''; sample.transcribing = false; sample.loading = false;
    var sb = $('#sampleBox'), ib = $('#infoBox');
    if (sb) sb.hidden = true;
    if (ib) ib.hidden = true;
    var ti = $('#transcriptInput'); if (ti) ti.value = '';
    var cc = $('#consentCheck'); if (cc) cc.checked = false;
    setTranscribeStatus(''); setCloneError('');
    var rb = $('#recBar'); if (rb) rb.hidden = true;
    var pick = $('#pickBtn'), rec = $('#recBtn');
    if (pick) { pick.disabled = false; pick.textContent = '上传音频 / 视频'; }
    if (rec) { rec.disabled = false; rec.textContent = '直接录音'; rec.classList.remove('danger'); }
    var at = $('#autoTranscribeBtn'); if (at) { at.disabled = false; at.textContent = '自动识别文字'; }
    updateCloneButton();
    if (!silent) toast('已移除录音片段');
  }

  /* ---------------- 克隆片段：上传文件 / 麦克风录制 ---------------- */

  async function loadSampleFile(file) {
    if (!file || sample.loading || sampleRec.recording) return;
    if (file.size > 100 * 1024 * 1024) { toast('文件太大（超过 100MB），请先裁剪到 10 分钟以内再上传', 'error'); return; }
    var seq = ++sample.decodeSeq;
    setSampleLoading(true, '正在读取音频…');
    try {
      var dur = await probeMediaDuration(file);
      if (dur && dur > 10 * 60 + 2) throw new Error('音频超过 10 分钟，请先裁剪出其中一段（8~10 秒最佳）再上传');
      var buffer = await decodeToBuffer(file);
      if (seq !== sample.decodeSeq) return;
      await adoptSample(buffer, file.name || '上传的音频', null);
    } catch (err) {
      if (seq === sample.decodeSeq) toast((err && err.message) || '无法读取这个文件', 'error');
    } finally {
      if (seq === sample.decodeSeq) setSampleLoading(false);
    }
  }

  async function startSampleRec() {
    if (sampleRec.recording || sample.loading || micAcquiring) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      toast('当前浏览器不支持录音，请改用上传音频/视频文件', 'error');
      return;
    }
    var stream;
    try {
      stream = await requestMicStream('sample', { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      toast('无法使用麦克风：' + micErrMsg(err), 'error');
      return;
    }
    var mr;
    try {
      var opts = recorderOptions();
      mr = opts ? new MediaRecorder(stream, opts) : new MediaRecorder(stream);
    } catch (err) {
      stopStream(stream);
      toast('此浏览器无法开始录音：' + ((err && err.message) || err), 'error');
      return;
    }
    ++speakSeq; stopPlayback();
    sampleRec.mr = mr; sampleRec.stream = stream; sampleRec.chunks = [];
    sampleRec.discard = false; sampleRec.startTs = Date.now(); sampleRec.recording = true;
    mr.ondataavailable = function (e) { if (e.data && e.data.size) sampleRec.chunks.push(e.data); };
    mr.onstop = async function () {
      var chunks = sampleRec.chunks;
      var discard = sampleRec.discard;
      var mimeType = mr.mimeType || 'audio/webm';
      stopStream(stream);
      sampleRec.stream = null; sampleRec.mr = null; sampleRec.recording = false; sampleRec.chunks = [];
      if (sampleRec.timer) { clearInterval(sampleRec.timer); sampleRec.timer = null; }
      sampleRec.discard = false;
      renderRecUI();
      if (discard) return;
      var blob = new Blob(chunks, { type: mimeType });
      if (blob.size < 1000) { toast('录音太短，请重新录制', 'error'); return; }
      var seq = ++sample.decodeSeq;
      setSampleLoading(true, '正在处理录音…');
      try {
        var buffer = await decodeToBuffer(blob);
        if (seq !== sample.decodeSeq) return;
        await adoptSample(buffer, '麦克风录音', null);
      } catch (err) {
        if (seq === sample.decodeSeq) toast('无法处理录音：' + ((err && err.message) || err), 'error');
      } finally {
        if (seq === sample.decodeSeq) setSampleLoading(false);
      }
    };
    mr.onerror = function () { toast('录音出错了，请重试', 'error'); };
    try { mr.start(); } catch (err) {
      stopStream(stream);
      sampleRec.stream = null; sampleRec.mr = null; sampleRec.recording = false;
      toast('无法开始录音：' + ((err && err.message) || err), 'error');
      return;
    }
    renderRecUI();
    var rt = $('#recTime'); if (rt) rt.textContent = '0:00';
    sampleRec.timer = setInterval(function () {
      var sec = (Date.now() - sampleRec.startTs) / 1000;
      if (rt) rt.textContent = fmtDur(sec);
      if (sec >= 30) stopSampleRec();
    }, 200);
  }

  function stopSampleRec() {
    var mr = sampleRec.mr;
    if (mr && mr.state !== 'inactive') {
      try { mr.stop(); } catch (e) { cleanupSampleRec(); }
    } else {
      cleanupSampleRec();
    }
  }
  function cleanupSampleRec() {
    var s = sampleRec.stream;
    sampleRec.stream = null; stopStream(s);
    sampleRec.mr = null; sampleRec.recording = false; sampleRec.chunks = [];
    if (sampleRec.timer) { clearInterval(sampleRec.timer); sampleRec.timer = null; }
    renderRecUI();
  }
  function abortSampleRecording() {
    var mr = sampleRec.mr, stream = sampleRec.stream;
    sampleRec.mr = null; sampleRec.stream = null; sampleRec.recording = false; sampleRec.discard = false; sampleRec.chunks = [];
    if (sampleRec.timer) { clearInterval(sampleRec.timer); sampleRec.timer = null; }
    if (mr) {
      mr.ondataavailable = null; mr.onstop = null;
      if (mr.state !== 'inactive') { try { mr.stop(); } catch (e) {} }
    }
    stopStream(stream);
    renderRecUI();
  }

  function updateCloneKeyHint() {
    var p = state.settings.cloneProvider;
    var el = $('#cloneKeyHint'); if (!el) return;
    var has = !!providerKey(p);
    el.textContent = has ? '将使用「' + providerLabel(p) + '」复刻 · API Key 已填写' : '尚未填写「' + providerLabel(p) + '」的 API Key —— 请先到「设置」填写';
    el.style.color = has ? '' : '#ffcf8a';
  }

  function canClone() {
    if (cloneBusy || sample.loading || sampleRec.recording || !sample.buffer) return false;
    var nameInp = $('#voiceNameInput'); if (!nameInp || !nameInp.value.trim()) return false;
    var consent = $('#consentCheck'); if (!consent || !consent.checked) return false;
    if (needsTranscript()) { var ti = $('#transcriptInput'); if (!ti || !ti.value.trim()) return false; }
    var len = currentClipLen();
    if (len < 3) return false;
    var provider = state.settings.cloneProvider;
    if (provider === 'minimax' && len < 9.95) return false;
    if (provider === 'stepfun' && (len < 4.95 || len > 10.05)) return false;
    return true;
  }
  function updateCloneButton() {
    var btn = $('#cloneBtn'); if (!btn) return;
    btn.disabled = !canClone();
    btn.textContent = cloneBusy ? '正在上传并复刻…' : '开始克隆声音';
  }

  async function doClone() {
    if (!canClone()) { updateCloneButton(); return; }
    var provider = state.settings.cloneProvider;
    var key = providerKey(provider);
    setCloneError('');
    if (!key) { setCloneError('请先到「设置」页填写 ' + providerLabel(provider) + ' 的 API Key。'); return; }
    cloneBusy = true;
    updateCloneButton();
    try {
      var wav = await getSampleWav();
      var name = $('#voiceNameInput').value.trim().slice(0, 20);
      var res = await API.cloneVoice(provider, {
        apiKey: key,
        audioBlob: wav,
        text: provider === 'siliconflow' ? $('#transcriptInput').value.trim() : '',
        name: name
      });
      var voice = { id: 'v-' + uid(), name: name, provider: provider, voice: res.voice, createdAt: Date.now() };
      state.voices.unshift(voice);
      state.currentVoiceId = voice.id;
      ttsCache.clear(); ++speakSeq; stopPlayback();
      saveState();
      try { if (window.VoiceProfiles && typeof VoiceProfiles.syncSelfFromLegacy === 'function') VoiceProfiles.syncSelfFromLegacy(); } catch (e) {}
      if (res.requiresVerification) toast('克隆已创建，但 ElevenLabs 提示该声音需要验证后才能使用', 'error');
      else toast('克隆成功，已设为当前声音', 'ok');
      resetSample(true);
      renderVoiceArea(); renderChatHeader(); updateHeader();
    } catch (err) {
      setCloneError((err && err.message) || String(err));
    } finally {
      cloneBusy = false;
      updateCloneButton();
    }
  }

  async function previewSample() {
    if (!sample.buffer) return;
    var btn = $('#previewSampleBtn'); if (!btn || btn.disabled) return;
    var old = btn.textContent;
    btn.disabled = true; btn.textContent = '生成中…';
    try {
      var wav = await getSampleWav();
      ++speakSeq; stopPlayback();
      btn.disabled = false; btn.textContent = old;
      playBlobs([wav]).catch(function (err) { toast((err && err.message) || '播放失败', 'error'); });
    } catch (err) {
      btn.disabled = false; btn.textContent = old;
      toast('无法试听：' + ((err && err.message) || err), 'error');
    }
  }

  /* ============================================================
   * 音色管理
   * ============================================================ */
  var ttsCache = new Map();
  var speakSeq = 0;

  function getCurrentVoice() {
    return state.voices.find(function (v) { return v.id === state.currentVoiceId; }) || null;
  }
  function isSelfTarget() { return !activeTarget || !!activeTarget.isSelf; }
  var ROBOT_SVG = '<svg class="vm-robot" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7V4"/><circle cx="12" cy="3" r="1.2"/><rect x="4" y="7" width="16" height="13" rx="4"/><circle cx="9" cy="12.5" r="1.3"/><circle cx="15" cy="12.5" r="1.3"/><path d="M9 16.5h6M2 12v3M22 12v3"/></svg>';
  function displayPersonaName() {
    if (isSelfTarget()) return '我的分身';
    if (activeTarget && activeTarget.displayName) return activeTarget.displayName;
    return String(state.settings.personaName || '').trim() || '小伴';
  }
  function fillPersonaAvatar(el) {
    if (isSelfTarget()) { if (el) el.innerHTML = ROBOT_SVG; return; }
    var url = (activeTarget && !activeTarget.isSelf && activeTarget.avatar) || '';
    if (window.VoiceAvatar) VoiceAvatar.fill(el, url, initialOf(displayPersonaName()));
    else if (el) el.textContent = initialOf(displayPersonaName());
  }
  function effectiveVoice() {
    if (activeTarget && activeTarget.voice) return activeTarget.voice;
    return getCurrentVoice();
  }
  function providerLabel(p) {
    return ({ siliconflow: '硅基流动', minimax: 'MiniMax', stepfun: 'StepFun', elevenlabs: 'ElevenLabs' })[p] || p;
  }
  function providerKey(p) {
    var s = state.settings;
    var k = p === 'siliconflow' ? s.sfKey : p === 'minimax' ? s.mmKey : p === 'stepfun' ? s.stepKey : p === 'elevenlabs' ? s.elKey : '';
    return String(k || '').trim();
  }
  function llmKeyEffective() {
    var s = state.settings;
    var k = String(s.llmKey || '').trim();
    if (k) return k;
    var base = s.llmBase || '';
    if (/siliconflow/i.test(base)) return String(s.sfKey || '').trim();
    if (/minimax/i.test(base)) return String(s.mmKey || '').trim();
    if (/stepfun/i.test(base)) return String(s.stepKey || '').trim();
    return '';
  }
  function sttConfig() {
    var s = state.settings;
    if (s.sttMode !== 'api') return null;
    var baseUrl = String(s.sttBase || '').trim();
    var model = String(s.sttModel || '').trim();
    var key = String(s.sttKey || '').trim();
    if (!key && /siliconflow/i.test(baseUrl)) key = String(s.sfKey || '').trim();
    if (!key && /minimax/i.test(baseUrl)) key = String(s.mmKey || '').trim();
    if (!key && /stepfun/i.test(baseUrl)) key = String(s.stepKey || '').trim();
    if (!baseUrl || !model || !key) return null;
    return { baseUrl: baseUrl, key: key, model: model };
  }
  function ttsModelFor(p) {
    if (p === 'siliconflow') return API.MODELS.siliconflow;
    if (p === 'minimax') return state.settings.mmModel || API.MODELS.minimax;
    if (p === 'stepfun') return API.MODELS.stepfun;
    if (p === 'elevenlabs') return state.settings.elModel || API.MODELS.elevenlabs;
    return '';
  }
  function updateHeader() {
    var v = getCurrentVoice();
    var ready = !!(v && providerKey(v.provider) && llmKeyEffective());
    var el = $('#topStatus'); if (!el) return;
    el.classList.toggle('ready', ready);
    var txt = $('#topStatusText'); if (txt) txt.textContent = ready ? '已就绪' : '待配置';
  }

  function renderCurrentVoice() {
    var wrap = $('#currentVoiceWrap'); if (!wrap) return;
    var v = getCurrentVoice();
    if (!v) {
      wrap.innerHTML = '<section class="card empty-card"><div class="empty-orb"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12h1M7 8v8M11 4v16M15 7v10M19 10v4M21 12h0"/></svg></div><h2>还没有选择声音</h2></section>';
      return;
    }
    wrap.innerHTML = '<section class="card current-card"><div class="current-main"><div class="voice-avatar big">' + esc(initialOf(v.name)) + '</div><div class="current-info"><div class="current-name">' + esc(v.name) + ' <span class="badge">' + (v.builtin ? '预设' : '已克隆') + '</span></div><div class="mini">当前音色 · ' + esc(providerLabel(v.provider)) + '</div></div></div><div class="current-actions"><button type="button" class="btn small ghost" data-action="preview-current">试听</button><button type="button" class="btn small primary" data-action="go-chat">去对话</button></div></section>';
  }

  function renderVoiceList() {
    var list = $('#voiceList'); if (!list) return;
    var count = $('#voiceCount');
    if (count) count.textContent = state.voices.length ? state.voices.length + ' 个' : '';
    if (!state.voices.length) {
      list.innerHTML = '<div class="ui-empty"><svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3"/></svg><p>用一段录音复刻你的声音</p><button type="button" class="btn primary">上传录音</button></div>';
      list.querySelector('button').addEventListener('click', function () { var p = $('#pickBtn'); if (p) p.click(); });
      return;
    }
    list.innerHTML = state.voices.map(function (v) {
      var active = v.id === state.currentVoiceId;
      return '<div class="voice-card' + (active ? ' active' : '') + '">' +
        '<div class="voice-avatar">' + esc(initialOf(v.name)) + '</div>' +
        '<div class="voice-info"><div class="voice-name">' + esc(v.name) + (active ? ' <span class="badge">使用中</span>' : '') + '</div>' +
        '<div class="mini">' + esc(providerLabel(v.provider)) + ' · ' + esc(fmtDate(v.createdAt)) + (v.builtin ? ' · 预设' : '') + '</div></div>' +
        '<div class="voice-actions">' +
        (active ? '' : '<button type="button" class="btn tiny primary" data-action="use-voice" data-id="' + esc(v.id) + '">使用</button>') +
        '<button type="button" class="btn tiny ghost" data-action="preview-voice" data-id="' + esc(v.id) + '">试听</button>' +
        '<button type="button" class="btn tiny text" data-action="delete-voice" data-id="' + esc(v.id) + '">移除</button>' +
        '</div></div>';
    }).join('');
  }

  function renderPresets() {
    var wrap = $('#presetList'); if (!wrap) return;
    var provider = state.settings.cloneProvider;
    var presets = API.PRESETS.filter(function (p) { return p.provider === provider; });
    var sub = $('#presetSub');
    if (sub) sub.textContent = presets.length ? providerLabel(provider) + ' 系统音色 · 无需克隆' : providerLabel(provider) + ' 没有内置预设';
    if (!presets.length) {
      wrap.innerHTML = '<div class="empty-line" style="grid-column: 1 / -1;">请先在上面克隆声音</div>';
      return;
    }
    wrap.innerHTML = presets.map(function (p) {
      var active = state.currentVoiceId === 'preset:' + p.id;
      return '<button type="button" class="preset' + (active ? ' active' : '') + '" data-action="use-preset" data-id="' + esc(p.id) + '">' +
        '<span class="preset-name">' + esc(p.name) + '</span><span class="mini">' + esc(p.desc) + '</span></button>';
    }).join('');
  }

  function renderVoiceArea() { renderCurrentVoice(); renderVoiceList(); renderPresets(); }

  function selectVoiceById(id, opts) {
    var v = state.voices.find(function (x) { return x.id === id; }); if (!v) return;
    opts = opts || {};
    var changed = state.currentVoiceId !== id;
    state.currentVoiceId = id;
    ttsCache.clear(); ++speakSeq; stopPlayback();
    saveState();
    renderVoiceArea(); renderChatHeader(); updateHeader();
    if (changed && !opts.silent) toast('已切换到「' + v.name + '」', 'ok');
  }

  function selectPreset(presetId) {
    var p = API.PRESETS.find(function (x) { return x.id === presetId; }); if (!p) return;
    var id = 'preset:' + p.id;
    var v = state.voices.find(function (x) { return x.id === id; });
    if (!v) {
      v = { id: id, name: p.name, provider: p.provider, voice: p.voice, builtin: true, createdAt: Date.now() };
      state.voices.unshift(v);
    }
    selectVoiceById(id);
  }

  async function deleteVoice(id) {
    var v = state.voices.find(function (x) { return x.id === id; }); if (!v) return;
    var ok = await confirmModal({
      title: '移除声音',
      html: '将从本机列表中移除「' + esc(v.name) + '」。' + (v.builtin ? '' : '<br>注意：这不会删除服务商账号里的音色，之后仍可在服务商平台管理。'),
      okText: '移除', cancelText: '取消', danger: true
    });
    if (!ok) return;
    var wasCurrent = state.currentVoiceId === id;
    state.voices = state.voices.filter(function (x) { return x.id !== id; });
    if (wasCurrent) {
      state.currentVoiceId = state.voices.length ? state.voices[0].id : null;
      ttsCache.clear(); ++speakSeq; stopPlayback();
    }
    saveState();
    renderVoiceArea(); renderChatHeader(); updateHeader();
    toast('已移除「' + v.name + '」');
  }

  async function previewVoiceById(id) {
    var v = state.voices.find(function (x) { return x.id === id; }); if (!v) return;
    var key = providerKey(v.provider);
    if (!key) { toast('请先在「设置」填写 ' + providerLabel(v.provider) + ' 的 API Key', 'error'); return; }
    var seq = ++speakSeq;
    try {
      toast('正在生成试听语音…');
      var blob = await API.tts(v.provider, {
        apiKey: key,
        text: '你好，我是' + v.name + '。很高兴用这个声音和你说话。',
        voice: v.voice,
        speed: state.settings.speed,
        model: ttsModelFor(v.provider)
      });
      if (seq !== speakSeq) return;
      await playBlobs([blob]);
    } catch (err) {
      if (seq === speakSeq) toast('试听失败：' + ((err && err.message) || err), 'error');
    }
  }

  /* ============================================================
   * 对话
   * ============================================================ */
  var chatBusy = false;

  function buildSystemPrompt(extraContext) {
    var s = state.settings;
    var name = displayPersonaName();
    var isSelf = !activeTarget || activeTarget.isSelf;
    // 只使用当前身份自己的人设；为空则不添加任何预设性格
    var raw = String((activeTarget && activeTarget.desc) || '').trim();
    var desc = raw ? '\n【人设（用户自定义）】\n' + raw + '\n（人设中标为“AI 推断”的内容只影响说话方式，不能当作经历事实。）' : '';
    var relation = activeTarget && activeTarget.relation ? ('关系：' + activeTarget.relation + '。') : '';
    var intro;
    if (isSelf) {
      intro = '你现在是「' + name + '」，是用户本人的赛博分身（基于用户明确提供的记忆与声音）。' + desc;
    } else if (activeTarget && activeTarget.kind === 'other_real') {
      intro = '你现在扮演「' + name + '」，' + relation + '是一个基于用户已获授权的资料与记忆构建的 AI 仿生分身，不是真人。' + desc;
    } else {
      intro = '你现在扮演「' + name + '」' + (relation ? '（' + relation.replace(/。$/, '') + '）' : '') + '，是一个 AI 分身角色。' + desc;
    }
    var prompt = [
      intro,
      '',
      '请遵守：',
      '1. 始终用第一人称、口语化、自然地和对方聊天，就像打电话一样。',
      '2. 回复要简短，通常 1~3 句话、不超过 80 个字；只有对方明确要求详细说明时才展开。',
      '3. 只输出可以直接朗读的纯文本，不要用 Markdown、列表、标题、表情符号或括号里的动作描写。',
      '4. 如果对方问你是不是真人或 AI，请如实说明你是 AI 分身，不要假冒真人。',
      '5. 用和对方相同的语言回复。',
      '6. 只能依据对话历史和下方提供的已知记录回答；不知道、没有记录或不确定时，直接说不知道/不记得，不要编造。',
      '7. 不要替用户或他人编造新的经历、关系或承诺。'
    ].join('\n');
    if (extraContext) prompt += '\n\n' + String(extraContext);
    return prompt;
  }

  function buildLlmMessages(extraContext) {
    var history = state.messages.slice(-20).filter(function (m) {
      return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
    }).map(function (m) { return { role: m.role, content: m.content }; });
    while (history.length && history[0].role !== 'user') history.shift();
    return [{ role: 'system', content: buildSystemPrompt(extraContext) }].concat(history);
  }

  function appendMessage(role, content) {
    var m = { id: uid(), role: role, content: content, ts: Date.now() };
    state.messages.push(m);
    if (state.messages.length > 200) state.messages = state.messages.slice(-200);
    saveState();
    try { if (window.VoiceSession && typeof VoiceSession.onMessagesChanged === 'function') VoiceSession.onMessagesChanged(role, state.messages); } catch (e) {}
    return m;
  }

  var SPEAKER_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14"/></svg>';

  function makeMsgRow(m, opts) {
    opts = opts || {};
    var row = document.createElement('div');
    var isUser = m.role === 'user';
    row.className = 'msg-row ' + (isUser ? 'user' : 'assistant');
    var avatar = document.createElement('div');
    avatar.className = 'msg-avatar';
    if (isUser) avatar.textContent = '我'; else fillPersonaAvatar(avatar);
    var body = document.createElement('div');
    body.className = 'msg-body';
    var bubble = document.createElement('div');
    bubble.className = 'msg-bubble' + (m.error ? ' error-bubble' : '') + (opts.welcome ? ' welcome-bubble' : '');
    bubble.textContent = m.content;
    body.appendChild(bubble);
    if (!isUser && !opts.welcome && m.id) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'replay-btn'; btn.dataset.replay = m.id; btn.title = '朗读这条回复';
      btn.innerHTML = SPEAKER_ICON + '<span>朗读</span>';
      body.appendChild(btn);
    }
    row.appendChild(avatar);
    row.appendChild(body);
    return row;
  }

  function scrollChatBottom() {
    var list = $('#chatList'); if (!list) return;
    requestAnimationFrame(function () { list.scrollTop = list.scrollHeight; });
  }

  function renderMessages() {
    var list = $('#chatList'); if (!list) return;
    list.innerHTML = '';
    if (!state.messages.length) {
      var box = document.createElement('div');
      box.className = 'ui-empty chat-empty';
      box.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.8 8.8 0 0 1-3.8-.9L3 20l1.1-4.9A8.3 8.3 0 0 1 3 11.5a8.4 8.4 0 0 1 9-8.4 8.4 8.4 0 0 1 9 8.4z"/></svg><p></p><button type="button" class="btn primary">开始语音通话</button>';
      box.querySelector('p').textContent = '和' + displayPersonaName() + '说点什么吧';
      box.querySelector('button').addEventListener('click', function () { var c = $('#callBtn'); if (c) c.click(); });
      list.appendChild(box);
      return;
    }
    state.messages.forEach(function (m) { list.appendChild(makeMsgRow(m, {})); });
    scrollChatBottom();
  }

  function showTyping() {
    var list = $('#chatList'); if (!list) return;
    var row = document.createElement('div');
    row.className = 'msg-row assistant typing';
    var av = document.createElement('div'); av.className = 'msg-avatar'; fillPersonaAvatar(av);
    var body = document.createElement('div'); body.className = 'msg-body';
    var bubble = document.createElement('div'); bubble.className = 'msg-bubble';
    bubble.innerHTML = '<span></span><span></span><span></span>';
    body.appendChild(bubble); row.appendChild(av); row.appendChild(body);
    list.appendChild(row);
    scrollChatBottom();
  }

  function showChatError(message) {
    var list = $('#chatList'); if (!list) return;
    var row = makeMsgRow({ id: '', role: 'assistant', content: message, error: true }, { welcome: false });
    list.appendChild(row);
    scrollChatBottom();
  }

  function setChatBusyUI(b) {
    var send = $('#sendBtn'), mic = $('#chatMicBtn'), clear = $('#clearChatBtn');
    if (send) { send.disabled = !!b; send.textContent = b ? '…' : '发送'; }
    if (mic) mic.disabled = !!b;
    if (clear) clear.disabled = !!b;
    var target = $('#chatTargetSelect'); if (target) target.disabled = !!b;
    var callBtn = $('#callBtn'); if (callBtn) callBtn.disabled = !!b;
  }
  var chatAbort = null;
  function showCancel() {
    var send = $('#sendBtn'); if (send) { send.disabled = false; send.textContent = '取消'; }
  }
  function cancelChat() {
    if (!chatAbort) return false;
    chatAbort.abort(); return true;
  }
  function currentTargetId() {
    return (window.VoiceSession && VoiceSession.getActiveTargetId) ? VoiceSession.getActiveTargetId() : null;
  }

  async function submitChatText(raw) {
    var text = String(raw == null ? '' : raw).trim();
    if (!text || chatBusy) return;
    if (window.VoiceSession && VoiceSession.isSwitching && VoiceSession.isSwitching()) { toast('正在切换对话对象，请稍后再发'); return; }
    var s = state.settings;
    if (!llmKeyEffective()) { toast('请先在「设置」填写大模型 API Key', 'error'); switchTab('settings'); return; }
    if (!String(s.llmBase || '').trim() || !String(s.llmModel || '').trim()) { toast('请先在「设置」填写大模型接口地址和模型名', 'error'); switchTab('settings'); return; }
    chatBusy = true;
    setChatBusyUI(true);
    var abort = chatAbort = new AbortController();
    showCancel();
    // 回复期间禁止手动切换；若对象仍被动改变（删除/撤销授权），丢弃本次回复
    var sendTargetId = currentTargetId();
    appendMessage('user', text);
    renderMessages();
    showTyping();
    try {
      var ctxText = '';
      try {
        if (window.VoiceContext && typeof VoiceContext.build === 'function') {
          var ctxRes = await VoiceContext.build({
            targetPersonaId: activeTarget && activeTarget.id ? activeTarget.id : null,
            mode: 'chat', query: text
          });
          ctxText = (ctxRes && ctxRes.text) || '';
        }
      } catch (e) { ctxText = ''; }
      if (currentTargetId() !== sendTargetId) return;
      if (abort.signal.aborted) { renderMessages(); toast('已取消'); return; }
      var reply = await API.chat({
        signal: abort.signal,
        baseUrl: s.llmBase,
        apiKey: llmKeyEffective(),
        model: s.llmModel.trim(),
        messages: buildLlmMessages(ctxText),
        temperature: 0.8
      });
      if (currentTargetId() !== sendTargetId) { toast('对话对象已变更，本次回复已丢弃'); return; }
      var botMsg = appendMessage('assistant', reply);
      renderMessages();
      if (s.autoSpeak && effectiveVoice()) void speakInChat(botMsg);
    } catch (err) {
      renderMessages();
      if (currentTargetId() !== sendTargetId) return;
      if (err && err.cancelled) { toast('已取消'); return; }
      showChatError('回复失败：' + ((err && err.message) || err));
    } finally {
      chatAbort = null;
      chatBusy = false;
      setChatBusyUI(false);
    }
  }

  async function synthesizeWithVoice(msg, voice) {
    var key = providerKey(voice.provider);
    if (!key) throw new Error('未填写 ' + providerLabel(voice.provider) + ' 的 API Key，请到「设置」填写。');
    var chunks = API.splitForTts(msg.content, 260);
    if (!chunks.length) throw new Error('没有可朗读的文字。');
    var blobs = [];
    for (var i = 0; i < chunks.length; i++) {
      var blob = await API.tts(voice.provider, {
        apiKey: key, text: chunks[i], voice: voice.voice,
        speed: state.settings.speed, model: voice.model_ref || ttsModelFor(voice.provider)
      });
      blobs.push(blob);
    }
    return blobs;
  }

  async function synthesizeMessage(msg) {
    var cached = ttsCache.get(msg.id); if (cached) return cached;
    var voice = effectiveVoice();
    if (!voice) throw new Error('还没有选择音色，请先在「我的 → 声音」选择或克隆一个声音。');
    try {
      var blobs = await synthesizeWithVoice(msg, voice);
      var cur = effectiveVoice();
      if (cur && cur.id === voice.id) ttsCache.set(msg.id, blobs);
      return blobs;
    } catch (err) {
      // P2 失败降级：分身绑定声音合成失败 → 标记 failed（配置类错误不误标）→ 降级到当前默认音色；仍失败则交给调用方走文字降级
      if (voice.profileId && window.VoiceProfiles) {
        var errMsg = (err && err.message) || String(err || '');
        var configErr = /未填写.*API Key/.test(errMsg);
        if (!configErr) {
          try { await VoiceProfiles.markFailed(voice.profileId, errMsg); } catch (e) {}
          try { if (VoiceProfiles.refresh) VoiceProfiles.refresh().catch(function () {}); } catch (e2) {}
          try { if (window.VoiceSession && VoiceSession.refreshTarget) VoiceSession.refreshTarget().catch(function () {}); } catch (e3) {}
        }
        var fb = getCurrentVoice();
        if (fb && fb.id !== voice.id) {
          try {
            var blobs2 = await synthesizeWithVoice(msg, fb);
            ttsCache.set(msg.id, blobs2);
            return blobs2;
          } catch (err2) {
            throw new Error((configErr ? '分身声音配置不完整（' + errMsg + '），' : '分身绑定声音合成失败（已标记失败），') + '降级默认音色仍失败：' + ((err2 && err2.message) || err2));
          }
        }
      }
      throw err;
    }
  }

  async function speakInChat(msg) {
    if (!effectiveVoice()) return;
    var seq = ++speakSeq;
    var btn = document.querySelector('#chatList [data-replay="' + msg.id + '"]');
    if (btn) { btn.classList.add('busy'); btn.disabled = true; }
    try {
      var blobs = await synthesizeMessage(msg);
      if (seq !== speakSeq) return;
      await playBlobs(blobs);
    } catch (err) {
      if (seq === speakSeq) toast('语音合成失败：' + ((err && err.message) || err), 'error');
    } finally {
      if (btn) { btn.classList.remove('busy'); btn.disabled = false; }
    }
  }

  async function replayChatMessage(msg, btn) {
    var seq = ++speakSeq;
    btn.classList.add('busy'); btn.disabled = true;
    try {
      var blobs = await synthesizeMessage(msg);
      if (seq !== speakSeq) return;
      await playBlobs(blobs);
    } catch (err) {
      if (seq === speakSeq) toast('朗读失败：' + ((err && err.message) || err), 'error');
    } finally {
      btn.classList.remove('busy'); btn.disabled = false;
    }
  }

  async function clearChat() {
    if (chatBusy) { toast('请等待当前回复完成'); return; }
    if (!state.messages.length) { toast('当前没有对话记录'); return; }
    var ok = await confirmModal({
      title: '开始新对话',
      html: '将清空当前聊天记录（' + state.messages.length + ' 条）。人设和 API 设置不会受影响。',
      okText: '清空', cancelText: '取消', danger: true
    });
    if (!ok) return;
    state.messages = [];
    ttsCache.clear(); ++speakSeq; stopPlayback();
    saveState();
    try { if (window.VoiceSession && typeof VoiceSession.onMessagesChanged === 'function') VoiceSession.onMessagesChanged('clear', state.messages); } catch (e) {}
    renderMessages();
    toast('已开始新对话', 'ok');
  }

  function renderChatHeader() {
    var name = displayPersonaName();
    var v = effectiveVoice();
    fillPersonaAvatar($('#chatAvatar'));
    var nm = $('#chatPersonaName'); if (nm) nm.textContent = name;
    var vh = $('#chatVoiceHint');
    if (vh) {
      vh.textContent = isSelfTarget() ? '音色 ›' : (v ? '音色 · ' + v.name : '未选择音色 · 点击选择');
      var selfSub = $('#chatSelfSub'); if (selfSub) selfSub.hidden = !isSelfTarget();
      vh.title = v ? '当前音色：' + v.name + '（点击更换）' : '点击去选择音色';
    }
    if (!state.messages.length) renderMessages();
  }

  function sendFromInput() {
    if (chatBusy) return;
    if (window.VoiceSession && VoiceSession.isSwitching && VoiceSession.isSwitching()) return;
    var input = $('#chatInput'); if (!input) return;
    var text = input.value.trim(); if (!text) return;
    input.value = '';
    void submitChatText(text);
  }

  /* ---------------- 对话页：语音输入 ---------------- */

  function renderChatRecUI() {
    var on = chatRec.recording;
    var btn = $('#chatMicBtn'), comp = $('#composer'), input = $('#chatInput');
    if (btn) btn.classList.toggle('recording', on);
    if (comp) comp.classList.toggle('recording', on);
    if (input) {
      if (on) input.placeholder = '正在录音 ' + fmtDur((Date.now() - chatRec.startTs) / 1000) + '，再点一次结束';
      else input.placeholder = '说点什么…';
    }
  }

  async function toggleChatMic() {
    if (chatBusy || browserSTT.active || micAcquiring) return;
    if (state.settings.sttMode === 'browser') { await chatVoiceViaBrowser(); return; }
    if (chatRec.recording) { stopChatRec(); return; }
    if (!sttConfig()) { toast('请先在「设置」配置语音识别 API（或把识别方式改为浏览器识别）', 'error'); switchTab('settings'); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { toast('当前浏览器不支持录音', 'error'); return; }
    var stream;
    try {
      stream = await requestMicStream('chat', { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) { toast('无法使用麦克风：' + micErrMsg(err), 'error'); return; }
    var mr;
    try {
      var opts = recorderOptions();
      mr = opts ? new MediaRecorder(stream, opts) : new MediaRecorder(stream);
    } catch (err) { stopStream(stream); toast('当前浏览器无法录音：' + ((err && err.message) || err), 'error'); return; }
    ++speakSeq; stopPlayback();
    chatRec.mr = mr; chatRec.stream = stream; chatRec.chunks = []; chatRec.recording = true; chatRec.startTs = Date.now();
    mr.ondataavailable = function (e) { if (e.data && e.data.size) chatRec.chunks.push(e.data); };
    mr.onstop = async function () {
      var chunks = chatRec.chunks;
      var mimeType = mr.mimeType || 'audio/webm';
      chatRec.chunks = []; chatRec.recording = false; chatRec.mr = null;
      stopStream(stream); chatRec.stream = null;
      if (chatRec.timer) { clearInterval(chatRec.timer); chatRec.timer = null; }
      renderChatRecUI();
      var blob = new Blob(chunks, { type: mimeType });
      if (blob.size < 1000) { toast('录音太短，请再试一次'); return; }
      await handleRecordedChat(blob);
    };
    try { mr.start(); } catch (err) {
      stopStream(stream); chatRec.stream = null; chatRec.mr = null; chatRec.recording = false;
      toast('无法开始录音：' + ((err && err.message) || err), 'error');
      return;
    }
    renderChatRecUI();
    chatRec.timer = setInterval(function () {
      var sec = Math.floor((Date.now() - chatRec.startTs) / 1000);
      var input = $('#chatInput'); if (input) input.placeholder = '正在录音 ' + fmtDur(sec) + '，再点一次结束';
      if (sec >= 30) stopChatRec();
    }, 250);
  }

  function stopChatRec() {
    var mr = chatRec.mr;
    if (mr && mr.state !== 'inactive') { try { mr.stop(); } catch (e) { cleanupChatRec(); } }
    else cleanupChatRec();
  }
  function cleanupChatRec() {
    var s = chatRec.stream; chatRec.stream = null; stopStream(s);
    chatRec.mr = null; chatRec.recording = false; chatRec.chunks = [];
    if (chatRec.timer) { clearInterval(chatRec.timer); chatRec.timer = null; }
    renderChatRecUI();
  }
  function abortChatRecording() {
    var mr = chatRec.mr, stream = chatRec.stream;
    chatRec.mr = null; chatRec.stream = null; chatRec.recording = false; chatRec.chunks = [];
    if (chatRec.timer) { clearInterval(chatRec.timer); chatRec.timer = null; }
    if (mr) {
      mr.ondataavailable = null; mr.onstop = null;
      if (mr.state !== 'inactive') { try { mr.stop(); } catch (e) {} }
    }
    stopStream(stream);
    renderChatRecUI();
  }
  function abortBrowserSTT() {
    if (!browserSTT.active) return;
    var rec = browserSTT.rec;
    browserSTT.active = false; browserSTT.rec = null;
    var input = $('#chatInput'), btn = $('#chatMicBtn');
    if (input) input.placeholder = '说点什么…';
    if (btn) btn.classList.remove('recording');
    if (rec) {
      try { rec.onresult = null; rec.onerror = null; rec.onend = null; rec.abort(); } catch (e) {}
    }
  }

  async function handleRecordedChat(blob) {
    var cfg = sttConfig();
    if (!cfg) { toast('未配置语音识别 API', 'error'); return; }
    var input = $('#chatInput');
    chatBusy = true; setChatBusyUI(true);
    if (input) input.placeholder = '正在识别…';
    try {
      var wav = await blobToWav(blob, 16000);
      var text = await API.transcribe({ baseUrl: cfg.baseUrl, apiKey: cfg.key, model: cfg.model, audioBlob: wav });
      if (input) input.placeholder = '说点什么…';
      chatBusy = false; setChatBusyUI(false);
      if (!text) { toast('没听清，请再说一次'); return; }
      await submitChatText(text);
    } catch (err) {
      if (input) input.placeholder = '说点什么…';
      chatBusy = false; setChatBusyUI(false);
      toast('语音识别失败：' + ((err && err.message) || err), 'error');
    }
  }

  async function chatVoiceViaBrowser() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('当前浏览器不支持浏览器语音识别，请到「设置」改用 API 语音识别', 'error'); return; }
    var rec;
    try { rec = new SR(); } catch (e) { toast('无法启动语音识别：' + ((e && e.message) || e), 'error'); return; }
    rec.lang = 'zh-CN'; rec.continuous = false; rec.interimResults = false; rec.maxAlternatives = 1;
    browserSTT.active = true; browserSTT.rec = rec;
    var input = $('#chatInput'), btn = $('#chatMicBtn');
    if (input) input.placeholder = '正在听你说话…';
    if (btn) btn.classList.add('recording');
    var finished = false;
    function finish(err, text) {
      if (finished) return; finished = true;
      browserSTT.active = false; browserSTT.rec = null;
      if (input) input.placeholder = '说点什么…';
      if (btn) btn.classList.remove('recording');
      try { rec.onresult = null; rec.onerror = null; rec.onend = null; rec.abort(); } catch (e) {}
      if (err) { toast(err, 'error'); return; }
      if (!text) { toast('没听清，请再说一次'); return; }
      void submitChatText(text);
    }
    rec.onresult = function (e) {
      var t = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        try { t += e.results[i][0].transcript; } catch (x) {}
      }
      finish(null, t.trim());
    };
    rec.onerror = function (e) {
      var map = {
        'not-allowed': '麦克风权限被拒绝',
        'service-not-allowed': '浏览器语音识别服务不可用，请到「设置」改用 API 语音识别',
        'no-speech': '没有听到声音',
        'network': '浏览器语音识别需要网络（国内通常不可用），请改用 API 语音识别',
        'audio-capture': '无法访问麦克风',
        'aborted': '语音识别已取消'
      };
      var msg = map[e.error] || ('浏览器语音识别失败：' + e.error);
      if (e.error === 'aborted') finish(null, ''); else finish(msg, '');
    };
    rec.onend = function () { if (!finished) finish(null, ''); };
    try { rec.start(); } catch (e) { finish('无法启动语音识别：' + ((e && e.message) || e), ''); }
  }

  /* ============================================================
   * 语音通话（免提：VAD 自动断句 → 识别 → 大模型 → 克隆音色朗读 → 继续聆听）
   * ============================================================ */
  var call = {
    active: false, starting: false, stream: null, ctx: null, source: null, analyser: null, vadBuf: null,
    recorder: null, chunks: [], phase: 'idle', vadTimer: null, timerId: null,
    startedAt: 0, muted: false, inSpeech: false, speechTicks: 0, recordStart: 0,
    lastVoiceAt: 0, ambient: [], threshold: 0.03, turnToken: 0, wakeLock: null,
    memoryContext: ''
  };

  function callReadiness() {
    var issues = [];
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      issues.push({ text: '当前浏览器不支持麦克风录音，请换用小米系统浏览器、Chrome / Edge 等支持录音的浏览器打开。', tab: 'chat' });
    }
    var v = effectiveVoice();
    if (!v) issues.push({ text: '还没有可用音色：请先在「我的 → 声音」克隆或选择一个声音（别人未就绪时会降级默认音色）。', tab: 'voices' });
    else if (!providerKey(v.provider)) issues.push({ text: '未填写 ' + providerLabel(v.provider) + ' 的 API Key（用于给「' + v.name + '」配音）。', tab: 'settings' });
    if (!llmKeyEffective()) issues.push({ text: '未填写大模型 API Key（对话大脑）。', tab: 'settings' });
    if (!String(state.settings.llmBase || '').trim() || !String(state.settings.llmModel || '').trim()) issues.push({ text: '未填写大模型接口地址或模型名。', tab: 'settings' });
    if (state.settings.sttMode !== 'api') issues.push({ text: '「语音通话」需要 API 语音识别：请到「设置 → 语音识别」把识别方式改为 API。', tab: 'settings' });
    else if (!sttConfig()) issues.push({ text: '未配置 API 语音识别：请到「设置 → 语音识别」填写识别服务（推荐硅基流动 SenseVoice、MiniMax ASR 或 StepFun ASR）。', tab: 'settings' });
    return issues;
  }

  function onCallClick() {
    if (call.active || call.starting || micAcquiring) return;
    var issues = callReadiness();
    if (issues.length) {
      showModal({
        title: '还不能开始通话',
        html: '<ul class="issue-list">' + issues.map(function (i) { return '<li>' + esc(i.text) + '</li>'; }).join('') + '</ul>',
        okText: '去完善', cancelText: '稍后',
        onOk: function () { switchTab(issues[0].tab || 'settings'); }
      });
      return;
    }
    void startCall();
  }

  function setCallPhase(phase) {
    var o = $('#callOverlay'); if (o) o.dataset.phase = phase;
  }
  function setCallStatus(text) {
    var el = $('#callStatus'); if (el) el.textContent = text || '';
  }
  function showCallSys(text) {
    var el = $('#capSys'); if (el) el.textContent = text || '';
  }
  function setOrbLevel(rms) {
    var orb = $('#callOrb'); if (!orb) return;
    orb.style.setProperty('--level', Math.max(0, Math.min(1, (rms || 0) * 5)).toFixed(2));
  }
  function updateDoneBtn() {
    var b = $('#callDoneBtn'); if (!b) return;
    b.hidden = !(call.active && call.phase === 'listening' && call.inSpeech);
  }
  function updateCallTimer() {
    if (!call.active) return;
    var el = $('#callTimer'); if (el) el.textContent = fmtDur((Date.now() - call.startedAt) / 1000);
  }

  async function startCall() {
    if (call.active || call.starting) return;
    if (chatBusy) { toast('请等当前回复完成后再通话'); return; }
    call.starting = true;
    try {
      var stream;
      try {
        stream = await requestMicStream('call', { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      } catch (err) {
        toast('无法使用麦克风：' + micErrMsg(err), 'error');
        return;
      }
      var ctx, source, analyser;
      try {
        var AC = getAudioCtor();
        ctx = new AC();
        if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
        source = ctx.createMediaStreamSource(stream);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.6;
        source.connect(analyser);
      } catch (err) {
        stopStream(stream);
        try { if (ctx) ctx.close(); } catch (e) {}
        toast('初始化麦克风失败：' + ((err && err.message) || err), 'error');
        return;
      }
      ++speakSeq; stopPlayback();
      call.ctx = ctx; call.source = source; call.analyser = analyser; call.vadBuf = new Float32Array(analyser.fftSize);
      call.stream = stream; call.active = true; call.muted = false; call.phase = 'idle'; call.turnToken = 0;
      call.inSpeech = false; call.recorder = null; call.chunks = []; call.threshold = 0.03; call.ambient = [];
      call.speechTicks = 0; call.startedAt = Date.now();
      var personaName = displayPersonaName();
      call.memoryContext = '';
      var v = effectiveVoice();
      document.body.classList.add('in-call');
      var av = $('#callAvatar'), oc = $('#callOrbCore'), nm = $('#callName'), vn = $('#callVoiceName');
      if (av) fillPersonaAvatar(av);
      if (oc) fillPersonaAvatar(oc);
      if (nm) nm.textContent = personaName;
      if (vn) vn.textContent = '音色：' + (v ? v.name : '未选择');
      var cu = $('#capUser'), ca = $('#capAi'); if (cu) cu.textContent = ''; if (ca) ca.textContent = '';
      showCallSys('');
      var overlay = $('#callOverlay'); if (overlay) overlay.hidden = false;
      setOrbLevel(0);
      var mb = $('#callMuteBtn'); if (mb) mb.textContent = '暂停聆听';
      updateDoneBtn();
      if (call.timerId) clearInterval(call.timerId);
      call.timerId = setInterval(updateCallTimer, 500);
      updateCallTimer();
      if (navigator.wakeLock && navigator.wakeLock.request) {
        try { call.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { call.wakeLock = null; }
      }
      if (!call.active) return;
      setCallPhase('listening'); setCallStatus('聆听中，请说话…');
      beginListening();
    } finally {
      call.starting = false;
    }
  }

  function readRms() {
    var a = call.analyser, buf = call.vadBuf;
    if (!a) return 0;
    if (typeof a.getFloatTimeDomainData === 'function') {
      a.getFloatTimeDomainData(buf);
      var sum = 0;
      for (var i = 0; i < buf.length; i++) { var v = buf[i]; sum += v * v; }
      return Math.sqrt(sum / buf.length);
    }
    var b = new Uint8Array(a.fftSize);
    a.getByteTimeDomainData(b);
    var s2 = 0;
    for (var j = 0; j < b.length; j++) { var x = (b[j] - 128) / 128; s2 += x * x; }
    return Math.sqrt(s2 / b.length);
  }

  function beginListening() {
    if (!call.active || call.muted || call.phase !== 'idle') return;
    if (!call.stream || !window.MediaRecorder) { failCall('当前浏览器不支持录音'); return; }
    call.phase = 'listening';
    setCallPhase('listening');
    setCallStatus('聆听中，请说话…');
    showCallSys('');
    call.inSpeech = false; call.speechTicks = 0; call.ambient = []; call.threshold = 0.03; call.lastVoiceAt = 0;
    setOrbLevel(0);
    var rec;
    try {
      var opts = recorderOptions();
      rec = opts ? new MediaRecorder(call.stream, opts) : new MediaRecorder(call.stream);
    } catch (err) { failCall('无法开始录音：' + ((err && err.message) || err)); return; }
    call.recorder = rec; call.chunks = [];
    rec.ondataavailable = function (e) { if (e.data && e.data.size) call.chunks.push(e.data); };
    rec.onstop = function () {
      var blob = new Blob(call.chunks, { type: rec.mimeType || 'audio/webm' });
      call.chunks = [];
      if (call.recorder === rec) call.recorder = null;
      if (call.phase === 'processing') void handleUtterance(blob);
    };
    try { rec.start(); } catch (err) { call.recorder = null; failCall('无法开始录音：' + ((err && err.message) || err)); return; }
    call.recordStart = performance.now();
    if (call.vadTimer) clearInterval(call.vadTimer);
    call.vadTimer = setInterval(vadTick, 50);
    updateDoneBtn();
  }

  function vadTick() {
    if (!call.active || call.phase !== 'listening' || !call.analyser) return;
    var now = performance.now();
    var rms = readRms();
    setOrbLevel(rms);
    var elapsed = now - call.recordStart;
    if (elapsed < 420) {
      call.ambient.push(rms);
      if (call.ambient.length >= 8) {
        var sorted = call.ambient.slice().sort(function (a, b) { return a - b; });
        var base = sorted[Math.floor(sorted.length * 0.3)];
        call.threshold = Math.min(0.06, Math.max(0.018, base * 2.8));
      }
    }
    var th = call.threshold || 0.03;
    if (!call.inSpeech) {
      if (rms > th) call.speechTicks += 1; else call.speechTicks = 0;
      if (call.speechTicks >= 2) {
        call.inSpeech = true; call.lastVoiceAt = now; updateDoneBtn();
      } else if (elapsed > 7000) {
        restartListening(); return;
      }
    } else {
      if (rms > th * 0.65) call.lastVoiceAt = now;
      if (now - call.lastVoiceAt > 1100) { finishUtterance(); return; }
    }
    if (elapsed > 30000) {
      if (call.inSpeech) finishUtterance(); else restartListening();
    }
  }

  function finishUtterance() {
    if (!call.active || call.phase !== 'listening') return;
    call.phase = 'processing';
    if (call.vadTimer) { clearInterval(call.vadTimer); call.vadTimer = null; }
    updateDoneBtn();
    var rec = call.recorder;
    if (rec && rec.state !== 'inactive') {
      try { rec.stop(); } catch (e) { call.recorder = null; resumeListening(); }
    } else {
      call.recorder = null;
      resumeListening();
    }
  }

  function restartListening() {
    if (call.vadTimer) { clearInterval(call.vadTimer); call.vadTimer = null; }
    var rec = call.recorder; call.recorder = null; call.chunks = [];
    if (rec) {
      rec.ondataavailable = null; rec.onstop = null;
      if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) {} }
    }
    call.phase = 'idle'; setOrbLevel(0); updateDoneBtn();
    setTimeout(function () {
      if (call.active && call.phase === 'idle' && !call.muted) beginListening();
    }, 90);
  }

  function failCall(message) {
    showCallSys(message);
    setCallStatus('出错了，即将结束通话…');
    setTimeout(function () { if (call.active) endCall(); }, 1400);
  }

  function resumeListening() {
    if (!call.active) return;
    call.phase = 'idle'; call.inSpeech = false; setOrbLevel(0); updateDoneBtn();
    if (call.muted) { setCallPhase('paused'); setCallStatus('已暂停聆听'); return; }
    setCallPhase('listening'); setCallStatus('聆听中，请说话…');
    setTimeout(function () {
      if (call.active && call.phase === 'idle' && !call.muted) beginListening();
    }, 260);
  }

  async function handleUtterance(blob) {
    if (!call.active) return;
    var token = ++call.turnToken;
    call.phase = 'transcribing';
    setOrbLevel(0);
    if (!blob || blob.size < 500) { resumeListening(); return; }
    setCallPhase('thinking'); setCallStatus('正在识别你说的话…');
    try {
      var wav = await blobToWav(blob, 16000);
      if (!call.active || token !== call.turnToken) return;
      if (wav.size < 3000) { resumeListening(); return; }
      var cfg = sttConfig();
      if (!cfg) throw new Error('未配置 API 语音识别，请到「设置」填写。');
      var text = await API.transcribe({ baseUrl: cfg.baseUrl, apiKey: cfg.key, model: cfg.model, audioBlob: wav });
      if (!call.active || token !== call.turnToken) return;
      if (!text) { showCallSys('没听清，你再说一遍好吗？'); resumeListening(); return; }
      var capU = $('#capUser'); if (capU) capU.textContent = text;
      var caps = $('.call-captions'); if (caps) caps.scrollTop = caps.scrollHeight;
      await callTurn(text, token);
    } catch (err) {
      if (!call.active || token !== call.turnToken) return;
      showCallSys('出错了：' + ((err && err.message) || err));
      await sleep(2600);
      if (call.active && token === call.turnToken) resumeListening();
    }
  }

  async function callTurn(text, token) {
    setCallPhase('thinking'); setCallStatus('正在思考…');
    appendMessage('user', text); renderMessages();
    var botMsg;
    try {
      try {
        if (window.VoiceContext && typeof VoiceContext.build === 'function') {
          var ctxRes = await VoiceContext.build({
            targetPersonaId: activeTarget && activeTarget.id ? activeTarget.id : null,
            mode: 'call', query: text
          });
          call.memoryContext = (ctxRes && ctxRes.text) || '';
        }
      } catch (e) { call.memoryContext = ''; }
      if (!call.active || token !== call.turnToken) return;
      var reply = await API.chat({
        baseUrl: state.settings.llmBase,
        apiKey: llmKeyEffective(),
        model: state.settings.llmModel.trim(),
        messages: buildLlmMessages(call.memoryContext || ''),
        temperature: 0.8
      });
      if (!call.active || token !== call.turnToken) return;
      botMsg = appendMessage('assistant', reply);
      renderMessages();
    } catch (err) {
      if (!call.active || token !== call.turnToken) return;
      var ca = $('#capAi'); if (ca) ca.textContent = '（回复失败：' + ((err && err.message) || err) + '）';
      setCallStatus('回复失败，即将继续聆听…');
      await sleep(2400);
      if (call.active && token === call.turnToken) resumeListening();
      return;
    }
    if (!call.active || token !== call.turnToken) return;
    var capA = $('#capAi'); if (capA) capA.textContent = botMsg.content;
    var caps = $('.call-captions'); if (caps) caps.scrollTop = caps.scrollHeight;
    setCallPhase('speaking'); setCallStatus('正在说话…');
    var blobs;
    try {
      blobs = await synthesizeMessage(botMsg);
    } catch (err) {
      if (!call.active || token !== call.turnToken) return;
      showCallSys('语音生成失败：' + ((err && err.message) || err));
      await sleep(2400);
      if (call.active && token === call.turnToken) resumeListening();
      return;
    }
    if (!call.active || token !== call.turnToken) return;
    try {
      await playBlobs(blobs);
    } catch (err) {
      if (!call.active || token !== call.turnToken) return;
      showCallSys('播放失败：' + ((err && err.message) || err));
      await sleep(1600);
    }
    if (call.active && token === call.turnToken) resumeListening();
  }

  function toggleMute() {
    if (!call.active) return;
    var mb = $('#callMuteBtn');
    if (!call.muted) {
      call.muted = true;
      if (call.phase === 'listening') {
        if (call.vadTimer) { clearInterval(call.vadTimer); call.vadTimer = null; }
        var rec = call.recorder; call.recorder = null; call.chunks = [];
        if (rec) {
          rec.ondataavailable = null; rec.onstop = null;
          if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) {} }
        }
        call.phase = 'idle'; call.inSpeech = false; setOrbLevel(0);
        setCallPhase('paused'); setCallStatus('已暂停聆听');
      }
      if (mb) mb.textContent = '继续聆听';
      updateDoneBtn();
    } else {
      call.muted = false;
      if (mb) mb.textContent = '暂停聆听';
      if (call.phase === 'idle') resumeListening();
    }
  }

  function endCall() {
    var overlay = $('#callOverlay');
    if (!call.active) { if (overlay) overlay.hidden = true; return; }
    call.active = false;
    call.turnToken += 1;
    if (call.vadTimer) { clearInterval(call.vadTimer); call.vadTimer = null; }
    if (call.timerId) { clearInterval(call.timerId); call.timerId = null; }
    var rec = call.recorder; call.recorder = null; call.chunks = [];
    if (rec) {
      rec.ondataavailable = null; rec.onstop = null;
      if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) {} }
    }
    stopStream(call.stream); call.stream = null;
    if (call.ctx) { try { call.ctx.close(); } catch (e) {} call.ctx = null; }
    call.source = null; call.analyser = null; call.vadBuf = null;
    if (call.wakeLock) { try { call.wakeLock.release(); } catch (e) {} call.wakeLock = null; }
    ++speakSeq; stopPlayback();
    call.phase = 'idle'; call.muted = false; call.inSpeech = false; call.memoryContext = '';
    setOrbLevel(0); updateDoneBtn();
    document.body.classList.remove('in-call');
    if (overlay) { overlay.hidden = true; overlay.dataset.phase = 'idle'; }
    var cu = $('#capUser'), ca = $('#capAi'); if (cu) cu.textContent = ''; if (ca) ca.textContent = '';
    showCallSys('');
    var mb = $('#callMuteBtn'); if (mb) mb.textContent = '暂停聆听';
  }

  /* ============================================================
   * 设置
   * ============================================================ */
  function syncSettingsUI() {
    var s = state.settings;
    $$('[data-setting]').forEach(function (inp) {
      var k = inp.dataset.setting; if (!(k in s)) return;
      if (inp.type === 'checkbox') inp.checked = !!s[k];
      else inp.value = s[k] == null ? '' : s[k];
    });
    var sv = $('#speedVal'); if (sv) sv.textContent = formatSpeed(s.speed);
    $$('#providerSeg [data-provider]').forEach(function (b) { b.classList.toggle('active', b.dataset.provider === s.cloneProvider); });
    renderProviderUI();
    renderSttUI();
    updateHeader();
  }

  function sampleAfterProviderChange() {
    if (!sample.buffer) return;
    refreshTrimLengths();
    var sel = $('#trimLen');
    var vals = sel ? $$('option', sel).map(function (o) { return parseFloat(o.value); }) : [];
    if (!vals.length) return;
    if (vals.indexOf(sample.len) < 0) {
      var limit = state.settings.cloneProvider === 'stepfun' ? 10 : 30;
      sample.len = vals.indexOf(10) >= 0 ? 10 : (vals.filter(function (v) { return v <= limit; }).pop() || vals[vals.length - 1]);
    }
    if (sel) sel.value = String(sample.len);
    sample.wavCache = null; sample.wavKey = '';
    onTrimChanged();
  }

  function maybeFollowSttPreset(oldP, newP) {
    var s = state.settings;
    var oldPreset = STT_PRESETS[oldP], newPreset = STT_PRESETS[newP];
    if (!newPreset) return;
    var curBase = String(s.sttBase || '').trim().replace(/\/+$/, '');
    if (!curBase) {
      // 留空：跟随
    } else {
      var isOld = oldPreset && curBase === oldPreset.base;
      var isAnyPreset = Object.keys(STT_PRESETS).some(function (k) { return curBase === STT_PRESETS[k].base; });
      if (!isOld && !isAnyPreset) return;   // 用户自定义的识别地址，不覆盖
    }
    s.sttBase = newPreset.base;
    s.sttModel = newPreset.model;
    var baseEl = $('#sttBase'), modelEl = $('#sttModel');
    if (baseEl) baseEl.value = s.sttBase;
    if (modelEl) modelEl.value = s.sttModel;
    renderSttUI();
  }

  function renderProviderUI() {
    var p = state.settings.cloneProvider;
    var info = PROVIDER_INFO[p] || PROVIDER_INFO.siliconflow;
    $$('#providerSeg [data-provider]').forEach(function (b) { b.classList.toggle('active', b.dataset.provider === p); });
    $$('[data-provider-panel]').forEach(function (el) { el.hidden = el.dataset.providerPanel !== p; });
    var pill = $('#cloneProviderPill'); if (pill) pill.textContent = info.label;
    var hint = $('#cloneHint'); if (hint) hint.textContent = info.cloneHint;
    var tf = $('#transcriptField'); if (tf) tf.hidden = !info.needsTranscript;
    updateCloneKeyHint();
    if (sample.buffer) { updateTrimUI(); maybeAutoTranscribe(); }
    updateCloneButton();
  }

  function renderSttUI() {
    var mode = state.settings.sttMode;
    var apiFields = $('#sttApiFields'); if (apiFields) apiFields.hidden = mode !== 'api';
    var hint = $('#sttHint');
    if (hint) {
      hint.textContent = mode === 'api'
        ? '用于语音输入和通话时把你说的话转成文字。推荐「硅基流动 SenseVoice」（模型 FunAudioLLM/SenseVoiceSmall）、「MiniMax ASR」（模型 asr-1.0）或「StepFun ASR」（模型 stepaudio-2.5-asr）；识别地址是哪家、识别 Key 又留空时，会自动沿用「语音服务」里同一家的 API Key。也可以填写其它 OpenAI 兼容的识别接口（如 whisper-1）。'
        : '浏览器自带的语音识别只在文字聊天的麦克风里可用，且在国内网络下通常不可用；「语音通话」仍然需要配置 API 语音识别。';
    }
  }

  async function testLlmConnection() {
    var btn = $('#testLlmBtn'), st = $('#testLlmStatus'); if (!btn || !st) return;
    var s = state.settings;
    st.className = 'mini status-line'; st.textContent = '';
    var key = llmKeyEffective();
    if (!key) { st.textContent = '请先填写 API Key'; st.classList.add('bad'); return; }
    btn.disabled = true;
    var old = btn.textContent; btn.textContent = '测试中…';
    try {
      var reply = await API.chat({
        baseUrl: s.llmBase, apiKey: key, model: String(s.llmModel || '').trim(),
        messages: [{ role: 'user', content: '你好，请只回复“连接成功”四个字。' }],
        temperature: 0, maxTokens: 24
      });
      st.className = 'mini status-line ok';
      st.textContent = '连接成功：' + reply.slice(0, 24);
      toast('大模型连接成功', 'ok');
    } catch (err) {
      st.className = 'mini status-line bad';
      st.textContent = (err && err.message) || String(err);
      toast('连接失败：' + ((err && err.message) || err), 'error');
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  }

  async function testVoiceSynthesis() {
    var btn = $('#testVoiceBtn'), st = $('#testVoiceStatus'); if (!btn || !st) return;
    st.className = 'mini status-line'; st.textContent = '';
    var s = state.settings, p = s.cloneProvider;
    var current = getCurrentVoice();
    var useProvider, voiceId, testKey, label;
    if (current && providerKey(current.provider)) {
      useProvider = current.provider; voiceId = current.voice; testKey = providerKey(current.provider); label = current.name;
    } else {
      var key = providerKey(p);
      if (!key) { st.textContent = '请先填写 ' + providerLabel(p) + ' 的 API Key'; st.classList.add('bad'); return; }
      useProvider = p; testKey = key;
      if (p === 'siliconflow') { voiceId = 'FunAudioLLM/CosyVoice2-0.5B:alex'; label = 'Alex（预设音色）'; }
      else if (p === 'minimax') { voiceId = 'male-qn-qingse'; label = '青涩青年（系统音色）'; }
      else if (p === 'stepfun') {
        var sp = API.PRESETS.find(function (x) { return x.provider === 'stepfun'; });
        voiceId = sp ? sp.voice : 'cixingnansheng';
        label = (sp ? sp.name : '磁性男声') + '（官方音色）';
      } else { st.textContent = 'ElevenLabs 请先克隆一个声音，再点音色上的「试听」'; st.classList.add('bad'); return; }
    }
    btn.disabled = true;
    var old = btn.textContent; btn.textContent = '生成中…';
    var seq = ++speakSeq;
    try {
      var blob = await API.tts(useProvider, {
        apiKey: testKey, text: '你好，这是一段试听语音。', voice: voiceId,
        speed: s.speed, model: ttsModelFor(useProvider)
      });
      if (seq !== speakSeq) return;
      st.className = 'mini status-line ok';
      st.textContent = '合成成功，正在播放（' + label + '）';
      await playBlobs([blob]);
    } catch (err) {
      if (seq === speakSeq) {
        st.className = 'mini status-line bad';
        st.textContent = (err && err.message) || String(err);
      }
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  }

  function doResetAll() {
    releaseAllMedia();
    resetSample(true);
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    try { if (window.LifeModule && typeof window.LifeModule.clearAll === 'function') window.LifeModule.clearAll(true); } catch (e) {}
    try { if (window.MemoryModule && typeof window.MemoryModule.clearAll === 'function') window.MemoryModule.clearAll(true); } catch (e) {}
    state = { settings: Object.assign({}, DEFAULT_SETTINGS), voices: [], currentVoiceId: null, messages: [] };
    ttsCache.clear(); ++speakSeq; stopPlayback();
    syncSettingsUI(); renderVoiceArea(); renderChatHeader(); renderMessages(); updateHeader();
    toast('已清空全部本地数据', 'ok');
  }

  function bindSettings() {
    $$('[data-setting]').forEach(function (inp) {
      var key = inp.dataset.setting;
      var evt = (inp.tagName === 'SELECT' || inp.type === 'checkbox') ? 'change' : 'input';
      inp.addEventListener(evt, function () {
        var v = inp.type === 'checkbox' ? inp.checked : inp.value;
        if (key === 'speed') {
          v = parseFloat(v); if (!isFinite(v)) v = 1;
          var sv = $('#speedVal'); if (sv) sv.textContent = formatSpeed(v);
          ttsCache.clear(); ++speakSeq; stopPlayback();
        }
        state.settings[key] = v;
        if (key === 'sfKey' || key === 'mmKey' || key === 'stepKey' || key === 'elKey' || key === 'llmKey' || key === 'sttKey') updateCloneKeyHint();
        if (key === 'mmModel' || key === 'elModel') ttsCache.clear();
        if (key === 'sttMode') renderSttUI();
        if (key === 'personaName' || key === 'personaDesc') { renderChatHeader(); if (!state.messages.length) renderMessages(); }
        scheduleSave();
        updateHeader();
      });
    });

    var seg = $('#providerSeg');
    if (seg) seg.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-provider]') : null; if (!b) return;
      var p = b.dataset.provider;
      if (!p || p === state.settings.cloneProvider) return;
      var oldP = state.settings.cloneProvider;
      state.settings.cloneProvider = p;
      maybeFollowSttPreset(oldP, p);
      sampleAfterProviderChange();
      scheduleSave();
      renderProviderUI(); updateHeader(); renderPresets();
    });

    $$('[data-eye]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var inp = document.getElementById(btn.dataset.eye); if (!inp) return;
        var show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? '隐藏' : '显示';
      });
    });

    var llmPresets = $('#llmPresets');
    if (llmPresets) llmPresets.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-llm]') : null; if (!b) return;
      var p = LLM_PRESETS[b.dataset.llm]; if (!p) return;
      state.settings.llmBase = p.base; state.settings.llmModel = p.model;
      var baseEl = $('#llmBase'), modelEl = $('#llmModel');
      if (baseEl) baseEl.value = p.base;
      if (modelEl) modelEl.value = p.model;
      scheduleSave(); updateHeader();
      toast('已填入 ' + b.textContent.trim() + ' 的接口和模型');
    });

    var sttPresets = $('#sttPresets');
    if (sttPresets) sttPresets.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-stt]') : null; if (!b) return;
      var p = STT_PRESETS[b.dataset.stt]; if (!p) return;
      state.settings.sttBase = p.base; state.settings.sttModel = p.model;
      var baseEl = $('#sttBase'), modelEl = $('#sttModel');
      if (baseEl) baseEl.value = p.base;
      if (modelEl) modelEl.value = p.model;
      scheduleSave(); renderSttUI();
      toast('已填入 ' + b.textContent.trim());
    });

    var testLlm = $('#testLlmBtn'); if (testLlm) testLlm.addEventListener('click', function () { void testLlmConnection(); });
    var testVoice = $('#testVoiceBtn'); if (testVoice) testVoice.addEventListener('click', function () { void testVoiceSynthesis(); });

    var clearKeys = $('#clearKeysBtn');
    if (clearKeys) clearKeys.addEventListener('click', async function () {
      var ok = await confirmModal({
        title: '清除所有 API Key',
        html: '将清空本机保存的语音服务、大模型和语音识别的 API Key。音色记录与聊天记录会保留，但需要重新填写 Key 才能继续使用。',
        okText: '清除', cancelText: '取消', danger: true
      });
      if (!ok) return;
      ['sfKey', 'mmKey', 'stepKey', 'elKey', 'llmKey', 'sttKey'].forEach(function (k) { state.settings[k] = ''; });
      saveState(); syncSettingsUI();
      toast('已清除所有 API Key', 'ok');
    });

    var resetAll = $('#resetAllBtn');
    if (resetAll) resetAll.addEventListener('click', async function () {
      var ok = await confirmModal({
        title: '清空全部本地数据',
        html: '将删除本机保存的所有设置、API Key、音色记录、聊天记录、人生时间表与对话记忆，且无法恢复。<br>服务商账号里的音色不会被删除。',
        okText: '全部清空', cancelText: '取消', danger: true
      });
      if (!ok) return;
      doResetAll();
    });
  }

  /* ============================================================
   * 事件绑定
   * ============================================================ */
  function switchTab(tab) {
    var routes = { chat: '#/chat', voices: '#/me/voice', settings: '#/settings', life: '#/me/timeline', memory: '#/me/timeline', me: '#/me/timeline', others: '#/others' };
    var h = routes[tab] || '#/chat';
    try {
      if (window.VoiceApp2 && typeof window.VoiceApp2.go === 'function') { window.VoiceApp2.go(h); return; }
    } catch (e) {}
    try { if (location.hash !== h) location.hash = h; else if (window.VoiceApp2 && window.VoiceApp2.applyRoute) window.VoiceApp2.applyRoute(); } catch (e) {}
  }

  function bindTabs() {
    var bar = $('.tabbar'); if (!bar) return;
    bar.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-tab]') : null; if (!b) return;
      if (window.VoiceApp2 && typeof window.VoiceApp2.openTab === 'function') {
        window.VoiceApp2.openTab(b.dataset.tab);
        return;
      }
      switchTab(b.dataset.tab);
    });
  }

  function bindVoices() {
    var view = $('#me-voice'); if (!view) return;
    view.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-action]') : null; if (!btn) return;
      var action = btn.dataset.action;
      if (action === 'go-chat') { switchTab('chat'); var inp = $('#chatInput'); if (inp) setTimeout(function () { try { inp.focus(); } catch (x) {} }, 120); }
      else if (action === 'preview-current') { var v = getCurrentVoice(); if (v) void previewVoiceById(v.id); }
      else if (action === 'use-voice') { selectVoiceById(btn.dataset.id); }
      else if (action === 'preview-voice') { void previewVoiceById(btn.dataset.id); }
      else if (action === 'delete-voice') { void deleteVoice(btn.dataset.id); }
      else if (action === 'use-preset') { selectPreset(btn.dataset.id); }
    });
  }

  function bindChat() {
    var send = $('#sendBtn'); if (send) send.addEventListener('click', function () { if (!cancelChat()) sendFromInput(); });
    var input = $('#chatInput');
    if (input) input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendFromInput(); }
    });
    var mic = $('#chatMicBtn'); if (mic) mic.addEventListener('click', function () { void toggleChatMic(); });
    var clear = $('#clearChatBtn'); if (clear) clear.addEventListener('click', function () { void clearChat(); });
    var callBtn = $('#callBtn'); if (callBtn) callBtn.addEventListener('click', onCallClick);
    var vh = $('#chatVoiceHint'); if (vh) vh.addEventListener('click', function () { switchTab('voices'); });
    var list = $('#chatList');
    if (list) list.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-replay]') : null; if (!btn) return;
      if (chatBusy) { toast('请等待当前回复完成'); return; }
      var id = btn.dataset.replay;
      var msg = state.messages.find(function (m) { return m.id === id; });
      if (msg) void replayChatMessage(msg, btn);
    });
  }

  function bindClone() {
    var pick = $('#pickBtn');
    if (pick) pick.addEventListener('click', function () { if (!pick.disabled) { var fi = $('#fileInput'); if (fi) fi.click(); } });
    var fi = $('#fileInput');
    if (fi) fi.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) void loadSampleFile(f);
    });
    var recBtn = $('#recBtn');
    if (recBtn) recBtn.addEventListener('click', function () {
      if (sampleRec.recording) stopSampleRec(); else void startSampleRec();
    });
    var range = $('#trimStart');
    if (range) range.addEventListener('input', function () { sample.start = Math.max(0, parseFloat(this.value) || 0); onTrimChanged(); });
    var lenSel = $('#trimLen');
    if (lenSel) lenSel.addEventListener('change', function () { sample.len = parseFloat(this.value) || 10; onTrimChanged(); });
    var prev = $('#previewSampleBtn'); if (prev) prev.addEventListener('click', function () { void previewSample(); });
    var clear = $('#clearSampleBtn'); if (clear) clear.addEventListener('click', function () { resetSample(false); });
    var nameInp = $('#voiceNameInput'); if (nameInp) nameInp.addEventListener('input', function () { setCloneError(''); updateCloneButton(); });
    var tr = $('#transcriptInput');
    if (tr) tr.addEventListener('input', function () {
      var has = !!this.value.trim();
      sample.transcriptSource = has ? 'manual' : '';
      if (has) setTranscribeStatus('');
      updateCloneButton();
    });
    var consent = $('#consentCheck'); if (consent) consent.addEventListener('change', updateCloneButton);
    var autoBtn = $('#autoTranscribeBtn');
    if (autoBtn) autoBtn.addEventListener('click', function () {
      if (!sample.buffer || sample.transcribing) return;
      void autoTranscribeSample(true);
    });
    var cloneBtn = $('#cloneBtn'); if (cloneBtn) cloneBtn.addEventListener('click', function () { void doClone(); });
  }

  function bindCall() {
    var end = $('#callEndBtn'); if (end) end.addEventListener('click', endCall);
    var mute = $('#callMuteBtn'); if (mute) mute.addEventListener('click', toggleMute);
    var done = $('#callDoneBtn'); if (done) done.addEventListener('click', finishUtterance);
  }

  function bindModal() {
    var ok = $('#modalOk'), cancel = $('#modalCancel'), modal = $('#modal');
    if (ok) ok.addEventListener('click', function () { closeModal(true); });
    if (cancel) cancel.addEventListener('click', function () { closeModal(false); });
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal && !modal.hidden) closeModal(false);
    });
  }

  function bindMisc() {
    window.addEventListener('pagehide', function () {
      try { releaseAllMedia(); } catch (e) {}
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; saveState(); }
    });
    var rz = null;
    window.addEventListener('resize', function () {
      if (rz) clearTimeout(rz);
      rz = setTimeout(function () {
        var view = $('#me-voice-pane');
        if (sample.buffer && view && !view.hidden) drawWaveform();
      }, 160);
    });
  }

  /* ============================================================
   * 启动
   * ============================================================ */
  function addMockTools() {
    var card = $('#cloneCard'); if (!card) return;
    var old = $('#mockLoadBtn'); if (old) old.remove();
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'mockLoadBtn'; b.className = 'btn tiny ghost'; b.textContent = '加载 12 秒测试录音（仅 mock 模式）';
    b.style.marginTop = '9px';
    b.addEventListener('click', function () {
      try {
        var ctx = new (getAudioCtor())();
        var rate = 24000, sec = 12, frames = rate * sec;
        var buf = ctx.createBuffer(1, frames, rate);
        var d = buf.getChannelData(0);
        for (var i = 0; i < frames; i++) {
          var t = i / rate;
          var env = 0.35 + 0.3 * Math.sin(t * Math.PI * 2.1) * Math.sin(t * 0.9);
          var syllable = 0.55 + 0.45 * Math.sin(t * 18);
          d[i] = Math.sin(2 * Math.PI * (180 + 40 * Math.sin(t * 3.3)) * t) * env * syllable * 0.5;
        }
        try { ctx.close(); } catch (e) {}
        adoptSample(buf, '测试录音.wav', null).catch(function (err) { toast('测试录音加载失败：' + ((err && err.message) || err), 'error'); });
      } catch (err) { toast('无法生成测试录音：' + ((err && err.message) || err), 'error'); }
    });
    var row = card.querySelector('.row.gap');
    if (row && row.parentNode) row.parentNode.insertBefore(b, row.nextSibling); else card.appendChild(b);
  }

  function init() {
    window.__vmReleaseMedia = releaseAllMedia;
    try {
      window.VoiceMateBridge = {
        isChatBusy: function () { return chatBusy; },
        getLlmConfig: function () {
          return {
            baseUrl: String(state.settings.llmBase || ''),
            apiKey: llmKeyEffective(),
            model: String(state.settings.llmModel || '').trim()
          };
        },
        getRecentUserMessages: function (limit) {
          var maxN = Math.max(1, parseInt(limit, 10) || 30), arr = [];
          for (var i = state.messages.length - 1; i >= 0 && arr.length < maxN; i--) {
            var m = state.messages[i];
            if (m && m.role === 'user' && typeof m.content === 'string' && m.content.trim()) {
              arr.push({ content: m.content.trim(), ts: m.ts || null });
            }
          }
          return arr.reverse();
        },
        getVoiceRuntime: function () {
          return {
            voices: state.voices.map(function (v) { return { id: v.id, name: v.name, provider: v.provider, voice: v.voice, builtin: !!v.builtin, createdAt: v.createdAt }; }),
            currentVoiceId: state.currentVoiceId,
            cloneProvider: state.settings.cloneProvider,
            speed: state.settings.speed,
            providerKeys: {
              siliconflow: providerKey('siliconflow'), minimax: providerKey('minimax'),
              stepfun: providerKey('stepfun'), elevenlabs: providerKey('elevenlabs')
            },
            models: {
              siliconflow: API.MODELS.siliconflow,
              minimax: state.settings.mmModel || API.MODELS.minimax,
              stepfun: API.MODELS.stepfun,
              elevenlabs: state.settings.elModel || API.MODELS.elevenlabs
            }
          };
        },
        addLegacyVoice: function (v) {
          if (!v || ['siliconflow', 'minimax', 'stepfun', 'elevenlabs'].indexOf(v.provider) < 0 || !v.voice) return null;
          var dup = state.voices.filter(function (x) { return x.provider === v.provider && x.voice === v.voice; })[0];
          if (dup) return dup;
          var voice = { id: 'v-' + uid(), name: String(v.name || '声音').slice(0, 20), provider: v.provider, voice: v.voice, createdAt: Number(v.createdAt) || Date.now() };
          state.voices.unshift(voice);
          saveState(); renderVoiceArea(); renderChatHeader(); updateHeader();
          return voice;
        },
        getMessages: function () {
          return state.messages.map(function (m) { return { id: m.id, role: m.role, content: m.content, ts: m.ts }; });
        },
        setMessages: function (list) {
          state.messages = (Array.isArray(list) ? list : []).filter(function (m) {
            return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
          }).map(function (m) { return { id: m.id || uid(), role: m.role, content: m.content, ts: m.ts || Date.now() }; }).slice(-200);
          saveState(); renderMessages();
        },
        applyTarget: function (info) {
          activeTarget = info || null;
          ttsCache.clear(); ++speakSeq; stopPlayback();
          renderChatHeader(); renderMessages(); updateHeader();
        },
        refreshChatUI: function () { renderChatHeader(); renderMessages(); updateHeader(); },
        getActiveTarget: function () { return activeTarget; },
        getSettingsPersona: function () { return { name: String(state.settings.personaName || '小伴'), desc: String(state.settings.personaDesc || '') }; },
        getSttConfig: function () { return sttConfig(); }
      };
    } catch (e) {}
    if (MOCK_MODE) {
      API.setEndpoints({
        siliconflow: location.origin + '/mock/siliconflow',
        minimax: location.origin + '/mock/minimax',
        stepfun: location.origin + '/mock/stepfun',
        elevenlabs: location.origin + '/mock/elevenlabs'
      });
      try {
        if (!localStorage.getItem('voicemate_mock_v3')) {
          state.settings.cloneProvider = 'siliconflow';
          state.settings.sfKey = 'test-key';
          state.settings.mmKey = 'test-key';
          state.settings.stepKey = 'test-key';
          state.settings.llmBase = location.origin + '/mock/llm';
          state.settings.llmModel = 'mock-model';
          state.settings.llmKey = 'test-key';
          state.settings.sttBase = location.origin + '/mock/stt';
          state.settings.sttModel = 'mock-stt';
          state.settings.sttKey = 'test-key';
        }
      } catch (e) {}
      addMockTools();
    }
    if (!getCurrentVoice() && state.voices.length) state.currentVoiceId = state.voices[0].id;
    bindTabs(); bindVoices(); bindChat(); bindClone(); bindCall(); bindSettings(); bindModal(); bindMisc();
    syncSettingsUI();
    renderVoiceArea(); renderChatHeader(); renderMessages(); updateHeader();
    try { if (window.VoiceApp2 && typeof window.VoiceApp2.boot === 'function') window.VoiceApp2.boot(); } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
