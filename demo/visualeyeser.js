/* Visualeyeser — web version.
   A straight port of the plug-in's SpectrumAnalyser and IrisRenderer (mookslayer1/SJAM-Audio---Visualeyeser):
   16384-point Blackman-Harris FFT folded into 320 log-spaced bands (20 Hz – 20 kHz), drawn as the granular iris.
   Usage: SJAMVisualeyeser.mount(element, { sources: [{ id, label, url, once? }] })  (once: play through once, no loop)
   Audio never leaves the visitor's browser: demo loops play from this site; a visitor's own file or microphone
   is analysed locally and is not uploaded anywhere. */
(function () {
  'use strict';

  // ---------- analyser (SpectrumAnalyser.cpp) ----------
  const FFT_ORDER = 14, N = 1 << FFT_ORDER, NUM_BANDS = 320, F_MIN = 20, F_MAX = 20000, SILENCE = -140;
  const LOG_RANGE = Math.log(F_MAX / F_MIN);
  const normToFreq = n => F_MIN * Math.exp(n * LOG_RANGE);

  function makeFFT(n) {
    const levels = Math.log2(n), rev = new Uint32Array(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
    for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < levels; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
    const re = new Float32Array(n), im = new Float32Array(n);
    // in: real samples; out: magnitudes in re[0..n/2]
    return function magnitudes(input) {
      for (let i = 0; i < n; i++) { re[rev[i]] = input[i]; im[rev[i]] = 0; }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, step = n / size;
        for (let i = 0; i < n; i += size) {
          for (let j = 0, k = 0; j < half; j++, k += step) {
            const a = i + j, b = a + half;
            const tr = re[b] * cos[k] - im[b] * sin[k], ti = re[b] * sin[k] + im[b] * cos[k];
            re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
      }
      for (let i = 0; i <= n / 2; i++) re[i] = Math.hypot(re[i], im[i]);
      return re;
    };
  }

  function Analyser() {
    const fft = makeFFT(N), win = new Float32Array(N), buf = new Float32Array(N);
    let sum = 0;
    for (let i = 0; i < N; i++) {                       // JUCE blackmanHarris, normalise = false
      const c = 2 * Math.PI * i / (N - 1);
      win[i] = 0.35875 - 0.48829 * Math.cos(c) + 0.14128 * Math.cos(2 * c) - 0.01168 * Math.cos(3 * c);
      sum += win[i];
    }
    const magScale = 2 / (N * (sum / N));               // a full-scale sine reads 0 dBFS
    this.levels = new Float32Array(NUM_BANDS).fill(SILENCE);
    const target = new Float32Array(NUM_BANDS).fill(SILENCE);
    this.sampleRate = 48000;
    this.frozen = false;

    this.process = (samples, dt, releaseMs) => {      // samples: latest N mono samples, or null for silence
      if (this.frozen) return;
      if (samples) {
        for (let i = 0; i < N; i++) buf[i] = samples[i] * win[i];
        const mag = fft(buf), bins = N / 2, bw = this.sampleRate / N;
        const magAt = fb => { const b = Math.min(bins - 1, Math.max(0, fb | 0)), t = Math.min(1, Math.max(0, fb - b)); return mag[b] * (1 - t) + mag[Math.min(b + 1, bins)] * t; };
        for (let band = 0; band < NUM_BANDS; band++) {
          const lo = normToFreq(band / NUM_BANDS) / bw, hi = normToFreq((band + 1) / NUM_BANDS) / bw, centre = normToFreq((band + 0.5) / NUM_BANDS) / bw;
          let m = magAt(centre);
          for (let b = Math.max(1, Math.ceil(lo)); b <= Math.floor(hi) && b < bins; b++) if (mag[b] > m) m = mag[b];
          target[band] = centre >= bins ? SILENCE : 20 * Math.log10(m * magScale + 1e-9);
        }
      } else target.fill(SILENCE);
      const attack = Math.min(1, dt * 50), release = Math.min(1, dt / Math.max(0.001, releaseMs * 0.001) * 2.3);
      for (let b = 0; b < NUM_BANDS; b++) { const l = this.levels[b], t = target[b]; this.levels[b] = l + (t - l) * (t > l ? attack : release); }
    };
  }

  // ---------- renderer (IrisRenderer.cpp) ----------
  const OUTER = 0.985, PUPIL = 0.16, GAP_LEVEL = 8;
  const STOPS = [[0.86, 0.55, 0.16], [0.62, 0.52, 0.20], [0.30, 0.56, 0.42], [0.26, 0.55, 0.70], [0.36, 0.58, 0.86], [0.30, 0.46, 0.76], [0.10, 0.16, 0.34]];
  const POS = [0, 0.10, 0.22, 0.38, 0.62, 0.86, 1];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  function irisColour(n) { for (let i = 0; i < 6; i++) if (n <= POS[i + 1]) return lerp(STOPS[i], STOPS[i + 1], (n - POS[i]) / (POS[i + 1] - POS[i])); return STOPS[6]; }
  function fibre(a, n) { const w = 0.35 * n; return 0.5 + 0.18 * Math.sin(37 * a + 1.3 + w) + 0.14 * Math.sin(61 * a + 4.1 - w * 1.7) + 0.10 * Math.sin(97 * a + 2.2 + w * 2.3) + 0.08 * Math.sin(151 * a + 0.7); }
  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  function Renderer() {
    let size = 0, grain = 0, R = 0, R0 = 0, w = 0;
    let numRings = 0, cellOf, shadeOf, ringOff, bandLo, bandHi, thr, fRate, fPhase, bR, bG, bB, cR, cG, cB;
    this.geometry = () => ({ size, R, R0, w, numRings });
    this.needsPrepare = (s, g) => s !== size || Math.abs(g - grain) > 0.01;
    this.prepare = (s, g) => {
      size = s; grain = g;
      const c = s / 2; R = c * OUTER; R0 = R * PUPIL;
      numRings = Math.max(20, Math.round((R - R0) / g)); w = (R - R0) / numRings;
      const gap = Math.max(0.6, g * 0.26), segs = new Int32Array(numRings);
      ringOff = new Int32Array(numRings + 1); bandLo = new Int32Array(numRings); bandHi = new Int32Array(numRings);
      for (let k = 0; k < numRings; k++) {
        const r = R0 + (k + 0.5) * w;
        segs[k] = Math.max(6, Math.round(2 * Math.PI * r / w));
        ringOff[k + 1] = ringOff[k] + segs[k];
        bandLo[k] = Math.floor(k * NUM_BANDS / numRings);
        bandHi[k] = Math.max(bandLo[k], Math.floor((k + 1) * NUM_BANDS / numRings) - 1);
      }
      const cells = ringOff[numRings], rnd = rng(0x5A4D);
      thr = new Float32Array(cells); fRate = new Float32Array(cells); fPhase = new Float32Array(cells);
      bR = new Float32Array(cells); bG = new Float32Array(cells); bB = new Float32Array(cells);
      cR = new Uint8Array(cells); cG = new Uint8Array(cells); cB = new Uint8Array(cells);
      for (let k = 0; k < numRings; k++) {
        const n = (k + 0.5) / numRings;
        for (let sg = 0; sg < segs[k]; sg++) {
          const cell = ringOff[k] + sg;
          thr[cell] = rnd(); fRate[cell] = 4 + rnd() * 14; fPhase[cell] = rnd() * 2 * Math.PI;
          const f = fibre((sg + 0.5) / segs[k] * 2 * Math.PI, n);
          let col = irisColour(Math.min(1, Math.max(0, n + (f - 0.5) * 0.12)));
          const br = 0.72 + 0.5 * f; col = [col[0] * br, col[1] * br, col[2] * br];
          if (n > 0.2 && n < 0.8 && rnd() < 0.025) col = lerp(col, [0.80, 0.55, 0.20], 0.7);   // hazel flecks
          bR[cell] = col[0]; bG[cell] = col[1]; bB[cell] = col[2];
        }
      }
      cellOf = new Int32Array(s * s).fill(-2); shadeOf = new Uint8Array(s * s);
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        const p = y * s + x, dx = x + 0.5 - c, dy = y + 0.5 - c, r = Math.sqrt(dx * dx + dy * dy);
        if (r > R) { cellOf[p] = -3; continue; }
        if (r < R0) continue;
        const u = (r - R0) / w, k = Math.min(numRings - 1, u | 0), fu = u - k, n = segs[k];
        const sa = (Math.atan2(dy, dx) / (2 * Math.PI) + 0.5) * n, sg = (sa | 0) % n, fa = sa - Math.floor(sa);
        const arc = 2 * Math.PI * r / n, er = Math.min(fu, 1 - fu) * w, ea = Math.min(fa, 1 - fa) * arc;
        if (er < gap * 0.5 || ea < gap * 0.5) { cellOf[p] = -1; continue; }
        cellOf[p] = ringOff[k] + sg;
        shadeOf[p] = 255 * Math.min(1, 0.5 + 0.7 * (Math.min(er, ea) / Math.max(0.5, w * 0.5)));
      }
    };
    this.render = (img32, levels, floorDb, ceilDb, sparkle, ambient, time) => {
      const range = Math.max(1, ceilDb - floorDb), t = time % 3600, to8 = x => x <= 0 ? 0 : x >= 1 ? 255 : (x * 255) | 0;
      for (let k = 0; k < numRings; k++) {
        let m = -200; for (let b = bandLo[k]; b <= bandHi[k]; b++) if (levels[b] > m) m = levels[b];
        const v = (m - floorDb) / range;
        for (let cell = ringOff[k]; cell < ringOff[k + 1]; cell++) {
          let b = v * (1 + 0.4 * sparkle) - thr[cell] * 0.45 * sparkle - 0.03 + sparkle * 0.12 * v * Math.sin(t * fRate[cell] + fPhase[cell]);
          b = b < 0 ? 0 : b > 1 ? 1 : b;
          const glow = ambient + (1.1 - ambient) * Math.pow(b, 1.3), bloom = b > 0.8 ? (b - 0.8) * 3 : 0;
          cR[cell] = to8(bR[cell] * glow + (1 - bR[cell] * glow) * bloom * 0.6);
          cG[cell] = to8(bG[cell] * glow + (1 - bG[cell] * glow) * bloom * 0.6);
          cB[cell] = to8(bB[cell] * glow + (1 - bB[cell] * glow) * bloom * 0.6);
        }
      }
      const gapPx = 0xff000000 | (GAP_LEVEL << 16) | (GAP_LEVEL << 8) | GAP_LEVEL;
      for (let p = 0, n = size * size; p < n; p++) {
        const cell = cellOf[p];
        if (cell >= 0) {
          const sh = shadeOf[p];
          const r = GAP_LEVEL + (((cR[cell] - GAP_LEVEL) * sh) >> 8), g = GAP_LEVEL + (((cG[cell] - GAP_LEVEL) * sh) >> 8), bl = GAP_LEVEL + (((cB[cell] - GAP_LEVEL) * sh) >> 8);
          img32[p] = 0xff000000 | (bl << 16) | (g << 8) | r;      // little-endian RGBA
        } else img32[p] = cell === -1 ? gapPx : cell === -2 ? 0xff000000 : 0;
      }
    };
  }

  const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function noteName(f) { const midi = 69 + 12 * Math.log2(f / 440), n = Math.round(midi), c = Math.round((midi - n) * 100); return NOTES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1) + (c ? `  ${c > 0 ? '+' : ''}${c}c` : ''); }
  const freqText = f => f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + ' kHz' : Math.round(f) + ' Hz';

  // ---------- the component ----------
  const CSS = `
.ve{--bg:#141414;--panel:#1d1d1d;--tx:#e8e2d8;--mu:#8a857c;--ac:#5b9bd5;background:var(--bg);color:var(--tx);border-radius:12px;padding:clamp(14px,2.4vw,24px);display:grid;grid-template-columns:minmax(0,1fr) minmax(0,300px);gap:clamp(16px,2.6vw,28px);font:15px/1.45 Archivo,system-ui,sans-serif}
.ve *{box-sizing:border-box}
.ve-eye{position:relative;aspect-ratio:1;width:100%;max-width:640px;justify-self:center;touch-action:none}
.ve-eye canvas{position:absolute;inset:0;width:100%;height:100%}
.ve-eye .ov{cursor:crosshair}
.ve-read{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:2px}
.ve-read div{background:var(--panel);border-radius:8px;padding:8px 10px}
.ve-read small{display:block;color:var(--mu);font:700 11px 'Archivo Narrow',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.ve-read b{font:700 16px Archivo,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap}
.ve h4{margin:0 0 8px;font:700 12px 'Archivo Narrow',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--mu)}
.ve-side{display:flex;flex-direction:column;gap:18px}
.ve-src{display:flex;flex-wrap:wrap;gap:6px}
.ve button{min-height:40px;padding:0 12px;border-radius:7px;border:1px solid #333;background:var(--panel);color:var(--tx);font:700 14px 'Archivo Narrow',sans-serif;cursor:pointer}
.ve button[aria-pressed=true]{background:var(--ac);border-color:var(--ac);color:#08121c}
.ve button:focus-visible,.ve input:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
.ve .play{width:100%;min-height:48px;font-size:16px;background:#e8e2d8;color:#141414;border-color:#e8e2d8}
.ve .play[aria-pressed=true]{background:#e8322b;border-color:#e8322b;color:#fff}
.ve-ctl{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;align-items:center}
.ve-ctl label{color:var(--mu);font:700 13px 'Archivo Narrow',sans-serif}
.ve-ctl output{font:700 13px Archivo,sans-serif;font-variant-numeric:tabular-nums;text-align:right}
.ve-ctl input{grid-column:1/-1;width:100%;accent-color:var(--ac);margin:0 0 6px}
.ve-note{color:var(--mu);font-size:13px;margin:0}
.ve-row{display:flex;gap:6px;flex-wrap:wrap}
@media(max-width:820px){.ve{grid-template-columns:minmax(0,1fr)}}`;

  function mount(root, opts) {
    if (!document.getElementById('ve-css')) { const st = document.createElement('style'); st.id = 've-css'; st.textContent = CSS; document.head.appendChild(st); }
    const sources = opts.sources || [];
    const ctl = [['release', 'Release', 30, 1500, 1, 250, ' ms'], ['floor', 'Floor', -120, -50, 1, -90, ' dB'], ['ceiling', 'Ceiling', -40, 0, 1, -12, ' dB'],
                 ['sparkle', 'Sparkle', 0, 100, 1, 45, '%'], ['irisglow', 'Iris glow', 0, 40, 1, 15, '%'], ['grain', 'Grain', 1.5, 10, 0.5, 2, ' px']];
    root.innerHTML = `<div class="ve">
      <div><div class="ve-eye"><canvas class="iris" aria-label="Visualeyeser iris spectrum"></canvas><canvas class="ov" aria-hidden="true"></canvas></div>
        <div class="ve-read" aria-live="off"><div><small>Frequency</small><b class="rf">–</b></div><div><small>Note</small><b class="rn">–</b></div><div><small>Level</small><b class="rl">–</b></div></div></div>
      <div class="ve-side">
        <div><h4>Listen to</h4><div class="ve-src">${sources.map(s => `<button data-src="${s.id}" aria-pressed="false">${s.label}</button>`).join('')}
          <button data-src="file" aria-pressed="false">Your file…</button><button data-src="mic" aria-pressed="false">Microphone</button></div>
          <input type="file" accept="audio/*" hidden></div>
        <button class="play" aria-pressed="false">▶ Play</button>
        <div class="ve-ctl">${ctl.map(([id, l, mn, mx, st, v, u]) => `<label for="ve-${id}">${l}</label><output id="ve-o-${id}">${v}${u}</output><input id="ve-${id}" type="range" min="${mn}" max="${mx}" step="${st}" value="${v}" data-u="${u}">`).join('')}
          <label for="ve-vol">Volume</label><output id="ve-o-vol">40%</output><input id="ve-vol" type="range" min="0" max="100" step="1" value="40" data-u="%"></div>
        <div class="ve-row"><button class="frz" aria-pressed="false">Freeze</button></div>
        <p class="ve-note">Hover the iris to read any ring. Your own file or microphone is analysed in your browser and never uploaded.</p>
      </div></div>`;
    const $ = s => root.querySelector(s), iris = $('.iris'), ov = $('.ov'), ictx = iris.getContext('2d'), octx = ov.getContext('2d');
    const val = id => +root.querySelector('#ve-' + id).value;
    root.querySelectorAll('.ve-ctl input').forEach(i => i.addEventListener('input', () => {
      root.querySelector('#ve-o-' + i.id.slice(3)).textContent = i.value + i.dataset.u;
      if (i.id === 've-vol' && out) out.gain.value = val('vol') / 100;
    }));

    const an = new Analyser(), rd = new Renderer();
    let ac = null, mono, node, out, td, current = sources[0] ? sources[0].id : null, playing = false, src = null, micStream = null, fileBuf = null;
    const bufs = {};
    const pressSrc = () => root.querySelectorAll('[data-src]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.src === current)));
    pressSrc();

    function ensureAudio() {
      if (ac) return;
      ac = new (window.AudioContext || window.webkitAudioContext)();
      an.sampleRate = ac.sampleRate;
      mono = ac.createGain(); mono.channelCount = 1; mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
      node = ac.createAnalyser(); node.fftSize = 32768; node.smoothingTimeConstant = 0;
      td = new Float32Array(node.fftSize);
      out = ac.createGain(); out.gain.value = val('vol') / 100; out.connect(ac.destination);
      mono.connect(node);
    }
    async function loadBuf(id) {
      if (id === 'file') return fileBuf;
      if (!bufs[id]) { const s = sources.find(x => x.id === id); const r = await fetch(s.url); bufs[id] = await ac.decodeAudioData(await r.arrayBuffer()); }
      return bufs[id];
    }
    function stop() {
      if (src) { try { src.stop(); } catch (e) {} src.disconnect(); src = null; }
      if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
      playing = false; const p = $('.play'); p.setAttribute('aria-pressed', 'false'); p.textContent = '▶ Play';
    }
    async function start() {
      ensureAudio(); if (ac.state === 'suspended') await ac.resume();
      stop();
      if (current === 'mic') {
        try { micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
        catch (e) { $('.ve-note').textContent = 'Microphone access was not allowed, so there is nothing to show from it.'; return; }
        src = ac.createMediaStreamSource(micStream); src.connect(mono);           // analysed only: never sent to the speakers
      } else {
        const b = await loadBuf(current); if (!b) return;
        const meta = sources.find(x => x.id === current) || {};
        const me = src = ac.createBufferSource(); src.buffer = b; src.loop = !meta.once; src.connect(mono); src.connect(out);
        src.onended = () => { if (src === me) stop(); };   // one-shot sources (the sweep) reset the Play button when done
        src.start();
      }
      playing = true; const p = $('.play'); p.setAttribute('aria-pressed', 'true'); p.textContent = current === 'mic' ? '■ Stop listening' : '■ Stop';
    }
    $('.play').onclick = () => playing ? stop() : start();
    const fileIn = $('input[type=file]');
    root.querySelector('.ve-src').onclick = e => {
      const b = e.target.closest('[data-src]'); if (!b) return;
      if (b.dataset.src === 'file') { fileIn.click(); return; }
      current = b.dataset.src; pressSrc(); start();
    };
    fileIn.onchange = async () => {
      const f = fileIn.files[0]; if (!f) return;
      ensureAudio();
      try { fileBuf = await ac.decodeAudioData(await f.arrayBuffer()); } catch (e) { $('.ve-note').textContent = 'That file could not be read as audio.'; return; }
      current = 'file'; pressSrc(); start();
    };
    $('.frz').onclick = e => { an.frozen = !an.frozen; e.target.setAttribute('aria-pressed', String(an.frozen)); };

    // hover readout
    let hover = null;
    const pos = e => { const r = ov.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    ov.addEventListener('pointermove', e => { hover = pos(e); });
    ov.addEventListener('pointerdown', e => { hover = pos(e); });
    ov.addEventListener('pointerleave', () => { hover = null; });

    let img = null, img32 = null, last = performance.now(), visible = true;
    new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(root);
    function frame(now) {
      requestAnimationFrame(frame);
      if (!visible) { last = now; return; }
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const css = iris.getBoundingClientRect().width, dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.max(160, Math.min(1000, Math.round(css * dpr)));
      const grainPx = val('grain') * dpr;
      if (rd.needsPrepare(px, grainPx)) { rd.prepare(px, grainPx); iris.width = iris.height = ov.width = ov.height = px; img = ictx.createImageData(px, px); img32 = new Uint32Array(img.data.buffer); }
      let samples = null;
      if (playing && node) { node.getFloatTimeDomainData(td); samples = td.subarray(td.length - N); }
      an.process(samples, dt, val('release'));
      rd.render(img32, an.levels, val('floor'), val('ceiling'), val('sparkle') / 100, val('irisglow') / 100, now / 1000);
      ictx.putImageData(img, 0, 0);
      octx.clearRect(0, 0, px, px);
      let f = '–', n = '–', l = '–';
      if (hover) {
        const g = rd.geometry(), c = g.size / 2, dx = hover.x * g.size - c, dy = hover.y * g.size - c, r = Math.hypot(dx, dy);
        if (r >= g.R0 && r <= g.R) {
          const k = Math.min(g.numRings - 1, Math.max(0, ((r - g.R0) / g.w) | 0));
          octx.strokeStyle = 'rgba(255,255,255,.85)'; octx.lineWidth = Math.max(1, dpr * 0.75);
          for (const rr of [g.R0 + k * g.w, g.R0 + (k + 1) * g.w]) { octx.beginPath(); octx.arc(c, c, rr, 0, 2 * Math.PI); octx.stroke(); }
          const norm = (r - g.R0) / (g.R - g.R0), fq = normToFreq(norm), lv = an.levels[Math.min(NUM_BANDS - 1, Math.max(0, (norm * NUM_BANDS) | 0))];
          f = freqText(fq); n = noteName(fq); l = lv < -130 ? '–' : Math.round(lv) + ' dBFS';
        }
      }
      $('.rf').textContent = f; $('.rn').textContent = n; $('.rl').textContent = l;
    }
    requestAnimationFrame(frame);
    return { stop };
  }

  window.SJAMVisualeyeser = { mount };
})();
