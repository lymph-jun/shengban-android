/*
 * 声伴 VoiceMate · API 适配层
 * 支持：硅基流动 SiliconFlow / MiniMax / ElevenLabs 的声音克隆与合成，
 * 以及 OpenAI 兼容的对话、语音识别接口。
 * 浏览器中挂载为 window.VoiceAPI；Node 中可直接 require 用于测试。
 */
(function (root) {
  'use strict';

  var DEFAULT_ENDPOINTS = {
    minimax: 'https://api.minimax.cn/v1',
    stepfun: 'https://api.stepfun.com/v1',
    elevenlabs: 'https://api.elevenlabs.io/v1',
    siliconflow: 'https://api.siliconflow.cn/v1'
  };
  var endpoints = Object.assign({}, DEFAULT_ENDPOINTS);

  var MODELS = {
    minimax: 'speech-2.8-turbo',
    stepfun: 'stepaudio-3-tts',
    elevenlabs: 'eleven_multilingual_v2',
    siliconflow: 'FunAudioLLM/CosyVoice2-0.5B'
  };

  var PRESETS = [
    // 硅基流动 CosyVoice2 预设音色
    { id: 'sf-alex', name: 'Alex · 沉稳男声', desc: '硅基流动 · 男声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:alex' },
    { id: 'sf-benjamin', name: 'Benjamin · 低沉男声', desc: '硅基流动 · 男声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:benjamin' },
    { id: 'sf-charles', name: 'Charles · 磁性男声', desc: '硅基流动 · 男声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:charles' },
    { id: 'sf-david', name: 'David · 欢快男声', desc: '硅基流动 · 男声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:david' },
    { id: 'sf-anna', name: 'Anna · 沉稳女声', desc: '硅基流动 · 女声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:anna' },
    { id: 'sf-bella', name: 'Bella · 激情女声', desc: '硅基流动 · 女声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:bella' },
    { id: 'sf-claire', name: 'Claire · 温柔女声', desc: '硅基流动 · 女声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:claire' },
    { id: 'sf-diana', name: 'Diana · 欢快女声', desc: '硅基流动 · 女声', provider: 'siliconflow', voice: 'FunAudioLLM/CosyVoice2-0.5B:diana' },
    // MiniMax 官方系统音色
    { id: 'mm-qingse', name: '青涩青年', desc: 'MiniMax · 男声', provider: 'minimax', voice: 'male-qn-qingse' },
    { id: 'mm-jingying', name: '精英青年', desc: 'MiniMax · 男声', provider: 'minimax', voice: 'male-qn-jingying' },
    { id: 'mm-shaonv', name: '少女音色', desc: 'MiniMax · 女声', provider: 'minimax', voice: 'female-shaonv' },
    { id: 'mm-yujie', name: '御姐音色', desc: 'MiniMax · 女声', provider: 'minimax', voice: 'female-yujie' },
    { id: 'mm-chengshu', name: '成熟女性', desc: 'MiniMax · 女声', provider: 'minimax', voice: 'female-chengshu' },
    { id: 'mm-tianmei', name: '甜美女性', desc: 'MiniMax · 女声', provider: 'minimax', voice: 'female-tianmei' },
    { id: 'mm-warm-bestie', name: '温暖闺蜜', desc: 'MiniMax · 女声', provider: 'minimax', voice: 'Chinese (Mandarin)_Warm_Bestie' },
    { id: 'mm-gentleman', name: '温润男声', desc: 'MiniMax · 男声', provider: 'minimax', voice: 'Chinese (Mandarin)_Gentleman' },
    { id: 'mm-lyrical', name: '抒情男声', desc: 'MiniMax · 男声', provider: 'minimax', voice: 'Chinese (Mandarin)_Lyrical_Voice' },
    { id: 'mm-news-anchor', name: '新闻女声', desc: 'MiniMax · 女声', provider: 'minimax', voice: 'Chinese (Mandarin)_News_Anchor' },
    // StepFun 官方音色（stepaudio-3-tts）
    { id: 'sf-qingjuan', name: '清隽女声', desc: 'StepFun · 女声', provider: 'stepfun', voice: 'qingjuannvsheng' },
    { id: 'sf-tianrun', name: '甜润女声', desc: 'StepFun · 女声', provider: 'stepfun', voice: 'tianrunnvsheng' },
    { id: 'sf-wenrou', name: '温柔男声', desc: 'StepFun · 男声', provider: 'stepfun', voice: 'wenrounansheng' },
    { id: 'sf-cixing', name: '磁性男声', desc: 'StepFun · 男声', provider: 'stepfun', voice: 'cixingnansheng' },
    { id: 'sf-zhengpai', name: '正派青年', desc: 'StepFun · 男声', provider: 'stepfun', voice: 'zhengpaiqingnian' },
    { id: 'sf-yuanqi', name: '元气少女', desc: 'StepFun · 女声', provider: 'stepfun', voice: 'yuanqishaonv' },
    { id: 'sf-ruya', name: '儒雅男士', desc: 'StepFun · 男声', provider: 'stepfun', voice: 'ruyananshi' },
    { id: 'sf-jingdian', name: '经典女声', desc: 'StepFun · 女声', provider: 'stepfun', voice: 'jingdiannvsheng' }
  ];

  function setEndpoints(overrides) {
    if (!overrides || typeof overrides !== 'object') return;
    Object.keys(overrides).forEach(function (k) {
      if (overrides[k]) endpoints[k] = String(overrides[k]).replace(/\/+$/, '');
    });
  }

  function resetEndpoints() {
    endpoints = Object.assign({}, DEFAULT_ENDPOINTS);
  }

  function VoiceApiError(message, info) {
    this.name = 'VoiceApiError';
    this.message = message;
    this.status = (info && info.status) || 0;
    this.code = (info && info.code) || null;
    this.provider = (info && info.provider) || '';
    this.detail = (info && info.detail) || '';
    if (Error.captureStackTrace) Error.captureStackTrace(this, VoiceApiError);
  }
  VoiceApiError.prototype = Object.create(Error.prototype);
  VoiceApiError.prototype.constructor = VoiceApiError;
  VoiceApiError.prototype.toString = function () { return this.name + ': ' + this.message; };

  function truncate(s, n) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    n = n || 300;
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  function parseJsonSafe(text) {
    if (typeof text !== 'string') return null;
    try { return JSON.parse(text); } catch (e) { return null; }
  }

  function clamp(v, lo, hi) {
    v = Number(v);
    if (!isFinite(v)) v = 1;
    return Math.min(hi, Math.max(lo, v));
  }

  function extractErr(data, raw) {
    if (data && typeof data === 'object') {
      var parts = [];
      if (data.error) {
        if (typeof data.error === 'string') parts.push(data.error);
        else if (data.error.message) parts.push(data.error.message);
      }
      if (data.base_resp && data.base_resp.status_msg && data.base_resp.status_code !== 0) {
        parts.push(data.base_resp.status_msg);
      }
      if (data.message) parts.push(data.message);
      if (data.msg) parts.push(data.msg);
      if (data.detail) {
        if (typeof data.detail === 'string') parts.push(data.detail);
        else if (Array.isArray(data.detail)) {
          parts.push(data.detail.map(function (d) { return (d && (d.msg || JSON.stringify(d))) || ''; }).join('; '));
        } else if (typeof data.detail === 'object') {
          parts.push(data.detail.message || data.detail.status || '');
        }
      }
      parts = parts.filter(function (p) { return typeof p === 'string' && p.trim() && p.trim().toLowerCase() !== 'success'; });
      if (parts.length) return truncate(parts.join(' · '));
    }
    return truncate(raw);
  }

  function makeError(provider, status, data, raw) {
    var code = null;
    if (data && typeof data === 'object') {
      if (data.base_resp && data.base_resp.status_code != null) code = data.base_resp.status_code;
      else if (data.code != null) code = data.code;
      else if (data.error && data.error.code != null) code = data.error.code;
    }
    var detail = extractErr(data, raw);
    var msg = '';

    if (provider === 'siliconflow') {
      if (status === 401 || /invalid token|unauthori[sz]ed|invalid api key/i.test(detail)) msg = '硅基流动 API Key 无效，请到「设置」检查。';
      else if (status === 402 || code === 30001) msg = '硅基流动账户余额不足（合成语音按字数计费），请充值后再试。';
      else if (status === 403) msg = '硅基流动拒绝访问：音色克隆需要先在平台完成实名认证，或该 Key 没有权限。';
      else if (status === 429) msg = '硅基流动请求太频繁或额度受限，请稍后再试。';
      else if (status >= 500) msg = '硅基流动服务暂时不可用，请稍后再试。';
    } else if (provider === 'minimax') {
      var mm = {
        1004: 'MiniMax 鉴权失败，请检查 API Key 是否填写正确。',
        1008: 'MiniMax 账户余额不足，请充值后再试。',
        2038: 'MiniMax 拒绝访问：音色复刻需要先在 MiniMax 开放平台完成实名认证。',
        2037: 'MiniMax 要求参考音频时长为 10 秒~5 分钟，请重新截取或录制。',
        1043: '录音内容与填写的文字相似度不够，请核对录音原文后重试。',
        1026: '上传的音频或文字涉及敏感内容，被 MiniMax 拒绝。',
        1002: 'MiniMax 提示请求太频繁，请稍后再试。',
        1001: 'MiniMax 请求超时，请重试。',
        2013: 'MiniMax 参数有误，请检查音频格式（mp3 / m4a / wav）和时长。'
      };
      if (code != null && mm[code]) msg = mm[code];
      else if (status === 401) msg = 'MiniMax API Key 无效，请检查。';
      else if (status === 429) msg = 'MiniMax 请求太频繁，请稍后再试。';
      else if (status >= 500) msg = 'MiniMax 服务暂时不可用，请稍后再试。';
    } else if (provider === 'stepfun') {
      if (status === 401) msg = 'StepFun API Key 无效，请检查。';
      else if (status === 402) msg = 'StepFun 账户余额不足，请充值后再试。';
      else if (status === 429) msg = 'StepFun 请求太频繁或额度受限，请稍后再试。';
      else if (status === 451) msg = 'StepFun 提示内容未通过审核，请调整内容后再试。';
      else if (status === 400) msg = 'StepFun 参数有误：请检查参考音频（5~10 秒、mp3/wav）、模型名和请求内容。';
      else if (status >= 500) msg = 'StepFun 服务暂时不可用，请稍后再试。';
    } else if (provider === 'elevenlabs') {
      if (status === 401 || /invalid api key|xi-api-key/i.test(detail)) msg = 'ElevenLabs API Key 无效，请检查。';
      else if (status === 402 || status === 403) msg = 'ElevenLabs 拒绝访问：声音克隆需要付费套餐（Starter 及以上），也可能是额度已用完。';
      else if (status === 404) msg = 'ElevenLabs 找不到该声音或接口，请确认音色仍然存在。';
      else if (status === 429) msg = 'ElevenLabs 请求太频繁或额度用尽，请稍后再试。';
      else if (status >= 500) msg = 'ElevenLabs 服务暂时不可用，请稍后再试。';
    } else if (provider === 'llm') {
      if (status === 401 || status === 403) msg = '大模型 API Key 无效或无权限，请检查「设置」。';
      else if (status === 402) msg = '大模型账户余额不足，请充值后再试。';
      else if (status === 404) msg = '大模型接口地址或模型名不正确，请检查 Base URL 和模型名称。';
      else if (status === 429) msg = '大模型请求太频繁或额度受限，请稍后再试。';
      else if (status >= 500) msg = '大模型服务暂时不可用，请稍后再试。';
    } else if (provider === 'stt') {
      if (status === 401 || status === 403) msg = '语音识别 API Key 无效或无权限，请检查「设置」。';
      else if (status === 402) msg = '语音识别账户余额不足。';
      else if (status === 404) msg = '语音识别接口地址或模型名不正确。';
      else if (status === 429) msg = '语音识别请求太频繁，请稍后再试。';
      else if (status >= 500) msg = '语音识别服务暂时不可用，请稍后再试。';
    }

    if (!msg) msg = detail || ('请求失败（HTTP ' + (status || '网络错误') + '）');
    else if (detail) msg = msg + '（平台返回：' + truncate(detail, 140) + '）';

    return new VoiceApiError(msg, { status: status, code: code, provider: provider, detail: detail });
  }

  function rawFetch(url, options, provider, timeoutMs) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    if (ctrl) timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 60000);
    var opts = Object.assign({}, options || {});
    var outer = opts.signal, cancelled = false;
    delete opts.signal;
    if (ctrl) {
      opts.signal = ctrl.signal;
      if (outer) {
        if (outer.aborted) { cancelled = true; ctrl.abort(); }
        else outer.addEventListener('abort', function () { cancelled = true; ctrl.abort(); });
      }
    }
    function done() { if (timer) clearTimeout(timer); }
    return fetch(url, opts).then(function (res) {
      // 读完响应体才算结束，超时同样覆盖“只回了响应头就卡住”的情况
      return res.arrayBuffer().then(function (buf) {
        done();
        var empty = res.status === 204 || res.status === 205 || res.status === 304;
        return new Response(empty ? null : buf, { status: res.status, statusText: res.statusText, headers: res.headers });
      });
    }).catch(function (err) {
      done();
      if (cancelled) { var c = new VoiceApiError('已取消', { provider: provider }); c.cancelled = true; throw c; }
      if (err && err.name === 'AbortError') {
        throw new VoiceApiError('请求超时：服务器太久没有响应，请检查网络后重试。', { provider: provider, detail: err.message });
      }
      var host = '服务地址';
      try { host = new URL(url).host; } catch (e) {}
      throw new VoiceApiError(
        '网络请求失败：无法连接 ' + host + '。请检查网络、接口地址是否正确，以及该服务是否允许浏览器跨域（CORS）。',
        { provider: provider, detail: err && err.message }
      );
    });
  }

  function normalizeBase(u) {
    return String(u || '').trim().replace(/\/+$/, '');
  }

  function normalizeChatUrl(baseUrl) {
    var b = normalizeBase(baseUrl);
    if (!b) throw new VoiceApiError('未填写大模型接口地址（Base URL）。', { provider: 'llm' });
    if (/\/chat\/completions$/i.test(b)) return b;
    return b + '/chat/completions';
  }

  function audioBlob(buf, res) {
    var ct = '';
    try { ct = (res && res.headers && res.headers.get('content-type')) || ''; } catch (e) {}
    ct = String(ct).split(';')[0].trim();
    if (!/^audio\//i.test(ct)) ct = 'audio/mpeg';
    return new Blob([buf], { type: ct });
  }

  function hexToBytes(hex) {
    var clean = String(hex || '').replace(/[^0-9a-fA-F]/g, '');
    if (clean.length % 2 !== 0) throw new Error('无效的十六进制音频数据');
    var out = new Uint8Array(clean.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
    return out;
  }

  /* ---------------- 硅基流动 ---------------- */

  function siliconflowClone(args) {
    var apiKey = String(args.apiKey || '').trim();
    var text = String(args.text || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写硅基流动 API Key，请先到「设置」填写。', { provider: 'siliconflow' }));
    if (!text) return Promise.reject(new VoiceApiError('请先填写录音里说的文字（或点击“自动识别”）。', { provider: 'siliconflow' }));
    var fd = new FormData();
    fd.append('file', args.audioBlob, 'sample.wav');
    fd.append('model', MODELS.siliconflow);
    fd.append('customName', 'vm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    fd.append('text', text);
    return rawFetch(endpoints.siliconflow + '/uploads/audio/voice', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey },
      body: fd
    }, 'siliconflow', 120000).then(function (res) {
      return res.text().then(function (raw) {
        var data = parseJsonSafe(raw);
        if (!res.ok) throw makeError('siliconflow', res.status, data, raw);
        if (!data || !data.uri) throw new VoiceApiError('硅基流动没有返回音色 ID，请重试。', { provider: 'siliconflow', detail: truncate(raw) });
        return { voice: data.uri };
      });
    });
  }

  function siliconflowTts(args) {
    var apiKey = String(args.apiKey || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写硅基流动 API Key，请先到「设置」填写。', { provider: 'siliconflow' }));
    if (!args.voice) return Promise.reject(new VoiceApiError('缺少音色 ID。', { provider: 'siliconflow' }));
    var payload = {
      model: MODELS.siliconflow,
      input: String(args.text || ''),
      voice: args.voice,
      response_format: 'mp3',
      speed: clamp(args.speed, 0.25, 4)
    };
    return rawFetch(endpoints.siliconflow + '/audio/speech', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, 'siliconflow', 90000).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (raw) {
          throw makeError('siliconflow', res.status, parseJsonSafe(raw), raw);
        });
      }
      return res.arrayBuffer().then(function (buf) {
        if (!buf || !buf.byteLength) throw new VoiceApiError('硅基流动返回了空音频，请重试。', { provider: 'siliconflow' });
        return audioBlob(buf, res);
      });
    });
  }

  /* ---------------- MiniMax ---------------- */

  function minimaxClone(args) {
    var apiKey = String(args.apiKey || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写 MiniMax API Key，请先到「设置」填写。', { provider: 'minimax' }));
    var fd = new FormData();
    fd.append('purpose', 'voice_clone');
    fd.append('file', args.audioBlob, 'sample.wav');

    return rawFetch(endpoints.minimax + '/files/upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey },
      body: fd
    }, 'minimax', 120000).then(function (upRes) {
      return upRes.text().then(function (upRaw) {
        var up = parseJsonSafe(upRaw);
        if (!upRes.ok) throw makeError('minimax', upRes.status, up, upRaw);
        if (up && up.base_resp && up.base_resp.status_code !== 0) throw makeError('minimax', upRes.status, up, upRaw);
        // file_id 是 int64，可能超出 JS 安全整数范围，必须从原始文本里精确取出
        var m = /"file_id"\s*:\s*"?(\d+)"?/.exec(upRaw);
        var fileId = m ? m[1] : (up && up.file && up.file.file_id != null ? String(up.file.file_id) : '');
        if (!fileId) throw new VoiceApiError('MiniMax 上传成功但没有返回 file_id。', { provider: 'minimax', detail: truncate(upRaw) });

        var voiceId = 'vm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        if (!/^[A-Za-z][A-Za-z0-9_-]{7,255}$/.test(voiceId) || /[-_]$/.test(voiceId)) {
          voiceId = 'vm' + Date.now() + Math.floor(Math.random() * 1e6);
        }
        var body = '{"file_id":' + fileId + ',"voice_id":' + JSON.stringify(voiceId) + '}';
        return rawFetch(endpoints.minimax + '/voice_clone', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
          body: body
        }, 'minimax', 120000).then(function (clRes) {
          return clRes.text().then(function (clRaw) {
            var cl = parseJsonSafe(clRaw);
            if (!clRes.ok) throw makeError('minimax', clRes.status, cl, clRaw);
            if (!cl || !cl.base_resp || cl.base_resp.status_code !== 0) throw makeError('minimax', clRes.status, cl, clRaw);
            return { voice: voiceId };
          });
        });
      });
    });
  }

  function minimaxTts(args) {
    var apiKey = String(args.apiKey || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写 MiniMax API Key，请先到「设置」填写。', { provider: 'minimax' }));
    if (!args.voice) return Promise.reject(new VoiceApiError('缺少音色 ID。', { provider: 'minimax' }));
    var payload = {
      model: args.model || MODELS.minimax,
      text: String(args.text || ''),
      stream: false,
      voice_setting: {
        voice_id: args.voice,
        speed: clamp(args.speed, 0.5, 2),
        vol: 1,
        pitch: 0
      },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: 'mp3',
        channel: 1
      },
      output_format: 'hex'
    };
    return rawFetch(endpoints.minimax + '/t2a_v2', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, 'minimax', 90000).then(function (res) {
      return res.text().then(function (raw) {
        var data = parseJsonSafe(raw);
        if (!res.ok) throw makeError('minimax', res.status, data, raw);
        if (!data || !data.base_resp || data.base_resp.status_code !== 0) throw makeError('minimax', res.status, data, raw);
        var hex = data.data && data.data.audio;
        if (!hex) throw new VoiceApiError('MiniMax 没有返回音频数据。', { provider: 'minimax', detail: truncate(raw) });
        var bytes;
        try { bytes = hexToBytes(hex); } catch (e) {
          throw new VoiceApiError('MiniMax 返回的音频数据无法解析。', { provider: 'minimax', detail: e.message });
        }
        if (!bytes.length) throw new VoiceApiError('MiniMax 返回了空音频。', { provider: 'minimax' });
        return new Blob([bytes], { type: 'audio/mpeg' });
      });
    });
  }

  /* ---------------- StepFun ---------------- */

  function stepfunClone(args) {
    var apiKey = String(args.apiKey || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写 StepFun API Key，请先到「设置」填写。', { provider: 'stepfun' }));
    var fd = new FormData();
    fd.append('purpose', 'storage');
    fd.append('file', args.audioBlob, 'sample.wav');
    return rawFetch(endpoints.stepfun + '/files', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey },
      body: fd
    }, 'stepfun', 120000).then(function (res) {
      return res.text().then(function (raw) {
        var data = parseJsonSafe(raw);
        if (!res.ok) throw makeError('stepfun', res.status, data, raw);
        var fileId = data && data.id;
        if (!fileId) throw new VoiceApiError('StepFun 上传成功但没有返回文件 ID。', { provider: 'stepfun', detail: truncate(raw) });
        var body = JSON.stringify({ model: MODELS.stepfun, file_id: fileId });
        return rawFetch(endpoints.stepfun + '/audio/voices', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
          body: body
        }, 'stepfun', 120000).then(function (res2) {
          return res2.text().then(function (raw2) {
            var data2 = parseJsonSafe(raw2);
            if (!res2.ok) throw makeError('stepfun', res2.status, data2, raw2);
            if (!data2 || !data2.id) throw new VoiceApiError('StepFun 没有返回音色 ID。', { provider: 'stepfun', detail: truncate(raw2) });
            return { voice: data2.id };
          });
        });
      });
    });
  }

  function stepfunTts(args) {
    var apiKey = String(args.apiKey || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写 StepFun API Key，请先到「设置」填写。', { provider: 'stepfun' }));
    if (!args.voice) return Promise.reject(new VoiceApiError('缺少音色 ID。', { provider: 'stepfun' }));
    var payload = {
      model: args.model || MODELS.stepfun,
      input: String(args.text || ''),
      voice: args.voice,
      response_format: 'mp3',
      speed: clamp(args.speed, 0.5, 2)
    };
    return rawFetch(endpoints.stepfun + '/audio/speech', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, 'stepfun', 90000).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (raw) {
          throw makeError('stepfun', res.status, parseJsonSafe(raw), raw);
        });
      }
      return res.arrayBuffer().then(function (buf) {
        if (!buf || !buf.byteLength) throw new VoiceApiError('StepFun 返回了空音频，请重试。', { provider: 'stepfun' });
        return audioBlob(buf, res);
      });
    });
  }

  /* ---------------- ElevenLabs ---------------- */

  function elevenClone(args) {
    var apiKey = String(args.apiKey || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写 ElevenLabs API Key，请先到「设置」填写。', { provider: 'elevenlabs' }));
    var fd = new FormData();
    fd.append('name', String(args.name || 'VoiceMate Voice').slice(0, 60));
    fd.append('files', args.audioBlob, 'sample.wav');
    return rawFetch(endpoints.elevenlabs + '/voices/add', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: fd
    }, 'elevenlabs', 120000).then(function (res) {
      return res.text().then(function (raw) {
        var data = parseJsonSafe(raw);
        if (!res.ok) throw makeError('elevenlabs', res.status, data, raw);
        if (!data || !data.voice_id) throw new VoiceApiError('ElevenLabs 没有返回 voice_id。', { provider: 'elevenlabs', detail: truncate(raw) });
        return { voice: data.voice_id, requiresVerification: !!data.requires_verification };
      });
    });
  }

  function elevenTts(args) {
    var apiKey = String(args.apiKey || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写 ElevenLabs API Key，请先到「设置」填写。', { provider: 'elevenlabs' }));
    if (!args.voice) return Promise.reject(new VoiceApiError('缺少音色 ID。', { provider: 'elevenlabs' }));
    var payload = {
      text: String(args.text || ''),
      model_id: args.model || MODELS.elevenlabs
    };
    if (args.speed != null && Math.abs(Number(args.speed) - 1) > 0.01) {
      payload.voice_settings = { speed: clamp(args.speed, 0.7, 1.2) };
    }
    var url = endpoints.elevenlabs + '/text-to-speech/' + encodeURIComponent(args.voice) + '?output_format=mp3_44100_128';
    return rawFetch(url, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, 'elevenlabs', 90000).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (raw) {
          throw makeError('elevenlabs', res.status, parseJsonSafe(raw), raw);
        });
      }
      return res.arrayBuffer().then(function (buf) {
        if (!buf || !buf.byteLength) throw new VoiceApiError('ElevenLabs 返回了空音频，请重试。', { provider: 'elevenlabs' });
        return audioBlob(buf, res);
      });
    });
  }

  /* ---------------- 统一入口 ---------------- */

  function cloneVoice(provider, args) {
    return Promise.resolve().then(function () {
      if (provider === 'stepfun') return stepfunClone(args || {});
      if (provider === 'minimax') return minimaxClone(args || {});
      if (provider === 'elevenlabs') return elevenClone(args || {});
      if (provider === 'siliconflow') return siliconflowClone(args || {});
      throw new VoiceApiError('不支持的声音服务商：' + provider, { provider: provider });
    });
  }

  function tts(provider, args) {
    return Promise.resolve().then(function () {
      if (provider === 'stepfun') return stepfunTts(args || {});
      if (provider === 'minimax') return minimaxTts(args || {});
      if (provider === 'elevenlabs') return elevenTts(args || {});
      if (provider === 'siliconflow') return siliconflowTts(args || {});
      throw new VoiceApiError('不支持的声音服务商：' + provider, { provider: provider });
    });
  }

  /* ---------------- 语音识别（OpenAI 兼容） ---------------- */

  function transcribe(args) {
    args = args || {};
    var baseUrl = normalizeBase(args.baseUrl);
    var apiKey = String(args.apiKey || '').trim();
    var model = String(args.model || '').trim();
    if (!baseUrl) return Promise.reject(new VoiceApiError('未配置语音识别服务地址（Base URL）。', { provider: 'stt' }));
    if (!apiKey) return Promise.reject(new VoiceApiError('未配置语音识别 API Key。', { provider: 'stt' }));
    if (!model) return Promise.reject(new VoiceApiError('未配置语音识别模型名称。', { provider: 'stt' }));
    var isMinimax = /minimax/i.test(baseUrl);
    var isStepfun = /stepfun/i.test(baseUrl);
    var url = baseUrl + (isMinimax ? '/speech_to_text' : '/audio/transcriptions');
    var fd = new FormData();
    fd.append('file', args.audioBlob, 'speech.wav');
    fd.append('model', model);
    if (isStepfun && /asr/i.test(model)) fd.append('response_format', 'json');
    var headers = { Authorization: 'Bearer ' + apiKey };
    if (isMinimax) { if (args.language) headers.language = args.language; }
    else if (args.language) fd.append('language', args.language);
    return rawFetch(url, {
      method: 'POST',
      headers: headers,
      body: fd
    }, 'stt', 90000).then(function (res) {
      return res.text().then(function (raw) {
        var data = parseJsonSafe(raw);
        if (!res.ok) throw makeError('stt', res.status, data, raw);
        var text = typeof data === 'string' ? data : ((data && (data.text != null ? data.text : data.result)) || '');
        return String(text).replace(/<\|[^|]*\|>/g, '').replace(/\s+/g, ' ').trim();
      });
    });
  }

  /* ---------------- 对话（OpenAI 兼容） ---------------- */

  function chat(args) {
    args = args || {};
    var apiKey = String(args.apiKey || '').trim();
    var model = String(args.model || '').trim();
    if (!apiKey) return Promise.reject(new VoiceApiError('未填写大模型 API Key。', { provider: 'llm' }));
    if (!model) return Promise.reject(new VoiceApiError('未填写大模型名称。', { provider: 'llm' }));
    var url;
    try { url = normalizeChatUrl(args.baseUrl); } catch (e) { return Promise.reject(e); }
    var body = {
      model: model,
      messages: Array.isArray(args.messages) ? args.messages : [],
      stream: false
    };
    if (args.temperature != null) body.temperature = args.temperature;
    if (args.maxTokens) body.max_tokens = args.maxTokens;
    return rawFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify(body),
      signal: args.signal
    }, 'llm', 90000).then(function (res) {
      return res.text().then(function (raw) {
        var data = parseJsonSafe(raw);
        if (!res.ok) throw makeError('llm', res.status, data, raw);
        var message = data && data.choices && data.choices[0] && data.choices[0].message;
        var content = message ? message.content : '';
        if (Array.isArray(content)) {
          content = content.map(function (p) { return typeof p === 'string' ? p : ((p && p.text) || ''); }).join('');
        }
        if (typeof content !== 'string' || !content.trim()) {
          var reason = data && data.choices && data.choices[0] && data.choices[0].finish_reason;
          throw new VoiceApiError('大模型没有返回有效内容' + (reason ? '（finish_reason=' + reason + '）' : '') + '。请检查模型名是否支持对话接口。', { provider: 'llm', detail: truncate(raw) });
        }
        return content.trim();
      });
    });
  }

  /* ---------------- 工具函数 ---------------- */

  /**
   * 把长文本切成适合 TTS 的小段（按句号等标点优先，过长再按逗号/空格切）。
   */
  function splitForTts(text, maxLen) {
    maxLen = maxLen || 260;
    var clean = String(text == null ? '' : text).replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
    if (!clean) return [];
    var sentences = clean.match(/[^。！？!?；;…\n]+[。！？!?；;…\n]*/g) || [clean];
    var parts = [];
    var cur = '';
    function push() {
      var t = cur.trim();
      if (t) parts.push(t);
      cur = '';
    }
    for (var i = 0; i < sentences.length; i++) {
      var s = sentences[i].trim();
      if (!s) continue;
      if ((cur + s).length > maxLen) {
        push();
        var rest = s;
        while (rest.length > maxLen) {
          var cut = Math.max(rest.lastIndexOf('，', maxLen), rest.lastIndexOf(',', maxLen), rest.lastIndexOf('、', maxLen), rest.lastIndexOf(' ', maxLen));
          if (cut < Math.floor(maxLen * 0.5)) cut = maxLen - 1;
          parts.push(rest.slice(0, cut + 1).trim());
          rest = rest.slice(cut + 1).trim();
        }
        cur = rest;
      } else {
        cur += s;
      }
    }
    push();
    return parts.filter(function (p) { return p.length > 0; });
  }

  var API = {
    DEFAULT_ENDPOINTS: DEFAULT_ENDPOINTS,
    MODELS: MODELS,
    PRESETS: PRESETS,
    VoiceApiError: VoiceApiError,
    setEndpoints: setEndpoints,
    resetEndpoints: resetEndpoints,
    cloneVoice: cloneVoice,
    tts: tts,
    transcribe: transcribe,
    chat: chat,
    normalizeBase: normalizeBase,
    normalizeChatUrl: normalizeChatUrl,
    hexToBytes: hexToBytes,
    splitForTts: splitForTts,
    parseJsonSafe: parseJsonSafe,
    extractErr: extractErr
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.VoiceAPI = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
