/*
 * Sanal Tarım Bahçem – SCORM 1.2 iletişim katmanı
 * - API nesnesini üst pencerelerde ve açan pencerede güvenli biçimde arar.
 * - API bulunamazsa hata vermeden bağımsız tarayıcı modunda çalışır.
 * - Yalnızca ilerleme ve tamamlanma bilgisi gönderir; kişisel veri ve öğrenci metinleri gönderilmez.
 * - "failed" veya puan bilgisi hiçbir zaman gönderilmez.
 */
(function (root) {
  'use strict';

  var api = null;
  var initialized = false;
  var finished = false;
  var startTime = Date.now();
  var completed = false;
  var log = [];

  function note(msg) {
    log.push(new Date().toISOString().slice(11, 19) + ' ' + msg);
    if (log.length > 200) log.shift();
  }

  function findIn(win) {
    var tries = 0;
    try {
      while (win && !win.API && win.parent && win.parent !== win && tries < 10) {
        tries++;
        win = win.parent;
      }
      return win && win.API ? win.API : null;
    } catch (e) {
      // Farklı kaynaklı (cross-origin) çerçeve: erişim yok, sessizce devam et.
      return null;
    }
  }

  function discover() {
    var found = findIn(root);
    if (!found) {
      try { if (root.opener) found = findIn(root.opener); } catch (e) { found = null; }
    }
    if (found && typeof found.LMSInitialize === 'function') return found;
    return null;
  }

  function call(fn, args) {
    if (!api || !initialized || finished) return null;
    try {
      var r = api[fn].apply(api, args || []);
      return r;
    } catch (e) {
      note(fn + ' istisna: ' + e.message);
      return null;
    }
  }

  function lastError() {
    if (!api) return '';
    try {
      var code = api.LMSGetLastError();
      if (code && code !== '0') {
        var s = '';
        try { s = api.LMSGetErrorString(code); } catch (e) { s = ''; }
        return code + ' ' + s;
      }
    } catch (e) { return 'bilinmeyen'; }
    return '';
  }

  function get(key) {
    var v = call('LMSGetValue', [key]);
    var err = lastError();
    if (err) note('LMSGetValue(' + key + ') hata: ' + err);
    return v == null ? '' : String(v);
  }

  function set(key, value) {
    var r = call('LMSSetValue', [key, String(value)]);
    var ok = r === true || r === 'true';
    if (!ok) note('LMSSetValue(' + key + ') başarısız: ' + lastError());
    return ok;
  }

  function commit() {
    var r = call('LMSCommit', ['']);
    var ok = r === true || r === 'true';
    if (!ok && initialized && !finished) note('LMSCommit başarısız: ' + lastError());
    return ok;
  }

  function formatTime(ms) {
    // SCORM 1.2 CMITimespan: HHHH:MM:SS.SS
    var total = Math.max(0, ms) / 1000;
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total - h * 3600 - m * 60;
    function p(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
    var hh = p(Math.min(h, 9999), 4);
    var ss = s.toFixed(2);
    if (s < 10) ss = '0' + ss;
    return hh + ':' + p(m, 2) + ':' + ss;
  }

  var SCORM = {
    /** Başlatır. Dönen değer: { lms: true/false } */
    init: function () {
      api = discover();
      if (!api) {
        note('SCORM API bulunamadı: bağımsız tarayıcı modu.');
        return { lms: false };
      }
      var r;
      try { r = api.LMSInitialize(''); } catch (e) { r = false; }
      initialized = r === true || r === 'true';
      if (!initialized) {
        note('LMSInitialize başarısız: ' + lastError() + ' – bağımsız mod.');
        api = null;
        return { lms: false };
      }
      note('LMSInitialize başarılı.');
      var status = get('cmi.core.lesson_status');
      completed = status === 'completed' || status === 'passed';
      if (!completed) set('cmi.core.lesson_status', 'incomplete');
      var mode = get('cmi.core.lesson_mode');
      set('cmi.core.exit', completed ? '' : 'suspend');
      commit();
      return { lms: true, status: status, mode: mode, completed: completed };
    },

    isConnected: function () { return !!api && initialized && !finished; },

    /** Öğrencinin bulunduğu sahne (kişisel veri değildir). */
    progress: function (sceneId, info) {
      if (!this.isConnected()) return false;
      set('cmi.core.lesson_location', sceneId);
      if (info) {
        var data = JSON.stringify(info);
        if (data.length <= 4096) set('cmi.suspend_data', data);
      }
      return commit();
    },

    /** Deney ve bitki güncesi tamamlandığında çağrılır. Puan veya başarısızlık bildirilmez. */
    complete: function () {
      if (!this.isConnected()) return false;
      if (!completed) {
        completed = set('cmi.core.lesson_status', 'completed');
      }
      set('cmi.core.exit', '');
      return commit() && completed;
    },

    finish: function () {
      if (!api || !initialized || finished) return false;
      set('cmi.core.session_time', formatTime(Date.now() - startTime));
      if (!completed) set('cmi.core.exit', 'suspend');
      commit();
      var r;
      try { r = api.LMSFinish(''); } catch (e) { r = false; }
      finished = true;
      note('LMSFinish: ' + r);
      return r === true || r === 'true';
    },

    getLog: function () { return log.slice(); },
    _formatTime: formatTime
  };

  root.STBScorm = SCORM;
})(window);
