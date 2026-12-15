/* KEIBA AI V3.0 - favorite-focused weighted scoring */
(function () {
  "use strict";
  const round = value => Math.round(value * 100) / 100;
  const clamp = value => Math.max(1, Math.min(10, value));
  function parseRecord(value) {
    const match = String(value || "").trim().match(/^(\d+)-(\d+)-(\d+)-(\d+)$/);
    if (!match) return null;
    const wins = Number(match[1]), seconds = Number(match[2]), thirds = Number(match[3]), fourths = Number(match[4]);
    const starts = wins + seconds + thirds + fourths;
    if (!starts) return null;
    const performanceRate = (wins + seconds * 0.65 + thirds * 0.35) / starts;
    return { starts, wins, seconds, thirds, fourths, winRate: wins / starts, top3Rate: (wins + seconds + thirds) / starts, rawScore: clamp(4 + 6 * performanceRate) };
  }
  function parseBestTime(value) {
    const raw = String(value || "").trim();
    if (!raw) return null;
    const match = raw.match(/^(?:(?:良|稍|重|不良))?(\\d+):(\\d{1,2}(?:\\.\\d+)?)$/);
    if (!match) return null;
    const minutes = Number(match[1]), seconds = Number(match[2]);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) return null;
    return round(minutes * 60 + seconds);
  }
  function adjustedScore(stats) {
    if (!stats || !stats.starts) return null;
    const reliability = stats.starts / (stats.starts + 5);
    return round(5.5 + (stats.rawScore - 5.5) * reliability);
  }
  function popularityScore(rank, fieldSize) {
    const r = Number(rank), n = Number(fieldSize);
    if (!Number.isInteger(r) || !Number.isInteger(n) || n < 2 || r < 1 || r > n) return null;
    return round(10 - 9 * (r - 1) / (n - 1));
  }
  function getFactors(horse, fieldSize) {
    const performance = horse.performance || {};
    const factors = [];
    const add = (key, label, weight, stats, fallback) => {
      if (stats && stats.starts > 0) {
        const score = adjustedScore(stats);
        if (score !== null) {
          factors.push({ key, label, weight, value: score, starts: stats.starts, available: true });
          return;
        }
      }
      const value = Number(fallback);
      factors.push({ key, label, weight, value: Number.isFinite(value) && value >= 1 && value <= 10 ? value : 5.5, starts: null, available: false });
    };
    add("overall", "全成績・能力", 0.25, performance.overall, horse.ability);
    add("venue", "競馬場成績", 0.05, performance.venue, null);
    add("distance", "距離成績", 0.20, performance.distance, null);
    add("jockey", "騎手評価", 0.25, performance.jockey, horse.jockey);
    add("course", "距離・コース適性", 0.15, performance.course, horse.course);
    const popularity = popularityScore(horse.popularityRank, fieldSize);
    factors.push({ key: "popularity", label: "人気度", weight: 0.10, value: popularity === null ? 5.5 : popularity, starts: null, available: popularity !== null });
    return factors;
  }
  window.KeibaAI = {
    version: "3.0",
    weights: { overall: 0.25, venue: 0.05, distance: 0.20, jockey: 0.25, course: 0.15, popularity: 0.10 },
    parseRecord, parseBestTime, adjustedScore, popularityScore,
    predict: function (horses) {
      if (!Array.isArray(horses) || horses.length < 2) return [];
      const results = horses.map(horse => {
        const factors = getFactors(horse, horses.length);
        const score = factors.reduce((sum, factor) => sum + factor.value * factor.weight, 0);
        const startsUsed = factors.reduce((sum, factor) => sum + (factor.starts || 0), 0);
        const actualFactors = factors.filter(factor => factor.available).length;
        const breakdown = {};
        factors.forEach(factor => { breakdown[factor.label] = { score: round(factor.value), starts: factor.starts, weight: factor.weight, available: factor.available }; });
        return { ...horse, score: round(score), breakdown, factorsUsed: factors.map(factor => factor.label), dataCoverage: actualFactors, startsUsed, evaluation: actualFactors ? "指定配分で実績を評価。人気順位がない場合は人気度を中立値で補完" : "入力評価による暫定評価" };
      });
      results.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ja"));
      results.forEach((horse, index) => { horse.rank = index + 1; });
      return results;
    }
  };
})();
