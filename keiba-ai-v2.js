/* KEIBA AI V2.3 - data-aware scoring */
(function () {
  "use strict";

  const clamp = value => Math.max(1, Math.min(10, value));
  const round = value => Math.round(value * 100) / 100;

  function getFactor(horse, key, fallback, availableKey, weight) {
    if (availableKey && horse[availableKey] === false) return null;

    let raw;
    if (key === "recentRuns" && Array.isArray(horse.recentRuns) && horse.recentRuns.length) {
      const runs = horse.recentRuns.map(Number).filter(v => Number.isFinite(v) && v >= 1 && v <= 10);
      if (runs.length) raw = runs.reduce((sum, value) => sum + value, 0) / runs.length;
    }
    if (raw === undefined) raw = horse[key];
    if (raw === undefined && fallback) raw = horse[fallback];

    const value = Number(raw);
    if (!Number.isFinite(value) || value < 1 || value > 10) return null;
    return { value, weight, key };
  }

  window.KeibaAI = {
    version: "2.3",

    predict: function (horses) {
      if (!Array.isArray(horses) || horses.length < 2) return [];

      const results = horses.map((horse, index) => {
        const factors = [
          getFactor(horse, "recentRuns", "recent", "abilityDataAvailable", 0.45),
          getFactor(horse, "course", null, "courseDataAvailable", 0.30),
          getFactor(horse, "jockey", null, "jockeyDataAvailable", 0.25),
          getFactor(horse, "style", "pace", "paceDataAvailable", 0.15)
        ].filter(Boolean);

        const weightTotal = factors.reduce((sum, factor) => sum + factor.weight, 0);
        const score = weightTotal
          ? factors.reduce((sum, factor) => sum + factor.value * factor.weight, 0) / weightTotal
          : 5;

        const breakdown = {};
        factors.forEach(factor => { breakdown[factor.key] = round(factor.value); });

        return {
          ...horse,
          score: round(score),
          breakdown,
          factorsUsed: factors.map(factor => factor.key),
          dataCoverage: factors.length,
          originalIndex: index,
          evaluation: factors.length >= 3 ? "複数の競走成績を反映した暫定評価" :
            factors.length ? "取得できた競走成績のみを反映した暫定評価" : "データ不足の仮評価"
        };
      });

      results.sort((a, b) => b.score - a.score || a.originalIndex - b.originalIndex);
      results.forEach((horse, index) => { horse.rank = index + 1; });
      return results;
    }
  };
})();
