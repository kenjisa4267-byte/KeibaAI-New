/* KEIBA AI V2.4 - sample-size adjusted performance scoring */
(function () {
  "use strict";

  const round = value => Math.round(value * 100) / 100;
  const clamp = value => Math.max(1, Math.min(10, value));

  function parseRecord(value) {
    const match = String(value || "").trim().match(/^(\d+)-(\d+)-(\d+)-(\d+)$/);
    if (!match) return null;
    const wins = Number(match[1]);
    const seconds = Number(match[2]);
    const thirds = Number(match[3]);
    const fourths = Number(match[4]);
    const starts = wins + seconds + thirds + fourths;
    if (!starts) return null;
    const performanceRate = (wins + seconds * 0.65 + thirds * 0.35) / starts;
    return {
      starts, wins, seconds, thirds, fourths,
      winRate: wins / starts,
      top3Rate: (wins + seconds + thirds) / starts,
      rawScore: clamp(4 + 6 * performanceRate)
    };
  }

  function adjustedScore(stats) {
    if (!stats || !stats.starts) return null;
    // Small samples are pulled toward a neutral score rather than treated as certain.
    const reliability = stats.starts / (stats.starts + 5);
    return round(5.5 + (stats.rawScore - 5.5) * reliability);
  }

  function getFactors(horse) {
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
      // 欠損項目を除外して残りの重みを増やすと、データの少ない馬が
      // 1項目の好成績だけで過大評価されるため、中立値5.5で固定補完する。
      factors.push({
        key, label, weight,
        value: Number.isFinite(value) && value >= 1 && value <= 10 ? value : 5.5,
        starts: null,
        available: false
      });
    };

    add("overall", "全成績", 0.40, performance.overall, horse.ability);
    add("venue", "競馬場成績", 0.20, performance.venue, null);
    add("distance", "距離成績", 0.20, performance.distance, null);
    add("jockey", "騎手成績", 0.20, performance.jockey, horse.jockey);

    return factors;
  }

  window.KeibaAI = {
    version: "2.5",
    predict: function (horses) {
      if (!Array.isArray(horses) || horses.length < 2) return [];
      const results = horses.map((horse, index) => {
        const factors = getFactors(horse);
        const totalWeight = 1;
        const score = totalWeight
          ? factors.reduce((sum, factor) => sum + factor.value * factor.weight, 0) / totalWeight
          : 5.5;
        const startsUsed = factors.reduce((sum, factor) => sum + (factor.starts || 0), 0);
        const actualFactors = factors.filter(factor => factor.available).length;
        const breakdown = {};
        factors.forEach(factor => {
          breakdown[factor.label] = {
            score: round(factor.value),
            starts: factor.starts
          };
        });
        return {
          ...horse,
          score: round(score),
          breakdown,
          factorsUsed: factors.map(factor => factor.label),
          dataCoverage: actualFactors,
          startsUsed,
          evaluation: actualFactors
            ? "実績データを出走回数で補正し、未取得項目は中立値で補完"
            : factors.length
              ? "入力評価による暫定評価"
              : "評価データ不足"
        };
      });
      results.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ja"));
      results.forEach((horse, index) => { horse.rank = index + 1; });
      return results;
    }
  };
})();
