/*
 * Sanal Tarım Bahçem – merkezi ses yönetimi
 * - Tek anlatıcı kanalı: aynı anda iki seslendirme çalmaz. Yeni seslendirme veya sahne
 *   değişikliği öncekini durdurur.
 * - Sıra (kuyruk) desteği: ör. water_intro ardından water_conditions.
 * - Ses efektleri ayrı kanalda, anlatıcıdan daha düşük ses düzeyinde çalar.
 * - Otomatik oynatma engellenirse hata vermez; altyazı/yönerge metni görünür kalır.
 * - Arka plan sesi (ambiyans): tek merkezi oynatıcı, kesintisiz döngü, %15 düzey; anlatıcı
 *   konuşurken %5'e yumuşakça (~650 ms) düşer, bitince geri yükselir. Sahne geçişlerinde ve
 *   deney yeniden başlatıldığında durmaz, başa dönmez. Genel ses kapatma bütün kanalları kapatır;
 *   müzik düğmesi yalnızca arka plan sesini açıp kapatır.
 */
(function (root) {
  'use strict';

  var NARRATION_VOLUME = 1.0;
  var SFX_VOLUME = 0.38;
  var AMB_SRC = 'assets/sounds/background_ambience.mp3';
  var AMB_LEVEL = 0.15;     // başlangıç düzeyi
  var AMB_DUCK = 0.05;      // anlatıcı konuşurken
  var AMB_RAMP = 650;       // ms, yumuşak geçiş

  var narrator = new Audio();
  narrator.preload = 'auto';
  narrator.setAttribute('playsinline', '');
  var queue = [];
  var current = null;      // { id, onend }
  var lastPlayed = [];     // tekrar dinleme için son seslendirme dizisi
  // Bilgi ekranı düğme seslendirmeleri: ayrı kanal. Anlatıcıyı durdurmaz, duraklatır; bitince kaldığı yerden sürdürür.
  var helpEl = new Audio();
  helpEl.preload = 'auto';
  helpEl.setAttribute('playsinline', '');
  var helpPausedNarrator = false;
  var muted = false;
  var token = 0;
  var listeners = { start: [], end: [], blocked: [] };
  var sfxPool = {};

  function emit(type, payload) {
    (listeners[type] || []).forEach(function (fn) { try { fn(payload); } catch (e) { /* yok say */ } });
  }

  function src(id) { return 'assets/audio/' + id + '.mp3'; }

  function playNext(myToken) {
    if (myToken !== token) return;
    if (!queue.length) { current = null; ambDuckSoon(); return; }
    var item = queue.shift();
    current = item;
    narrator.src = src(item.id);
    narrator.muted = muted;
    narrator.volume = NARRATION_VOLUME;
    ambDuck(true);
    emit('start', item.id);
    var done = false;
    function finish(blocked) {
      if (done) return; done = true;
      narrator.onended = null; narrator.onerror = null;
      if (myToken !== token) return;
      emit('end', item.id);
      if (typeof item.onend === 'function') { try { item.onend(blocked); } catch (e) { /* yok say */ } }
      playNext(myToken);
    }
    narrator.onended = function () { finish(false); };
    narrator.onerror = function () { finish(true); };
    var p;
    try { p = narrator.play(); } catch (e) { p = null; finish(true); return; }
    if (p && typeof p.catch === 'function') {
      p.catch(function (err) {
        if (myToken !== token) return;
        if (err && err.name === 'AbortError') return;
        emit('blocked', item.id);
        // Ses çalınamadıysa akış kilitlenmesin: metnin okunması için kısa süre bekleyip devam et.
        setTimeout(function () { finish(true); }, 1200);
      });
    }
  }

  var AudioManager = {
    VOLUME: { narration: NARRATION_VOLUME, sfx: SFX_VOLUME },

    /**
     * Seslendirme(ler) çalar. Önceki seslendirme ve kuyruk durdurulur.
     * items: 'id' | ['id1','id2'] | [{id, onend}]
     */
    narrate: function (items, onAllEnd) {
      this.stopNarration();
      var list = (Array.isArray(items) ? items : [items]).map(function (x) {
        return typeof x === 'string' ? { id: x } : x;
      });
      if (!list.length) return;
      if (onAllEnd) {
        var last = list[list.length - 1];
        var prev = last.onend;
        last.onend = function (b) { if (prev) prev(b); onAllEnd(b); };
      }
      lastPlayed = list.map(function (x) { return x.id; });
      queue = list.slice();
      playNext(token);
    },

    replay: function () {
      if (!lastPlayed.length) return false;
      this.narrate(lastPlayed.slice());
      return true;
    },

    stopNarration: function () {
      token++;
      helpPausedNarrator = false;
      queue = [];
      if (current) emit('end', current.id);
      current = null;
      ambDuckSoon();
      try { narrator.pause(); } catch (e) { /* yok say */ }
      narrator.onended = null; narrator.onerror = null;
    },

    isNarrating: function () { return !!current; },
    currentId: function () { return current ? current.id : null; },

    sfx: function (id) {
      if (muted) return;
      var a = sfxPool[id];
      if (!a) { a = new Audio('assets/sounds/' + id + '.mp3'); a.preload = 'auto'; sfxPool[id] = a; }
      try {
        clearInterval(a._fade);
        a.volume = SFX_VOLUME;
        a.currentTime = 0;
        var p = a.play();
        if (p && p.catch) p.catch(function () { /* yok say */ });
      } catch (e) { /* yok say */ }
    },

    /** Çalan bir efekti kısa bir kısılmayla durdurur (ör. sulama bittiğinde su sesi). */
    sfxStop: function (id, fadeMs) {
      var a = sfxPool[id];
      if (!a || a.paused) return;
      var steps = Math.max(1, Math.round((fadeMs == null ? 180 : fadeMs) / 30)), n = 0, v0 = a.volume;
      clearInterval(a._fade);
      a._fade = setInterval(function () {
        n++;
        try { a.volume = Math.max(0, v0 * (1 - n / steps)); } catch (e) { /* */ }
        if (n >= steps) { clearInterval(a._fade); try { a.pause(); a.currentTime = 0; a.volume = SFX_VOLUME; } catch (e) { /* */ } }
      }, 30);
    },

    setMuted: function (m) {
      muted = !!m;
      narrator.muted = muted;
      helpEl.muted = muted;
      Object.keys(sfxPool).forEach(function (k) { sfxPool[k].muted = muted; });
      ambApply(150);
    },
    isMuted: function () { return muted; },

    /** İlk kullanıcı etkileşiminde ses kanallarını hazırlar (mobil tarayıcılar için). */
    unlock: function () {
      try {
        narrator.muted = true;
        narrator.src = src('intro');
        var p = narrator.play();
        var t = token;
        var after = function () { if (t !== token) return; try { narrator.pause(); narrator.currentTime = 0; } catch (e) { /* */ } narrator.muted = muted; };
        if (p && p.then) p.then(after, after); else after();
      } catch (e) { /* yok say */ }
      ['button_click', 'soil_pour', 'seed_plant', 'watering', 'time_advance', 'experiment_complete'].forEach(function (id) {
        if (!sfxPool[id]) { var a = new Audio('assets/sounds/' + id + '.mp3'); a.preload = 'auto'; sfxPool[id] = a; }
      });
    },

    /** Bilgi ekranındaki bir düğmenin kısa seslendirmesini çalar (assets/audio/help/<id>.mp3). */
    help: function (id, onend) {
      var self = this;
      self.stopHelp(true);
      if (current && !narrator.paused) { try { narrator.pause(); helpPausedNarrator = true; } catch (e) { /* */ } }
      var done = false;
      function finish() { if (done) return; done = true; helpEl.onended = helpEl.onerror = null; self.stopHelp(); if (onend) onend(); }
      helpEl.onended = finish; helpEl.onerror = finish;
      helpEl.src = 'assets/audio/help/' + id + '.mp3';
      helpEl.muted = muted; helpEl.volume = NARRATION_VOLUME;
      ambDuck(true);
      try { var p = helpEl.play(); if (p && p.catch) p.catch(function (err) { if (!err || err.name !== 'AbortError') finish(); }); } catch (e) { finish(); }
    },
    /** Düğme seslendirmesini durdurur; duraklatılmış anlatıcıyı sürdürür. */
    stopHelp: function (keepNarratorPaused) {
      helpEl.onended = helpEl.onerror = null;
      try { helpEl.pause(); } catch (e) { /* */ }
      if (!keepNarratorPaused && helpPausedNarrator) {
        helpPausedNarrator = false;
        if (current) { try { var p = narrator.play(); if (p && p.catch) p.catch(function () { /* */ }); } catch (e) { /* */ } }
      }
      if (!keepNarratorPaused) ambDuckSoon();
    },

    on: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); },

    ambience: {
      /** İlk kullanıcı etkileşiminde (Başlat) çağrılır; ikinci çağrı etkisizdir. */
      start: ambStart,
      setEnabled: function (on) { amb.enabled = !!on; ambApply(AMB_RAMP); },
      isEnabled: function () { return amb.enabled; },
      level: function () { return ambLevelNow(); },
      target: function () { return ambTarget(); },
      mode: function () { return amb.mode; },
      isPlaying: function () { return !!amb.mode && !amb.hidden; },
      LEVEL: AMB_LEVEL, DUCK: AMB_DUCK, RAMP: AMB_RAMP
    },

    _element: narrator,
    _help: helpEl,
    _sfx: function (id) { return sfxPool[id] || null; }
  };

  /* ================= Arka plan sesi ================= */
  var amb = { mode: null, enabled: true, ducked: false, hidden: false, ctx: null, gain: null, node: null,
              els: null, cur: 0, level: 0, from: 0, to: 0, t0: 0, dur: 1, timer: null, swapAt: 0, xf: null };
  var duckTimer = null;

  function ambTarget() {
    if (!amb.enabled || muted || amb.hidden) return 0;
    return amb.ducked ? AMB_DUCK : AMB_LEVEL;
  }
  function now() { return (root.performance && performance.now) ? performance.now() : Date.now(); }
  function ambLevelNow() {
    if (amb.mode === 'webaudio') return amb.gain ? amb.gain.gain.value : 0;
    var k = Math.min(1, (now() - amb.t0) / amb.dur);
    return amb.from + (amb.to - amb.from) * k;
  }
  function ambApply(ms) {
    var t = ambTarget();
    if (amb.mode === 'webaudio' && amb.gain) {
      var c = amb.ctx.currentTime, g = amb.gain.gain;
      try {
        g.cancelScheduledValues(c);
        g.setValueAtTime(g.value, c);
        g.linearRampToValueAtTime(t, c + ms / 1000);
      } catch (e) { g.value = t; }
    } else if (amb.mode === 'element') {
      amb.from = ambLevelNow(); amb.to = t; amb.t0 = now(); amb.dur = Math.max(1, ms);
    }
  }
  function ambDuck(on) {
    clearTimeout(duckTimer);
    if (amb.ducked === on) return;
    amb.ducked = on;
    ambApply(AMB_RAMP);
  }
  // Sıradaki seslendirmeye geçişte düzey zıplamasın: kısa bekleyip hâlâ konuşma yoksa yükselt.
  function ambDuckSoon() {
    clearTimeout(duckTimer);
    duckTimer = setTimeout(function () { if (!current) ambDuck(false); }, 220);
  }

  function ambStart() {
    if (amb.mode || amb.starting) return;
    amb.starting = true;
    var AC = root.AudioContext || root.webkitAudioContext;
    var ctx = null;
    if (AC && typeof fetch === 'function' && location.protocol !== 'file:') {
      try { ctx = new AC(); if (ctx.resume) ctx.resume(); } catch (e) { ctx = null; }
    }
    if (!ctx) { ambStartElement(); return; }
    fetch(AMB_SRC).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (buf) {
      return new Promise(function (res, rej) {
        var p = ctx.decodeAudioData(buf, res, rej);
        if (p && p.then) p.then(res, rej);
      });
    }).then(function (audio) {
      // Kodlayıcının başa/sona eklediği sessiz örnekler döngüde boşluk yapmasın
      var d = audio.getChannelData(0), n = d.length, a = 0, b = n - 1, th = 1e-4;
      while (a < n && Math.abs(d[a]) < th) a++;
      while (b > a && Math.abs(d[b]) < th) b--;
      var g = ctx.createGain(); g.gain.value = 0; g.connect(ctx.destination);
      var node = ctx.createBufferSource();
      node.buffer = audio; node.loop = true;
      node.loopStart = a / audio.sampleRate; node.loopEnd = (b + 1) / audio.sampleRate;
      node.connect(g);
      node.start(0, node.loopStart);
      amb.ctx = ctx; amb.gain = g; amb.node = node; amb.mode = 'webaudio';
      ambApply(AMB_RAMP);
    }).catch(function () {
      try { ctx.close(); } catch (e) { /* */ }
      ambStartElement();
    });
  }

  // Yedek yol (ör. dosya doğrudan file:// ile açıldığında): iki <audio> öğesi döngü sınırında
  // çapraz geçişle sırayla çalar; ses düzeyi zamanlayıcıyla yumuşak değiştirilir.
  function ambStartElement() {
    var els = [0, 1].map(function () {
      var e = new Audio(AMB_SRC); e.preload = 'auto'; e.loop = false; e.volume = 0;
      e.setAttribute('playsinline', ''); return e;
    });
    amb.els = els; amb.cur = 0; amb.mode = 'element';
    amb.level = 0; amb.from = 0; amb.to = ambTarget(); amb.t0 = now(); amb.dur = AMB_RAMP;
    var XF = 900;
    function play(e) { try { var p = e.play(); if (p && p.catch) p.catch(function () { /* */ }); } catch (er) { /* */ } }
    play(els[0]);
    amb.timer = setInterval(function () {
      var lv = ambLevelNow();
      var c = els[amb.cur], o = els[1 - amb.cur];
      if (amb.hidden) { return; }
      if (!amb.xf && c.duration && c.currentTime > c.duration - XF / 1000) {
        amb.xf = now(); o.currentTime = 0; play(o);
      }
      if (amb.xf) {
        var k = Math.min(1, (now() - amb.xf) / XF);
        set(c, lv * Math.sqrt(1 - k)); set(o, lv * Math.sqrt(k));
        if (k >= 1) { try { c.pause(); } catch (e) { /* */ } amb.cur = 1 - amb.cur; amb.xf = null; }
      } else {
        set(c, lv);
        if (c.paused && !c.ended && lv > 0) play(c);
        if (c.ended) { c.currentTime = 0; play(c); }
      }
    }, 40);
    function set(e, v) { try { e.volume = Math.max(0, Math.min(1, v)); } catch (er) { /* */ } }
  }

  // Sekme gizlendiğinde arka plan sesi duraklar, geri gelince kaldığı yerden sürer.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      amb.hidden = document.visibilityState === 'hidden';
      if (amb.mode === 'webaudio') {
        try { if (amb.hidden) amb.ctx.suspend(); else amb.ctx.resume(); } catch (e) { /* */ }
      } else if (amb.mode === 'element') {
        var c = amb.els[amb.cur];
        try { if (amb.hidden) { amb.els.forEach(function (e) { e.pause(); }); amb.xf = null; } else { var p = c.play(); if (p && p.catch) p.catch(function () {}); } } catch (e) { /* */ }
      }
      ambApply(150);
    });
  }

  root.STBAudio = AudioManager;
})(window);
