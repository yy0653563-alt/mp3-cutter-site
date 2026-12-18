'use strict';
const http = require('http');
const https = require('https');
const dns = require('dns').promises;
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const MAX_BYTES = 300 * 1024 * 1024;
const MAX_DURATION = 1800;
const ALLOWED_BITRATES = new Set([48, 64, 96, 128]);
let FFMPEG = 'ffmpeg';
try { FFMPEG = require('ffmpeg-static') || 'ffmpeg'; } catch (e) { FFMPEG = 'ffmpeg'; }

const PAGE = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>قصّ MP3</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; background:#0b1220; color:#f3f6fb; }
  .wrap { max-width:640px; margin:0 auto; padding:20px 16px 40px; }
  h1 { font-size:26px; margin:8px 0 4px; }
  p.sub { color:#aebbd2; margin:0 0 18px; font-size:15px; line-height:1.6; }
  label { display:block; font-size:14px; color:#c9d5ea; margin:14px 0 6px; }
  input, select { width:100%; padding:12px; border-radius:10px; border:1px solid #2a3a5c; background:#121d33; color:#fff; font-size:16px; }
  input[dir="ltr"] { text-align:left; }
  .row { display:flex; gap:10px; }
  .row > div { flex:1; }
  button { width:100%; margin-top:18px; padding:14px; border:0; border-radius:12px; background:#2f7cf6; color:#fff; font-size:17px; font-weight:700; cursor:pointer; }
  button:disabled { opacity:.55; }
  button.ghost { background:#1a2947; font-size:14px; padding:10px; margin-top:8px; font-weight:600; }
  .btns { display:flex; gap:8px; }
  .btns button { flex:1; }
  #status { margin-top:14px; font-size:15px; line-height:1.7; color:#cfe0ff; white-space:pre-wrap; }
  #status.err { color:#ffb4b4; }
  audio { width:100%; margin-top:12px; }
  a.dl { display:none; margin-top:14px; text-align:center; padding:14px; border-radius:12px; background:#1f9d63; color:#fff; font-size:17px; font-weight:700; text-decoration:none; }
  .hint { color:#8fa2c4; font-size:13px; line-height:1.7; margin-top:10px; }
  #timeline { display:none; margin-top:16px; }
  .wavewrap { position:relative; height:180px; border-radius:12px; background:#0d1526; overflow:hidden; touch-action:none; }
  canvas#wave { position:absolute; inset:0; width:100%; height:100%; }
  .playhead { position:absolute; top:0; bottom:0; width:2px; background:#fff; }
  .handle { position:absolute; top:0; bottom:0; width:16px; margin-left:-8px; background:#7ef0c9; border-radius:5px; cursor:ew-resize; touch-action:none; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:5px; }
  .handle i { width:4px; height:4px; border-radius:50%; background:#0b3d2a; display:block; }
  .times { position:relative; height:24px; margin-top:6px; font-size:14px; color:#9fb4d8; }
  .times span { position:absolute; transform:translateX(-50%); white-space:nowrap; }
  .seldur { text-align:center; color:#9fb4d8; font-size:15px; margin-top:2px; }
  .controls { display:flex; align-items:center; justify-content:center; gap:34px; margin-top:14px; }
  .controls button { width:auto; margin:0; background:none; font-size:30px; padding:6px 10px; }
  .controls button.main { font-size:44px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>✂️ قصّ MP3</h1>
  <p class="sub">ضع رابط MP3 مباشرًا، حدّد المقطع، وسيصلك مضغوطًا بحجم صغير. بلا مفتاح وبلا تسجيل.</p>

  <label>الخيار الأول: من رابط</label>
  <input id="url" dir="ltr" type="url" inputmode="url" placeholder="https://example.com/song.mp3">
  <button class="ghost" id="previewBtn" type="button">▶️ جلب الأغنية من الرابط</button>
  <label>الخيار الثاني: من ملفات الهاتف (صوت أو فيديو، حتى 250 ميغا)</label>
  <input id="file" type="file" accept="audio/*,video/*,.mp3,.m4a,.ogg,.wav,.mp4,.webm,.mkv">
  <label>الخيار الثالث: من رابط يوتيوب</label>
  <input id="yturl" dir="ltr" type="url" inputmode="url" placeholder="https://www.youtube.com/watch?v=...">
  <button class="ghost" id="ytBtn" type="button">▶️ جلب الأغنية من يوتيوب</button>
  <audio id="player" preload="metadata" style="display:none"></audio>
  <div id="timeline">
    <div class="wavewrap" id="track">
      <canvas id="wave"></canvas>
      <div class="playhead" id="playhead"></div>
      <div class="handle" id="hStart"><i></i><i></i><i></i></div>
      <div class="handle" id="hEnd"><i></i><i></i><i></i></div>
    </div>
    <div class="seldur" id="selDur">00:00.0</div>
    <div class="times"><span id="tStart">00:00.0</span><span id="tEnd">00:00.0</span></div>
    <div class="controls">
      <button id="back10" type="button" title="رجوع 10 ثوانٍ">⏪</button>
      <button id="playSel" class="main" type="button" title="تشغيل">▶️</button>
      <button id="fwd10" type="button" title="تقديم 10 ثوانٍ">⏩</button>
    </div>
    <p class="hint">حرّك الحاجزين على الموجة، واسمع المقطع حتى تعيّنه كما تريد، ثم اضغط احفظ.</p>
  </div>

  <label>حجم الملف</label>
  <select id="bitrate">
    <option value="48">الأصغر 48</option>
    <option value="64" selected>صغير 64</option>
    <option value="96">متوازن 96</option>
    <option value="128">أوضح 128</option>
  </select>

  <button id="cutBtn" type="button">احفظ</button>
  <button class="ghost" id="shrinkBtn" type="button">🗜️ صغّر حجم الملف كله بدون قصّ</button>
  <div id="status"></div>
  <audio id="resultPlayer" controls style="display:none"></audio>
  <a class="dl" id="dl" download="clip.mp3">⬇️ تنزيل المقطع</a>
  <p class="hint">يقبل رابط MP3 مباشرًا أو رابط صفحة أغنية فيها مشغّل، وسيجد الملف الصوتي بنفسه. الموقع يجلب الملف ويقصّه، وأنت تنزّل المقطع فقط.</p>
</div>
<script>
const $ = id => document.getElementById(id);
function fmt(t){ if(!isFinite(t)) return '0:00'; t=Math.max(0,Math.floor(t)); const m=Math.floor(t/60), s=t%60; return m+':'+String(s).padStart(2,'0'); }
let dur = 0, startSec = 0, endSec = 0, playingSel = false, peaks = [];
const player = $('player'), track = $('track'), wave = $('wave');
function fmtT(t){ if(!isFinite(t)) return '00:00.0'; t=Math.max(0,t); const m=Math.floor(t/60), s=t-m*60; return String(m).padStart(2,'0')+':'+s.toFixed(1).padStart(4,'0'); }
function pct(t){ return dur ? (t / dur * 100) : 0; }
let waveDim = null, waveBright = null, waveW = 0, waveH = 0;
function renderWaveBases(){
  const dpr = window.devicePixelRatio || 1;
  const w = track.clientWidth, h = track.clientHeight;
  if (!w || !h) return;
  waveW = w; waveH = h;
  wave.width = w * dpr; wave.height = h * dpr;
  const mk = color => {
    const c = document.createElement('canvas'); c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
    const mid = h / 2; ctx.fillStyle = color;
    if (!peaks.length) {
      for (let x = 0; x < w; x += 3) ctx.fillRect(x, mid - 3, 2, 6);
    } else {
      for (let x = 0; x < w; x++) {
        const idx = Math.min(peaks.length - 1, Math.floor(x / w * peaks.length));
        const amp = Math.max(0.02, peaks[idx]) * (mid - 4);
        ctx.fillRect(x, mid - amp, 1, amp * 2);
      }
    }
    return c;
  };
  waveDim = mk('#14532d'); waveBright = mk('#2ee66b');
}
function drawWave(){
  if (!waveDim || track.clientWidth !== waveW || track.clientHeight !== waveH) renderWaveBases();
  if (!waveDim) return;
  const dpr = window.devicePixelRatio || 1;
  const ctx = wave.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, wave.width, wave.height);
  ctx.drawImage(waveDim, 0, 0);
  const sx = Math.floor(pct(startSec) / 100 * wave.width);
  const ex = Math.ceil(pct(endSec) / 100 * wave.width);
  if (ex > sx) ctx.drawImage(waveBright, sx, 0, ex - sx, wave.height, sx, 0, ex - sx, wave.height);
}
function draw(){
  $('hStart').style.left = pct(startSec) + '%';
  $('hEnd').style.left = pct(endSec) + '%';
  $('tStart').style.left = pct(startSec) + '%';
  $('tEnd').style.left = pct(endSec) + '%';
  $('tStart').textContent = fmtT(startSec);
  $('tEnd').textContent = fmtT(endSec);
  $('selDur').textContent = fmtT(endSec - startSec);
  drawWave();
}
function posToTime(clientX){
  const r = track.getBoundingClientRect();
  const x = Math.min(Math.max(clientX - r.left, 0), r.width);
  return dur * x / r.width;
}
function dragHandle(el, isStart){
  el.addEventListener('pointerdown', e => {
    e.preventDefault(); el.setPointerCapture(e.pointerId);
    let lastSeek = 0;
    const move = ev => {
      const t = posToTime(ev.clientX);
      if (isStart) startSec = Math.min(t, endSec - 0.5); else endSec = Math.max(t, startSec + 0.5);
      startSec = Math.max(0, startSec); endSec = Math.min(dur, endSec);
      draw();
      const now = Date.now();
      if (now - lastSeek > 250) { lastSeek = now; try { player.currentTime = isStart ? startSec : Math.max(startSec, endSec - 3); } catch (x) {} }
    };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
      try { player.currentTime = isStart ? startSec : Math.max(startSec, endSec - 3); } catch (x) {}
      playingSel = true; player.play().catch(()=>{});
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  });
}
dragHandle($('hStart'), true);
dragHandle($('hEnd'), false);
track.addEventListener('pointerdown', e => {
  if (e.target === $('hStart') || e.target === $('hEnd') || e.target.closest('.handle')) return;
  player.currentTime = posToTime(e.clientX);
});
function tickPlayhead(){
  $('playhead').style.left = pct(player.currentTime) + '%';
  if (playingSel && player.currentTime >= endSec) { player.pause(); playingSel = false; $('playSel').textContent = '▶️'; }
  if (!player.paused) requestAnimationFrame(tickPlayhead);
}
player.addEventListener('play', () => { $('playSel').textContent = '⏸️'; requestAnimationFrame(tickPlayhead); });
player.addEventListener('pause', () => { $('playSel').textContent = '▶️'; });
player.addEventListener('seeked', () => { $('playhead').style.left = pct(player.currentTime) + '%'; });
$('playSel').onclick = () => {
  if (!player.paused) { player.pause(); playingSel = false; return; }
  if (player.currentTime < startSec || player.currentTime >= endSec) player.currentTime = startSec;
  playingSel = true;
  player.play().catch(() => { $('status').className='err'; $('status').textContent='تعذّر تشغيل الصوت، انتظر قليلًا ثم اضغط التشغيل مرة أخرى.'; });
};
player.addEventListener('error', () => { $('status').className='err'; $('status').textContent='تعذّر تشغيل الصوت من المصدر.'; });
$('back10').onclick = () => { player.currentTime = Math.max(0, player.currentTime - 10); };
$('fwd10').onclick = () => { player.currentTime = Math.min(dur, player.currentTime + 10); };
window.addEventListener('resize', () => { waveDim = null; drawWave(); });
player.addEventListener('loadedmetadata', () => {
  if (!dur) { dur = player.duration || 0; startSec = 0; endSec = Math.min(30, dur); }
  $('timeline').style.display = 'block';
  draw();
  $('status').textContent = 'حرّك الحاجزين واسمع المقطع، ثم اضغط احفظ.';
});
let uploadId = '';
$('file').onchange = async () => {
  const f = $('file').files[0];
  if (!f) return;
  $('status').className=''; $('status').textContent='جارٍ رفع الملف الكامل…';
  dur = 0; peaks = []; uploadId = '';
  try {
    const j = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload');
      xhr.setRequestHeader('Content-Type', f.type || 'audio/mpeg');
      xhr.upload.onprogress = e => {
        if (e.lengthComputable) {
          const pc = Math.round(e.loaded / e.total * 100);
          $('status').textContent = pc >= 100 ? 'اكتمل الرفع، جارٍ تجهيز الملف…' : 'جارٍ رفع الملف من الهاتف… ' + pc + '%';
        }
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || 'تعذّر رفع الملف.'));
      };
      xhr.onerror = () => reject(new Error('تعذّر رفع الملف، تحقق من الاتصال وجرّب مرة أخرى.'));
      xhr.send(f);
    });
    uploadId = j.id; dur = j.duration || 0; peaks = j.peaks || []; waveDim = null;
    startSec = 0; endSec = Math.min(30, dur);
    player.src = URL.createObjectURL(f);
    $('timeline').style.display = 'block';
    draw();
    $('status').textContent = 'تم رفع الملف الكامل. حرّك الحاجزين واسمع المقطع، ثم اضغط احفظ.';
    if (!peaks.length) {
      fetch('/api/waveform-upload?id=' + encodeURIComponent(uploadId)).then(x => x.json()).then(wj => {
        if (wj && wj.peaks) { peaks = wj.peaks; waveDim = null; if (!dur && wj.duration) { dur = wj.duration; endSec = Math.min(30, dur); } draw(); }
      }).catch(()=>{});
    }
  } catch(e){ $('status').className='err'; $('status').textContent=e.message || 'تعذّر رفع الملف.'; }
};
$('ytBtn').onclick = () => {
  const y = $('yturl').value.trim();
  if(!y){ $('status').textContent='ضع رابط يوتيوب أولًا.'; $('status').className='err'; return; }
  $('url').value = y;
  $('previewBtn').click();
};
$('previewBtn').onclick = async () => {
  uploadId = '';
  const u = $('url').value.trim();
  if(!u){ $('status').textContent='ضع الرابط أولًا.'; $('status').className='err'; return; }
  $('status').className=''; $('status').textContent='جارٍ جلب الأغنية…';
  const fetchT0 = Date.now();
  const fetchTimer = setInterval(() => { $('status').textContent = 'جارٍ جلب الأغنية… ' + Math.round((Date.now() - fetchT0) / 1000) + ' ثانية'; }, 1000);
  dur = 0; peaks = [];
  try {
    const r = await fetch('/api/resolve?url=' + encodeURIComponent(u));
    clearInterval(fetchTimer);
    const j = await r.json();
    if(!r.ok) throw new Error(j.error || 'تعذّر جلب الأغنية.');
    player.src = '/api/audio?url=' + encodeURIComponent(u);
    if (j.duration > 0) {
      dur = j.duration; startSec = 0; endSec = Math.min(30, dur);
      $('timeline').style.display = 'block';
      draw();
      $('status').textContent = 'حرّك الحاجزين واسمع المقطع، ثم اضغط احفظ.';
    }
    player.load();
    fetch('/api/waveform?url=' + encodeURIComponent(u)).then(x => x.json()).then(wj => {
      if (wj && wj.peaks) { peaks = wj.peaks; waveDim = null; if (wj.duration) dur = wj.duration; draw(); }
    }).catch(()=>{});
  } catch(e){ clearInterval(fetchTimer); $('status').className='err'; $('status').textContent=e.message || 'تعذّر جلب الأغنية.'; }
};
$('shrinkBtn').onclick = () => {
  if(!dur){ $('status').className='err'; $('status').textContent = uploadId ? 'الملف عم يتجهّز، انتظر ثواني واضغط الزر مرة ثانية.' : 'ارفع الملف أولًا من «الخيار الثاني».'; return; }
  startSec = 0; endSec = dur; draw();
  $('cutBtn').click();
};
$('cutBtn').onclick = async () => {
  const st=$('status');
  if(!dur){ st.className='err'; st.textContent='اضغط «جلب الأغنية» أولًا وحدّد المقطع بالحاجزين.'; return; }
  st.className=''; st.textContent='جارٍ قصّ المقطع…';
  const cutT0 = Date.now();
  const cutTimer = setInterval(() => { st.textContent = 'جارٍ قصّ المقطع… ' + Math.round((Date.now() - cutT0) / 1000) + ' ثانية'; }, 1000);
  $('cutBtn').disabled=true; $('dl').style.display='none'; $('resultPlayer').style.display='none';
  try {
    const r = await fetch('/api/cut', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ url:$('url').value.trim(), uploadId, start:startSec, end:endSec, bitrate:Number($('bitrate').value) }) });
    if(!r.ok){ let m='فشل القص.'; try{ const j=await r.json(); if(j.error) m=j.error; }catch(e){} throw new Error(m); }
    const total = Number(r.headers.get('content-length')) || 0;
    const reader = r.body.getReader(); const chunks = []; let got = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      st.textContent = 'جارٍ تنزيل المقطع… ' + (got/1024).toFixed(0) + (total ? ' من ' + (total/1024).toFixed(0) : '') + ' كيلوبايت';
    }
    const blob = new Blob(chunks, { type: 'audio/mpeg' });
    const obj = URL.createObjectURL(blob);
    const dl=$('dl'); dl.href=obj; dl.style.display='block';
    const rp=$('resultPlayer'); rp.src=obj; rp.style.display='block';
    st.textContent='تم القص. حجم المقطع: ' + (blob.size/1024).toFixed(0) + ' كيلوبايت. اضغط «تنزيل المقطع».';
  } catch(e){ st.className='err'; st.textContent=e.message || 'حدث خطأ.'; }
  clearInterval(cutTimer);
  $('cutBtn').disabled=false;
};
</script>
</body>
</html>`;

function parseTime(v) {
  if (typeof v === 'number') return v;
  const s = String(v || '').trim();
  if (!s) return NaN;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':').map(x => Number(x));
  if (parts.some(isNaN) || parts.length > 3) return NaN;
  return parts.reduce((acc, x) => acc * 60 + x, 0);
}

function isPrivateIP(ip) {
  if (!ip) return true;
  ip = ip.toLowerCase();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip.includes(':')) {
    return ip === '::1' || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb') || ip.startsWith('fc') || ip.startsWith('fd') || ip === '::';
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(isNaN)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function assertPublicURL(u) {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('الرابط يجب أن يبدأ بـ http أو https.');
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('هذا الرابط غير مسموح.');
  let addrs;
  try { addrs = await dns.lookup(host, { all: true }); } catch (e) { throw new Error('تعذّر الوصول إلى مصدر الرابط.'); }
  if (!addrs.length || addrs.some(a => isPrivateIP(a.address))) throw new Error('هذا الرابط غير مسموح.');
}

function fetchOnce(u, headers) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { headers, timeout: 60000 }, res => resolve(res));
    req.on('timeout', () => req.destroy(new Error('انتهت مهلة جلب الملف.')));
    req.on('error', reject);
  });
}

function extractAudioURL(html, base) {
  const candidates = [];
  const push = v => { if (v) candidates.push(v.replace(/&amp;/g, '&')); };
  let m;
  const og = /<meta[^>]+property=["']og:audio(?::secure_url)?["'][^>]*content=["']([^"']+)["']/i.exec(html) || /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:audio(?::secure_url)?["']/i.exec(html);
  if (og) push(og[1]);
  const tagRe = /<(?:audio|source)[^>]+src=["']([^"']+)["']/gi;
  while ((m = tagRe.exec(html))) push(m[1]);
  const absRe = /https?:\/\/[^\s"'<>\\]+\.(?:mp3|m4a|ogg|wav)(?:\?[^\s"'<>\\]*)?/gi;
  while ((m = absRe.exec(html))) push(m[0]);
  const relRe = /["']([^"']+\.(?:mp3|m4a|ogg|wav)(?:\?[^"']*)?)["']/gi;
  while ((m = relRe.exec(html))) push(m[1]);
  for (const c of candidates) {
    try { return new URL(c, base); } catch (e) {}
  }
  return null;
}

function readText(res, cap) {
  return new Promise((resolve, reject) => {
    let total = 0; const chunks = [];
    res.on('data', c => { total += c.length; if (total > cap) { res.destroy(); resolve(Buffer.concat(chunks).toString('utf8')); } else chunks.push(c); });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
  });
}

async function resolveAudioURL(urlStr) {
  let u = new URL(urlStr);
  for (let hop = 0; hop <= 4; hop++) {
    await assertPublicURL(u);
    const res = await fetchOnce(u, { 'User-Agent': 'Mozilla/5.0', 'Accept': 'audio/*,text/html,*/*;q=0.8' });
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      res.resume();
      u = new URL(res.headers.location, u);
      continue;
    }
    if (res.statusCode !== 200) { res.resume(); throw new Error('تعذّر جلب الملف من الرابط (رمز ' + res.statusCode + ').'); }
    const ct = String(res.headers['content-type'] || '').toLowerCase();
    const looksAudio = ct.startsWith('audio/') || ct.includes('octet-stream') || /\.(mp3|m4a|ogg|wav)($|\?)/i.test(u.pathname + u.search);
    if (looksAudio && !ct.includes('text/html')) { res.resume(); return u; }
    const html = await readText(res, 3 * 1024 * 1024);
    const found = extractAudioURL(html, u);
    if (!found) {
      if (u.hostname.toLowerCase().includes('spotify.com')) throw new Error('سبوتفاي لا يعطي معاينة صوتية لهذه الأغنية، والأغنية الكاملة محمية عنده. ارفع ملف MP3 الكامل من هاتفك في الأسفل ثم قصّه.');
      throw new Error('لم أجد ملفًا صوتيًا في هذه الصفحة. ضع رابط MP3 مباشرًا أو رابط صفحة أغنية فيها مشغّل.');
    }
    u = found;
  }
  throw new Error('الرابط يحوّل كثيرًا ولا يمكن جلبه.');
}

async function downloadAudio(urlStr, dest) {
  const u = await resolveAudioURL(urlStr);
  await assertPublicURL(u);
  const res = await fetchOnce(u, { 'User-Agent': 'Mozilla/5.0', 'Accept': 'audio/*,*/*;q=0.8' });
  if (res.statusCode !== 200) { res.resume(); throw new Error('تعذّر جلب الملف الصوتي (رمز ' + res.statusCode + ').'); }
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    let total = 0;
    res.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_BYTES) { res.destroy(new Error('الملف كبير جدًا.')); out.destroy(); }
    });
    res.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    res.on('error', reject);
  });
}

function isYouTube(urlStr) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === 'youtu.be' || h.endsWith('youtube.com') || h.endsWith('youtube-nocookie.com');
  } catch (e) { return false; }
}

async function ensureYtDlp() {
  let bin = '';
  try { bin = require('youtube-dl-exec').constants.YOUTUBE_DL_PATH; } catch (e) {}
  if (bin && fs.existsSync(bin)) return bin;
  const local = path.join(os.tmpdir(), 'yt-dlp-bin');
  if (fs.existsSync(local) && fs.statSync(local).size > 1000000) return local;
  const res = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux');
  if (!res.ok) throw new Error('أداة يوتيوب غير متاحة حاليًا.');
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(local, buf);
  fs.chmodSync(local, 0o755);
  return local;
}

async function downloadYouTube(urlStr, dest) {
  const bin = await ensureYtDlp();
  return new Promise((resolve, reject) => {
    const args = ['--no-playlist', '--no-warnings', '--extractor-args', 'youtube:player_client=android,ios,tv,web', '-f', 'bestaudio[ext=m4a]/bestaudio/best', '--max-filesize', '80M', '-o', dest, urlStr];
    if (process.env.YOUTUBE_COOKIES) {
      const cookieFile = path.join(os.tmpdir(), 'yt-cookies.txt');
      fs.writeFileSync(cookieFile, process.env.YOUTUBE_COOKIES, { mode: 0o600 });
      args.unshift('--cookies', cookieFile);
    }
    const p = spawn(bin, args);
    let err = '';
    const timer = setTimeout(() => { try { p.kill(); } catch (e) {} reject(new Error('انتهت مهلة جلب أغنية يوتيوب. جرّب مرة أخرى.')); }, 240000);
    p.stderr.on('data', d => { err += d.toString(); });
    p.on('error', () => { clearTimeout(timer); reject(new Error('أداة يوتيوب غير متاحة حاليًا.')); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(dest) && fs.statSync(dest).size > 0) resolve();
      else { console.error('yt-dlp failed:', err.slice(-500)); reject(new Error('يوتيوب يحظر خادم الموقع ويطلب تأكيدًا أنه ليس روبوتًا، فتعذّر جلب الأغنية منه. نزّل الأغنية على هاتفك وارفعها من «الخيار الثاني»، أو ضع رابط MP3 مباشرًا.')); }
    });
  });
}

const resolvedCache = new Map();
async function resolveCached(urlStr) {
  if (isYouTube(urlStr)) return new URL(urlStr);
  const hit = resolvedCache.get(urlStr);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.audio;
  const audio = await resolveAudioURL(urlStr);
  resolvedCache.set(urlStr, { audio, at: Date.now() });
  return audio;
}

const cacheInFlight = new Map();
async function getCachedAudio(urlStr) {
  const audioUrl = await resolveCached(urlStr);
  const key = crypto.createHash('sha1').update(audioUrl.href).digest('hex');
  const file = path.join(os.tmpdir(), 'mp3cache-' + key + '.bin');
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < 30 * 60 * 1000 && st.size > 0) return file;
  } catch (e) {}
  if (cacheInFlight.has(key)) return cacheInFlight.get(key);
  const job = (async () => {
    const tmp = file + '.part';
    if (isYouTube(urlStr)) await downloadYouTube(urlStr, tmp);
    else await downloadAudio(audioUrl, tmp);
    fs.renameSync(tmp, file);
    return file;
  })();
  cacheInFlight.set(key, job);
  try { return await job; } finally { cacheInFlight.delete(key); }
}

function runFfmpeg(input, output, start, duration, bitrate) {
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-ss', String(start), '-t', String(duration), '-i', input, '-vn', '-codec:a', 'libmp3lame', '-b:a', bitrate + 'k', '-ar', '44100', '-f', 'mp3', '-y', output];
    const p = spawn(FFMPEG, args);
    let err = '';
    p.stderr.on('data', d => { err += d.toString(); });
    p.on('error', () => reject(new Error('أداة القص غير متاحة حاليًا.')));
    p.on('close', code => {
      if (code === 0 && fs.existsSync(output) && fs.statSync(output).size > 0) resolve();
      else reject(new Error('تعذّر قصّ هذا الملف. تأكد من الرابط والوقتين.'));
    });
  });
}

function parseMp3Duration(buf, totalSize) {
  let off = 0;
  if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3') {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    off = 10 + size;
  }
  const bitratesV1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0];
  const bitratesV2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160,0];
  const rates = { 3: [44100,48000,32000], 2: [22050,24000,16000], 0: [11025,12000,8000] };
  for (let i = off; i + 4 < buf.length; i++) {
    if (buf[i] !== 0xff || (buf[i+1] & 0xe0) !== 0xe0) continue;
    const ver = (buf[i+1] >> 3) & 3, layer = (buf[i+1] >> 1) & 3;
    if (ver === 1 || layer !== 1) continue;
    const brIdx = (buf[i+2] >> 4) & 15, srIdx = (buf[i+2] >> 2) & 3;
    if (brIdx === 0 || brIdx === 15 || srIdx === 3) continue;
    const sampleRate = rates[ver][srIdx];
    const bitrate = (ver === 3 ? bitratesV1[brIdx] : bitratesV2[brIdx]) * 1000;
    const mono = ((buf[i+3] >> 6) & 3) === 3;
    const xingOff = i + 4 + (ver === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17));
    const tag = buf.toString('latin1', xingOff, xingOff + 4);
    if ((tag === 'Xing' || tag === 'Info') && xingOff + 16 <= buf.length) {
      const flags = buf.readUInt32BE(xingOff + 4);
      if (flags & 1) {
        const frames = buf.readUInt32BE(xingOff + 8);
        const spf = ver === 3 ? 1152 : 576;
        if (frames > 0) return frames * spf / sampleRate;
      }
    }
    if (totalSize > 0 && bitrate > 0) return totalSize * 8 / bitrate;
    return 0;
  }
  return 0;
}

async function probeDurationFast(audioUrl) {
  try {
    const res = await fetchOnce(audioUrl, { 'User-Agent': 'Mozilla/5.0', 'Range': 'bytes=0-262143', 'Accept': 'audio/*,*/*;q=0.8' });
    if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); return 0; }
    let total = 0;
    const cr = res.headers['content-range'];
    if (cr) { const m = /\/(\d+)$/.exec(cr); if (m) total = Number(m[1]); }
    if (!total && res.headers['content-length']) total = Number(res.headers['content-length']);
    const chunks = []; let got = 0;
    await new Promise(resolve => {
      res.on('data', c => { chunks.push(c); got += c.length; if (got >= 262144) { res.destroy(); resolve(); } });
      res.on('end', resolve); res.on('error', resolve); res.on('close', resolve);
    });
    return parseMp3Duration(Buffer.concat(chunks), total);
  } catch (e) { return 0; }
}

function probeDuration(audioUrl) {
  return new Promise(resolve => {
    const p = spawn(FFMPEG, ['-hide_banner', '-i', audioUrl.href || audioUrl]);
    let err = '';
    const timer = setTimeout(() => { try { p.kill(); } catch (e) {} resolve(0); }, 25000);
    p.stderr.on('data', d => { err += d.toString(); });
    p.on('error', () => { clearTimeout(timer); resolve(0); });
    p.on('close', () => {
      clearTimeout(timer);
      const m = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
      resolve(m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) : 0);
    });
  });
}

function computeWaveform(input) {
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-i', input, '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'];
    const p = spawn(FFMPEG, args);
    const peaks = [];
    let cur = 0, count = 0, total = 0, carry = Buffer.alloc(0);
    const per = 400;
    p.stdout.on('data', chunk => {
      const buf = Buffer.concat([carry, chunk]);
      const usable = buf.length - (buf.length % 4);
      carry = buf.slice(usable);
      for (let i = 0; i < usable; i += 4) {
        const v = Math.abs(buf.readFloatLE(i));
        if (v > cur) cur = v;
        count++; total++;
        if (count >= per) { peaks.push(Math.round(Math.min(1, cur) * 1000) / 1000); cur = 0; count = 0; }
      }
      if (total > 8000 * 1800) { p.kill(); reject(new Error('الأغنية طويلة جدًا.')); }
    });
    p.on('error', () => reject(new Error('أداة الموجة غير متاحة حاليًا.')));
    p.on('close', code => {
      if (count > 0) peaks.push(Math.round(Math.min(1, cur) * 1000) / 1000);
      if (code === 0 && peaks.length) resolve({ peaks, duration: total / 8000 });
      else reject(new Error('تعذّر قراءة هذا الملف الصوتي.'));
    });
  });
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const uploads = new Map();

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && u.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(PAGE);
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/health') { sendJSON(res, 200, { ok: true }); return; }
    if (req.method === 'GET' && u.pathname === '/api/resolve') {
      const target = u.searchParams.get('url') || '';
      if (!target) { sendJSON(res, 400, { error: 'ضع الرابط أولًا.' }); return; }
      try {
        if (isYouTube(target.trim())) {
          const file = await getCachedAudio(target.trim());
          const duration = await probeDuration(file);
          sendJSON(res, 200, { audioUrl: target.trim(), duration });
          return;
        }
        const audio = await resolveCached(target.trim());
        await assertPublicURL(audio);
        getCachedAudio(target.trim()).catch(() => {});
        let duration = await probeDurationFast(audio);
        if (!duration) duration = await probeDuration(audio);
        sendJSON(res, 200, { audioUrl: audio.href, duration });
      } catch (e) { sendJSON(res, 400, { error: e.message || 'تعذّر قراءة الرابط.' }); }
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/audio') {
      const target = u.searchParams.get('url') || '';
      if (!target) { sendJSON(res, 400, { error: 'ضع الرابط أولًا.' }); return; }
      try {
        const audio = await resolveCached(target.trim());
        await assertPublicURL(audio);
        if (isYouTube(target.trim())) await getCachedAudio(target.trim());
        const key = crypto.createHash('sha1').update(audio.href).digest('hex');
        const cachedFile = path.join(os.tmpdir(), 'mp3cache-' + key + '.bin');
        let stat = null;
        try { stat = fs.statSync(cachedFile); } catch (e) {}
        if (stat && stat.size > 0 && Date.now() - stat.mtimeMs < 30 * 60 * 1000) {
          const range = req.headers.range;
          if (range) {
            const m = /bytes=(\d*)-(\d*)/.exec(range);
            let start = m && m[1] ? Number(m[1]) : 0;
            let end = m && m[2] ? Number(m[2]) : stat.size - 1;
            end = Math.min(end, stat.size - 1);
            res.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + start + '-' + end + '/' + stat.size, 'Content-Length': end - start + 1 });
            fs.createReadStream(cachedFile, { start, end }).pipe(res);
          } else {
            res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': stat.size });
            fs.createReadStream(cachedFile).pipe(res);
          }
          return;
        }
        getCachedAudio(target.trim()).catch(() => {});
        const headers = { 'User-Agent': 'Mozilla/5.0', 'Accept': 'audio/*,*/*;q=0.8' };
        if (req.headers.range) headers.Range = req.headers.range;
        const up = await fetchOnce(audio, headers);
        if (up.statusCode !== 200 && up.statusCode !== 206) { up.resume(); sendJSON(res, 400, { error: 'تعذّر تشغيل الصوت من المصدر.' }); return; }
        const out = { 'Content-Type': up.headers['content-type'] || 'audio/mpeg', 'Accept-Ranges': 'bytes' };
        if (up.headers['content-length']) out['Content-Length'] = up.headers['content-length'];
        if (up.headers['content-range']) out['Content-Range'] = up.headers['content-range'];
        res.writeHead(up.statusCode, out);
        up.pipe(res);
        req.on('close', () => { try { up.destroy(); } catch (e) {} });
      } catch (e) { if (!res.headersSent) sendJSON(res, 400, { error: e.message || 'تعذّر تشغيل الصوت.' }); }
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/waveform') {
      const target = u.searchParams.get('url') || '';
      if (!target) { sendJSON(res, 400, { error: 'ضع الرابط أولًا.' }); return; }
      try {
        const input = await getCachedAudio(target.trim());
        const wave = await computeWaveform(input);
        sendJSON(res, 200, wave);
      } catch (e) { sendJSON(res, 400, { error: e.message || 'تعذّر رسم الموجة.' }); }
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/cut') {
      const target = u.searchParams.get('url') || '';
      const start = parseTime(Number(u.searchParams.get('start')));
      const end = parseTime(Number(u.searchParams.get('end')));
      const bitrate = ALLOWED_BITRATES.has(Number(u.searchParams.get('bitrate'))) ? Number(u.searchParams.get('bitrate')) : 64;
      if (!target || isNaN(start) || isNaN(end) || start < 0 || end <= start || end - start > MAX_DURATION) { sendJSON(res, 400, { error: 'طلب قص غير صالح.' }); return; }
      try {
        const input = await getCachedAudio(target.trim());
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Disposition': 'attachment; filename="clip.mp3"' });
        const args = ['-hide_banner', '-loglevel', 'error', '-ss', String(start), '-t', String(end - start), '-i', input, '-vn', '-codec:a', 'libmp3lame', '-b:a', bitrate + 'k', '-ar', '44100', '-f', 'mp3', 'pipe:1'];
        const p = spawn(FFMPEG, args);
        p.stdout.pipe(res);
        p.on('error', () => { try { res.end(); } catch (e) {} });
        req.on('close', () => { try { p.kill(); } catch (e) {} });
      } catch (e) { if (!res.headersSent) sendJSON(res, 400, { error: e.message || 'حدث خطأ أثناء القص.' }); }
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/upload') {
      const id = crypto.randomBytes(10).toString('hex');
      const file = path.join(os.tmpdir(), 'mp3upload-' + id + '.bin');
      const out = fs.createWriteStream(file);
      let total = 0;
      req.on('data', c => {
        total += c.length;
        if (total > 250 * 1024 * 1024) { req.destroy(); out.destroy(); }
      });
      req.pipe(out);
      out.on('finish', async () => {
        if (!total) { try { fs.unlinkSync(file); } catch (x) {} sendJSON(res, 400, { error: 'الملف فارغ.' }); return; }
        uploads.set(id, file);
        setTimeout(() => { uploads.delete(id); try { fs.unlinkSync(file); } catch (e) {} }, 30 * 60 * 1000);
        const duration = await probeDuration(file);
        sendJSON(res, 200, { id, duration });
      });
      out.on('error', () => { if (!res.headersSent) sendJSON(res, 400, { error: 'تعذّر رفع الملف.' }); });
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/waveform-upload') {
      const file = uploads.get(String(u.searchParams.get('id') || ''));
      if (!file) { sendJSON(res, 400, { error: 'انتهت صلاحية الملف المرفوع، ارفعه مرة أخرى.' }); return; }
      try {
        const wave = await computeWaveform(file);
        sendJSON(res, 200, wave);
      } catch (e) { sendJSON(res, 400, { error: e.message || 'تعذّر رسم الموجة.' }); }
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/cut') {
      let raw = '';
      req.on('data', c => { raw += c; if (raw.length > 10000) req.destroy(); });
      req.on('end', async () => {
        let data;
        try { data = JSON.parse(raw || '{}'); } catch (e) { sendJSON(res, 400, { error: 'طلب غير صالح.' }); return; }
        const start = parseTime(data.start);
        const end = parseTime(data.end);
        const bitrate = ALLOWED_BITRATES.has(Number(data.bitrate)) ? Number(data.bitrate) : 64;
        if (!data.uploadId && (!data.url || typeof data.url !== 'string')) { sendJSON(res, 400, { error: 'ضع رابط MP3 أو ارفع ملفًا أولًا.' }); return; }
        if (isNaN(start) || isNaN(end) || start < 0 || end <= start) { sendJSON(res, 400, { error: 'حدّد وقت بداية ونهاية صحيحين، والنهاية بعد البداية.' }); return; }
        const duration = end - start;
        if (duration > MAX_DURATION) { sendJSON(res, 400, { error: 'المقطع طويل جدًا. الحد الأقصى 30 دقيقة.' }); return; }
        const id = crypto.randomBytes(8).toString('hex');
        const output = path.join(os.tmpdir(), 'mp3cut-' + id + '.mp3');
        try {
          const input = data.uploadId ? uploads.get(String(data.uploadId)) : await getCachedAudio(data.url.trim());
          if (!input) throw new Error('انتهت صلاحية الملف المرفوع، ارفعه مرة أخرى.');
          await runFfmpeg(input, output, start, duration, bitrate);
          const stat = fs.statSync(output);
          res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': stat.size, 'Content-Disposition': 'attachment; filename="clip.mp3"' });
          fs.createReadStream(output).pipe(res);
          res.on('finish', () => { try { fs.unlinkSync(output); } catch (e) {} });
        } catch (e) {
          try { fs.unlinkSync(output); } catch (x) {}
          sendJSON(res, 400, { error: e.message || 'حدث خطأ أثناء القص.' });
        }
      });
      return;
    }
    sendJSON(res, 404, { error: 'غير موجود.' });
  } catch (e) {
    sendJSON(res, 500, { error: 'حدث خطأ في الخادم.' });
  }
});

server.listen(PORT, () => console.log('mp3-cutter listening on ' + PORT));
