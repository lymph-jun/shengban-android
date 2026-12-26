/* 「别人」人物头像：选择 → 圆形裁剪 → 保存到 persona.avatar_url（本机 IndexedDB） */
(function () {
  'use strict';
  var STAGE = 280, OUT = 256, MIN_CROP = 100;
  function valid(u) { return typeof u === 'string' && /^data:image\//.test(u); }
  /* 在头像节点里显示图片或首字 */
  function fill(el, url, text) {
    if (!el) return;
    if (valid(url)) {
      el.textContent = '';
      var img = document.createElement('img'); img.className = 'vm-avatar-img'; img.alt = ''; img.src = url;
      el.appendChild(img);
    } else el.textContent = text;
  }
  function node(html) { var d = document.createElement('div'); d.innerHTML = html; return d.firstChild; }
  function close() { var o = document.getElementById('avatarOverlay'); if (o) o.remove(); }
  function overlay(inner) {
    close();
    var o = node('<div class="mm-overlay av-overlay" id="avatarOverlay"><div class="mm-sheet" role="dialog" aria-modal="true">' + inner + '</div></div>');
    document.body.appendChild(o); return o;
  }
  function open(persona, done) {
    var has = valid(persona.avatar_url);
    var o = overlay('<h3>头像</h3><button type="button" class="mm-btn primary" data-av="pick">从相册选择</button>' +
      (has ? '<button type="button" class="mm-btn danger" data-av="remove">删除头像</button>' : '') +
      '<button type="button" class="mm-btn ghost" data-av="cancel">取消</button><input type="file" accept="image/*" hidden>');
    var input = o.querySelector('input');
    input.addEventListener('change', function () {
      var file = input.files && input.files[0]; if (!file) return;
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); crop(persona, img, done); };
      img.onerror = function () { URL.revokeObjectURL(url); done(new Error('无法读取这张图片')); close(); };
      img.src = url;
    });
    o.addEventListener('click', function (e) {
      if (e.target === o) return close();
      var a = e.target.getAttribute && e.target.getAttribute('data-av');
      if (a === 'pick') input.click();
      if (a === 'cancel') close();
      if (a === 'remove') save(persona.id, '', done);
    });
  }
  function save(id, url, done) {
    VoiceDB.setPersonaAvatar(id, url).then(function () { close(); done(null); }, function (err) { done(err); });
  }
  function crop(persona, img, done) {
    var o = overlay('<h3>裁剪头像</h3><p class="mm-sheet-sub">拖动图片或圆框，双指缩放图片；拖右下角圆点调整圆框。</p>' +
      '<canvas class="av-canvas" width="' + STAGE * 2 + '" height="' + STAGE * 2 + '"></canvas>' +
      '<label class="av-zoom">缩放<input type="range" min="1" max="6" step="0.01" value="1"></label>' +
      '<div class="mm-sheet-actions"><button type="button" class="mm-btn ghost" data-av="cancel">取消</button><span class="av-spacer"></span><button type="button" class="mm-btn primary" data-av="ok">保存头像</button></div>');
    var cv = o.querySelector('canvas'), g = cv.getContext('2d'), range = o.querySelector('input');
    var iw = img.naturalWidth, ih = img.naturalHeight, base = Math.min(STAGE / iw, STAGE / ih);
    /* 图片以中心点 ix,iy 放置；圆框 cx,cy,d */
    var zoom = 1, ix = STAGE / 2, iy = STAGE / 2, d = Math.max(MIN_CROP, Math.min(iw * base, ih * base, 240)), cx = STAGE / 2, cy = STAGE / 2;
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function fix() {
      var w = iw * base * zoom, h = ih * base * zoom, short = Math.min(w, h);
      if (short < d) { zoom *= d / short; w = iw * base * zoom; h = ih * base * zoom; }
      cx = clamp(cx, d / 2, STAGE - d / 2); cy = clamp(cy, d / 2, STAGE - d / 2);
      /* 圆框内始终有图 */
      ix = clamp(ix, cx + d / 2 - w / 2, cx - d / 2 + w / 2);
      iy = clamp(iy, cy + d / 2 - h / 2, cy - d / 2 + h / 2);
      range.value = zoom;
    }
    function drawImage(ctx) { var w = iw * base * zoom, h = ih * base * zoom; ctx.drawImage(img, ix - w / 2, iy - h / 2, w, h); }
    function draw() {
      fix();
      g.setTransform(2, 0, 0, 2, 0, 0);
      g.fillStyle = '#000'; g.fillRect(0, 0, STAGE, STAGE); drawImage(g);
      g.beginPath(); g.rect(0, 0, STAGE, STAGE); g.arc(cx, cy, d / 2, 0, Math.PI * 2, true);
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fill();
      g.beginPath(); g.arc(cx, cy, d / 2, 0, Math.PI * 2); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
      g.beginPath(); g.arc(cx + d * 0.3536, cy + d * 0.3536, 9, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
    }
    function setZoom(z) { z = clamp(z, 1, 6); var k = z / zoom; ix = cx + (ix - cx) * k; iy = cy + (iy - cy) * k; zoom = z; draw(); }
    var pts = {}, mode = '', pinch = 0;
    function pos(e) { var r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * STAGE / r.width, y: (e.clientY - r.top) * STAGE / r.height }; }
    function dist() { var k = Object.keys(pts); return Math.hypot(pts[k[0]].x - pts[k[1]].x, pts[k[0]].y - pts[k[1]].y); }
    cv.addEventListener('pointerdown', function (e) {
      var p = pos(e); pts[e.pointerId] = p;
      try { cv.setPointerCapture(e.pointerId); } catch (x) {}
      if (Object.keys(pts).length === 2) { mode = 'pinch'; pinch = dist(); return; }
      if (Math.hypot(p.x - cx - d * 0.3536, p.y - cy - d * 0.3536) < 24) mode = 'size';
      else if (Math.hypot(p.x - cx, p.y - cy) < d / 2 && d < STAGE * 0.7) mode = 'ring';
      else mode = 'image';
    });
    cv.addEventListener('pointermove', function (e) {
      var prev = pts[e.pointerId]; if (!prev) return;
      var p = pos(e), dx = p.x - prev.x, dy = p.y - prev.y; pts[e.pointerId] = p;
      if (mode === 'pinch' && Object.keys(pts).length === 2) { var n = dist(); if (pinch) setZoom(zoom * n / pinch); pinch = n; return; }
      if (mode === 'size') d = clamp(Math.hypot(p.x - cx, p.y - cy) * 2, MIN_CROP, STAGE);
      else if (mode === 'ring') { cx += dx; cy += dy; }
      else if (mode === 'image') { ix += dx; iy += dy; }
      draw();
    });
    function up(e) { delete pts[e.pointerId]; if (!Object.keys(pts).length) mode = ''; }
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    range.addEventListener('input', function () { setZoom(parseFloat(range.value)); });
    o.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-av');
      if (a === 'cancel') close();
      if (a === 'ok') {
        var out = document.createElement('canvas'); out.width = out.height = OUT;
        var c = out.getContext('2d'), k = OUT / d;
        c.fillStyle = '#fff'; c.fillRect(0, 0, OUT, OUT);
        c.setTransform(k, 0, 0, k, -(cx - d / 2) * k, -(cy - d / 2) * k); drawImage(c);
        save(persona.id, out.toDataURL('image/jpeg', 0.88), done);
      }
    });
    draw();
  }
  window.VoiceAvatar = { open: open, fill: fill, valid: valid, close: close };
})();
