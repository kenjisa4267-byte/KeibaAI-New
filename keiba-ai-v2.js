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
    const add = (key, label, weight, stats, fallback, available) => {
      if (stats && stats.starts > 0) {
        const score = adjustedScore(stats);
        if (score !== null) factors.push({ key, label, weight, value: score, starts: stats.starts });
        return;
      }
      if (available === false) return;
      const value = Number(fallback);
      if (Number.isFinite(value) && value >= 1 && value <= 10) {
        factors.push({ key, label, weight, value, starts: null });
      }
    };

    add("overall", "全成績", 0.40, performance.overall, horse.ability, horse.abilityDataAvailable);
    add("venue", "競馬場成績", 0.20, performance.venue, null, horse.courseDataAvailable);
    add("distance", "距離成績", 0.20, performance.distance, null, horse.distanceDataAvailable);
    add("jockey", "騎手成績", 0.20, performance.jockey, horse.jockey, horse.jockeyDataAvailable);

    // Older app records may only have one combined course score.
    if (!performance.venue && !performance.distance && horse.courseDataAvailable !== false) {
      const course = Number(horse.course);
      if (Number.isFinite(course) && course >= 1 && course <= 10) {
        factors.push({ key: "course", label: "距離・コース適性", weight: 0.40, value: course, starts: null });
      }
    }
    return factors;
  }

  window.KeibaAI = {
    version: "2.4",
    predict: function (horses) {
      if (!Array.isArray(horses) || horses.length < 2) return [];
      const results = horses.map((horse, index) => {
        const factors = getFactors(horse);
        const totalWeight = factors.reduce((sum, factor) => sum + factor.weight, 0);
        const score = totalWeight
          ? factors.reduce((sum, factor) => sum + factor.value * factor.weight, 0) / totalWeight
          : 5.5;
        const startsUsed = factors.reduce((sum, factor) => sum + (factor.starts || 0), 0);
        const actualFactors = factors.filter(factor => factor.starts !== null).length;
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
            ? "実績データを出走回数で補正した評価"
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
