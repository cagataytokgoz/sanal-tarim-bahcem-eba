/*
 * Sanal Tarım Bahçem – simülasyon motoru
 * Arayüzden bağımsız durum yönetimi. DOM'a erişmez; tarayıcıda window.STBEngine,
 * Node.js testlerinde module.exports olarak kullanılır.
 *
 * Model: Önceden hazırlanmış dokuz gelişim görseline dayanan, durum tabanlı TEMSİLÎ bir modeldir.
 * Bitki boyu, mililitre, büyüme denklemi gibi ölçümler içermez.
 */
(function (root) {
  'use strict';

  var POT_IDS = ['A', 'B', 'C'];
  var DAYS = [0, 7, 14, 21];
  var WATER = ['low', 'normal', 'high'];
  var WATER_LABEL = { low: 'Az su', normal: 'Yeterli su', high: 'Fazla su' };
  var WATER_SHORT = { low: 'Az', normal: 'Yeterli', high: 'Fazla' };
  var WATER_DROPS = { low: 1, normal: 2, high: 3 };
  var PLANT = { id: 'bean', label: 'Fasulye', detail: 'Bodur fasulye' };

  /* Karşılaştırma için nitel sıralama: yeterli su bu modelde en sağlıklı gelişimi gösterir.
     Az su ve fazla su ikisi de olumsuz etki olarak modellenir; aralarında sıralama yapılmaz. */
  var HEALTH_RANK = { normal: 2, low: 1, high: 1 };

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  /** Su koşulu ve güne göre gelişim görseli (0. günde görsel yoktur). */
  function plantImage(water, day) {
    if (!water || WATER.indexOf(water) < 0) return null;
    if (DAYS.indexOf(day) < 0) throw new Error('Geçersiz deney günü: ' + day);
    if (day === 0) return null;
    return 'assets/plants/bean/bean_' + water + '_day' + pad2(day) + '.webp';
  }

  function newPot(id) {
    return {
      id: id,
      soil: false,
      seed: false,
      plant: PLANT.id,
      water: null,
      day: 0,
      image: null,
      observations: { leaves: '', growth: '' }
    };
  }

  function Experiment(number) {
    this.number = number;
    this.pots = POT_IDS.map(newPot);
    this.day = 0;
    this.maxDay = 0;          // gün göstergesinde ulaşılan en ileri gün
    this.phase = 'planting'; // planting -> watering -> prediction -> growth -> compare -> journal -> done
    this.prediction = null;
    this.observationChoice = null;
    this.observationAttempts = [];
    this.lockedConditions = null;
    this.journal = { q1: '', q2: '' };
    this.journalComplete = false;
  }

  Experiment.prototype.pot = function (id) {
    for (var i = 0; i < this.pots.length; i++) if (this.pots[i].id === id) return this.pots[i];
    throw new Error('Bilinmeyen saksı: ' + id);
  };

  /* ---------- Sahne 2: toprak ve tohum ---------- */
  Experiment.prototype.fillSoil = function (id) {
    if (this.phase !== 'planting') return { ok: false, reason: 'phase' };
    var p = this.pot(id);
    if (p.soil) return { ok: false, reason: 'already-soil' };
    p.soil = true;
    return { ok: true };
  };

  Experiment.prototype.plantSeed = function (id) {
    if (this.phase !== 'planting') return { ok: false, reason: 'phase' };
    var p = this.pot(id);
    if (!p.soil) return { ok: false, reason: 'no-soil' };
    if (p.seed) return { ok: false, reason: 'already-seed' };
    p.seed = true;
    return { ok: true };
  };

  Experiment.prototype.allPlanted = function () {
    return this.pots.every(function (p) { return p.soil && p.seed; });
  };

  Experiment.prototype.finishPlanting = function () {
    if (!this.allPlanted()) return { ok: false, reason: 'incomplete' };
    this.phase = 'watering';
    return { ok: true };
  };

  /* ---------- Sahne 3: sulama ---------- */
  Experiment.prototype.setWater = function (id, water) {
    if (this.phase !== 'watering') return { ok: false, reason: 'phase' };
    if (WATER.indexOf(water) < 0) return { ok: false, reason: 'invalid' };
    var p = this.pot(id);
    p.water = water;
    var duplicate = this.number === 1 && this.pots.some(function (o) { return o.id !== id && o.water === water; });
    return { ok: true, duplicate: duplicate };
  };

  Experiment.prototype.waterValidation = function () {
    var chosen = this.pots.filter(function (p) { return !!p.water; });
    if (chosen.length < 3) return { ok: false, reason: 'missing' };
    if (this.number === 1) {
      var set = {};
      this.pots.forEach(function (p) { set[p.water] = true; });
      if (Object.keys(set).length !== 3) return { ok: false, reason: 'not-different' };
    }
    return { ok: true };
  };

  Experiment.prototype.finishWatering = function () {
    var v = this.waterValidation();
    if (!v.ok) return v;
    this.phase = 'prediction';
    return { ok: true };
  };

  /* ---------- Sahne 4: tahmin ---------- */
  Experiment.prototype.setPrediction = function (id) {
    if (this.phase !== 'prediction') return { ok: false, reason: 'phase' };
    this.pot(id);
    this.prediction = id;
    return { ok: true };
  };

  /* ---------- Sahne 5: gelişim ---------- */
  Experiment.prototype.start = function () {
    if (this.phase !== 'prediction') return { ok: false, reason: 'phase' };
    if (!this.prediction) return { ok: false, reason: 'no-prediction' };
    // Deney başlangıç koşulları kaydedilir ve deney süresince değiştirilemez.
    this.lockedConditions = Object.freeze({
      plant: PLANT.id,
      soil: 'aynı toprak',
      potSize: 'aynı büyüklükte saksı',
      light: 'aynı ışık',
      temperature: 'aynı sıcaklık',
      water: Object.freeze(this.pots.reduce(function (o, p) { o[p.id] = p.water; return o; }, {}))
    });
    this.phase = 'growth';
    this.day = 0;
    this.maxDay = 0;
    this._syncPots();
    return { ok: true };
  };

  Experiment.prototype._syncPots = function () {
    var self = this;
    this.pots.forEach(function (p) {
      p.day = self.day;
      p.image = plantImage(self.lockedConditions ? self.lockedConditions.water[p.id] : p.water, self.day);
    });
  };

  Experiment.prototype.canAdvance = function () { return this.phase === 'growth' && this.day < 21; };

  Experiment.prototype.advance = function () {
    if (!this.canAdvance()) return { ok: false, reason: this.day >= 21 ? 'max-day' : 'phase' };
    this.day += 7;
    if (this.day > this.maxDay) this.maxDay = this.day;
    this._syncPots();
    return { ok: true, day: this.day, finished: this.day === 21 };
  };

  /**
   * Gün göstergesi: öğrenci göstergeyi ileri ve geri hareket ettirerek 0, 7, 14 ve 21. günleri
   * inceleyebilir. Su koşulları değişmez; yalnızca gösterilen gün değişir.
   */
  Experiment.prototype.setDay = function (d) {
    if (this.phase !== 'growth') return { ok: false, reason: 'phase' };
    if (DAYS.indexOf(d) < 0) return { ok: false, reason: 'day' };
    var firstVisit = d > this.maxDay;
    this.day = d;
    if (firstVisit) this.maxDay = d;
    this._syncPots();
    return { ok: true, day: d, firstVisit: firstVisit, finished: this.maxDay === 21 };
  };

  /* ---------- Sahne 6: karşılaştırma ---------- */
  Experiment.prototype.bestPots = function () {
    var water = this.lockedConditions ? this.lockedConditions.water : null;
    if (!water) return [];
    var best = Math.max.apply(null, POT_IDS.map(function (id) { return HEALTH_RANK[water[id]]; }));
    return POT_IDS.filter(function (id) { return HEALTH_RANK[water[id]] === best; });
  };

  Experiment.prototype.allSameCondition = function () {
    var w = this.lockedConditions && this.lockedConditions.water;
    return !!w && w.A === w.B && w.B === w.C;
  };

  Experiment.prototype.goCompare = function () {
    if (this.phase !== 'growth' || this.maxDay !== 21) return { ok: false, reason: 'phase' };
    this.day = 21;
    this._syncPots();
    this.phase = 'compare';
    return { ok: true };
  };

  Experiment.prototype.chooseObservation = function (id) {
    if (this.phase !== 'compare') return { ok: false, reason: 'phase' };
    this.pot(id);
    var consistent = this.bestPots().indexOf(id) >= 0;
    this.observationAttempts.push({ pot: id, consistent: consistent });
    this.observationChoice = id;
    return { ok: true, consistent: consistent };
  };

  Experiment.prototype.observationConsistent = function () {
    return !!this.observationChoice && this.bestPots().indexOf(this.observationChoice) >= 0;
  };

  Experiment.prototype.goJournal = function () {
    if (this.phase !== 'compare' || !this.observationConsistent()) return { ok: false, reason: 'phase' };
    this.phase = 'journal';
    return { ok: true };
  };

  /* ---------- Sahne 7: bitki güncesi ---------- */
  Experiment.prototype.setObservation = function (id, field, value) {
    if (field !== 'leaves' && field !== 'growth') throw new Error('Geçersiz alan');
    this.pot(id).observations[field] = String(value || '');
  };

  Experiment.prototype.setAnswer = function (q, value) {
    if (q !== 'q1' && q !== 'q2') throw new Error('Geçersiz soru');
    this.journal[q] = String(value || '');
  };

  Experiment.prototype.journalMissing = function () {
    var missing = [];
    this.pots.forEach(function (p) {
      if (!p.observations.leaves) missing.push(p.id + '-leaves');
      if (!p.observations.growth) missing.push(p.id + '-growth');
    });
    if (!this.journal.q1.trim()) missing.push('q1');
    if (!this.journal.q2.trim()) missing.push('q2');
    return missing;
  };

  Experiment.prototype.completeJournal = function () {
    var m = this.journalMissing();
    if (m.length) return { ok: false, missing: m };
    this.journalComplete = true;
    this.phase = 'done';
    return { ok: true };
  };

  /** Bitki güncesi için salt okunur özet (önceki deneylerin kaydı). */
  Experiment.prototype.snapshot = function () {
    var w = this.lockedConditions ? this.lockedConditions.water : {};
    return {
      number: this.number,
      plant: PLANT.label,
      prediction: this.prediction,
      observationChoice: this.observationChoice,
      allSame: this.allSameCondition(),
      pots: this.pots.map(function (p) {
        return {
          id: p.id,
          water: w[p.id] || p.water,
          image: plantImage(w[p.id] || p.water, 21),
          leaves: p.observations.leaves,
          growth: p.observations.growth
        };
      }),
      q1: this.journal.q1,
      q2: this.journal.q2,
      complete: this.journalComplete
    };
  };

  /* ---------- Oturum ---------- */
  function Session() {
    this.history = []; // tamamlanmış deneylerin anlık kayıtları (yalnızca bu oturumda, bellekte)
    this.current = new Experiment(1);
  }

  Session.prototype.newExperiment = function () {
    if (this.current && this.current.journalComplete) {
      var snap = this.current.snapshot();
      var exists = this.history.some(function (h) { return h.number === snap.number; });
      if (!exists) this.history.push(snap);
    }
    this.current = new Experiment(this.current.number + 1);
    return this.current;
  };

  Session.prototype.archiveCurrent = function () {
    if (this.current && this.current.journalComplete) {
      var snap = this.current.snapshot();
      var idx = -1;
      this.history.forEach(function (h, i) { if (h.number === snap.number) idx = i; });
      if (idx >= 0) this.history[idx] = snap; else this.history.push(snap);
    }
    return this.history.slice();
  };

  var api = {
    POT_IDS: POT_IDS, DAYS: DAYS, WATER: WATER, WATER_LABEL: WATER_LABEL, WATER_SHORT: WATER_SHORT,
    WATER_DROPS: WATER_DROPS, PLANT: PLANT, plantImage: plantImage, Experiment: Experiment, Session: Session
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.STBEngine = api;
})(typeof window !== 'undefined' ? window : this);
