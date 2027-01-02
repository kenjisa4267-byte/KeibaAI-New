const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const csvSource = fs.readFileSync("keiba-csv.js", "utf8");
const csvContext = { window: {}, TextDecoder };
vm.runInNewContext(csvSource, csvContext);
const api = csvContext.window.KeibaCSV;

assert.equal(api.version, "1.7");
assert.equal(typeof api.getConflictedRaceKeys, "function");
assert.equal(api.classify("202611_horselist.csv"), "horselist");
assert.equal(api.classify("202611_horselist_result.csv"), "result");
assert.equal(api.classify("202611_result-horselist.csv"), "result");
assert.equal(api.classify("202611_racelist.csv"), "racelist");
assert.equal(api.classify("202611_payback.csv"), "payback");
assert.equal(api.classify("unknown.csv"), "unknown");

const parsed = api.parseCSV('\uFEFF馬名,騎手名,備考\r\n"馬A","騎手,一","1行目\n2行目"\r\n');
assert.equal(parsed.length, 2);
assert.deepEqual(Array.from(parsed[1]), ["馬A", "騎手,一", "1行目\n2行目"]);
const records = api.toRecords("馬名,着順\n馬A,1\n馬B,2");
assert.equal(records.length, 2);
assert.equal(records[1]["着順"], "2");
assert.throws(() => api.parseCSV('"馬A"x,1'), /閉じ引用符の後/);
assert.throws(() => api.parseCSV('馬A,"未完了'), /引用符が閉じられていません/);
const csvConflicts = [];
const conflictRows = api.mergeRecords([
  {"競馬場":"門別","競走年月日":"20261111","レース番号":"1","馬番":"1","馬名":"馬A","騎手名":"騎手A"},
  {"競馬場":"門別","競走年月日":"20261111","レース番号":"1","馬番":"1","馬名":"馬A","騎手名":"騎手B"}
], "horselist", csvConflicts);
assert.equal(conflictRows.length, 1, "conflicting duplicate starter rows must not create duplicate horses");
assert.equal(csvConflicts.length, 1, "conflicting nonblank source values must be reported");
assert.deepEqual(Array.from(api.getConflictedRaceKeys(csvConflicts)), ["門別|20261111|1"]);
assert.equal(api.mergeRecords([
  {"競馬場":"門別","競走年月日":"","レース番号":"1","馬番":"1","馬名":"馬A"}
], "horselist", []).length, 0, "rows missing race identity must not be merged under partial keys");


(async () => {
  const makeFile = (name, content) => ({
    name,
    arrayBuffer: async () => new TextEncoder().encode(content).buffer
  });
  const imported = await api.importFiles([
    makeFile("202611_horselist.csv", "競馬場,競走年月日,レース番号,馬番,馬名,着順\n浦和,20261101,1,1,馬A,1"),
    makeFile("202611_horselist_result.csv", "競馬場,競走年月日,レース番号,馬番,馬名,着順\n浦和,20261101,1,2,馬B,2"),
    makeFile("202611_racelist.csv", "競馬場,競走年月日,レース番号\n浦和,20261101,1"),
    makeFile("202611_payback.csv", "競馬場,競走年月日,レース番号\n浦和,20261101,1")
  ]);
  assert.equal(imported.horses.length, 1);
  assert.equal(imported.resultHorses.length, 1);
  assert.equal(imported.resultHorses[0]["着順"], "2", "separate result CSV must be imported alongside base starters");
  assert.equal(imported.races.length, 1);
  assert.equal(imported.paybacks.length, 1);

  // Empty payout files are valid before results are published; distinct payout rows for one race must survive.
  const payoutHeader="競馬場,競走年月日,レース番号,馬複組番1,馬複払戻金（円）";
  const payoutRows=[
    "大井,20261101,1,1-2,350",
    "大井,20261101,1,1-3,520",
    "大井,20261101,1,1-2,350"
  ].join("\r\n");
  const payoutImport=await api.importFiles([
    makeFile("202611_payback.csv",payoutHeader+"\r\n"+payoutRows+"\r\n"),
    makeFile("202612_payback.csv",payoutHeader+"\r\n")
  ]);
  assert.equal(payoutImport.paybacks.length,2,"distinct payout combinations survive while exact duplicate payout rows collapse");
  assert.equal(payoutImport.counts.payback,3,"source payout count includes duplicate rows before deduplication");
  assert.equal(payoutImport.paybacks[0]["馬複払戻金（円）"],"350");
  assert.equal(payoutImport.paybacks[1]["馬複払戻金（円）"],"520");
  assert.equal(payoutImport.schemas.filter(x=>x.type==="payback").length,2,"header-only monthly payout CSV is accepted");
  const emptyImport=await api.importFiles([makeFile("202701_payback.csv",payoutHeader+"\r\n")]);
  assert.equal(emptyImport.paybacks.length,0,"header-only payout CSV produces an empty payout collection without throwing");
  console.log("PASS: payout import preserves distinct combinations, removes exact duplicates, and accepts empty monthly files.");

  const html = fs.readFileSync("index.html", "utf8");
  const helperStart = html.indexOf("const LOCAL_FLAT_VENUES=");
  const helperEnd = html.indexOf("async function importCSV()", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "venue helper block exists");
  const helper = html.slice(helperStart, helperEnd);
  const venueContext = { document: { getElementById: () => ({ value: "" }) }, setType: () => {} };
  vm.runInNewContext(helper, venueContext);
  assert.equal(vm.runInNewContext("venueType('帯広ば')", venueContext), "地方", "Ban'ei is included in the shared local-racing flow");
  assert.equal(vm.runInNewContext("venueType('門別')", venueContext), "地方");
  assert.equal(vm.runInNewContext("venueType('東京')", venueContext), "JRA");
  assert.equal(vm.runInNewContext("venueType('不明')", venueContext), null);
  assert.ok(html.includes('type==="JRA"||type==="地方"'), "race selector filters supported flat venues only");

  const selectorStart = html.indexOf("function selectRaceHorseRows(");
  const selectorEnd = html.indexOf("async function importNARCSV()", selectorStart);
  assert.ok(selectorStart >= 0 && selectorEnd > selectorStart, "race-specific horse row selector exists");
  const selectorSource = html.slice(selectorStart, selectorEnd);
  const selectorContext = {};
  vm.runInNewContext(selectorSource, selectorContext);
  const finishStart = html.indexOf("function parseFinishValue(value){");
  const finishEnd = html.indexOf("function isKnownNonFinisher(value){", finishStart);
  assert.ok(finishStart >= 0 && finishEnd > finishStart, "finish parser and status helpers exist");
  const finishParserOnlyContext = {};
  vm.runInNewContext(html.slice(finishStart, finishEnd), finishParserOnlyContext);
  assert.equal(vm.runInNewContext('parseFinishValue("1")', finishParserOnlyContext), 1);
  assert.equal(vm.runInNewContext('parseFinishValue("2着")', finishParserOnlyContext), 2);
  assert.equal(vm.runInNewContext('parseFinishValue("3位")', finishParserOnlyContext), 3);
  assert.equal(vm.runInNewContext('parseFinishValue("1.0")', finishParserOnlyContext), 1);
  assert.equal(vm.runInNewContext('parseFinishValue("1（同着）")', finishParserOnlyContext), 1);
  assert.equal(vm.runInNewContext('parseFinishValue("1（失格）")', finishParserOnlyContext), null);
  assert.equal(vm.runInNewContext('parseFinishValue("2 (取消)")', finishParserOnlyContext), null);
  assert.equal(vm.runInNewContext('parseFinishValue("失格")', finishParserOnlyContext), null);
  assert.equal(vm.runInNewContext('parseFinishValue("取消")', finishParserOnlyContext), null);
  assert.equal(vm.runInNewContext('parseFinishValue("0")', finishParserOnlyContext), null);
  assert.equal(vm.runInNewContext('parseFinishValue("1.5")', finishParserOnlyContext), null);
  assert.equal(vm.runInNewContext('getFinishStatus("競走除外")', finishParserOnlyContext), "withdrawn");
  assert.equal(vm.runInNewContext('getFinishStatus("競走中止")', finishParserOnlyContext), "non-finisher");
  assert.equal(vm.runInNewContext('getFinishStatus("失格")', finishParserOnlyContext), "non-finisher");
  assert.equal(vm.runInNewContext('getFinishStatus("同着")', finishParserOnlyContext), "unknown");
  const row = (race, name) => ({race, name});
  const matchesRace = x => x.race === "today";
  const mergeStart = html.indexOf("function mergeRaceHorseRows(");
  const mergeEnd = html.indexOf("function getAmbiguousRaceDates(", mergeStart);
  assert.ok(mergeStart >= 0 && mergeEnd > mergeStart, "partial result merge helper exists");
  const mergeContext = {};
  vm.runInNewContext(html.slice(mergeStart, mergeEnd), mergeContext);
  const sameRace = row => row.race === "today";
  const horseKey = row => row.number || row.name;
  const mergedPartial = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"馬A",finish:"1"}],
    [{race:"today",number:"1",name:"馬A",finish:""},{race:"today",number:"2",name:"馬B",finish:""}],
    sameRace,
    horseKey
  );
  assert.equal(mergedPartial.length, 2, "partial results must retain unmatched starters");
  assert.equal(mergedPartial.find(x => x.number === "1").finish, "1", "result fields override base rows");
  const mergedPreservingBase = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"馬A",jockey:"",finish:"1",weight:""}],
    [{race:"today",number:"1",name:"馬A",jockey:"騎手A",finish:"",weight:"56"}],
    sameRace,
    horseKey
  );
  assert.equal(mergedPreservingBase[0].jockey, "騎手A", "blank result cells must not erase base jockey");
  assert.equal(mergedPreservingBase[0].weight, "56", "blank result cells must not erase base weight");
  assert.equal(mergedPreservingBase[0].finish, "1", "nonblank result cells must override base values");
  assert.equal(mergedPartial.find(x => x.number === "2").finish, "", "missing result stays missing, not fabricated");
  const mergedWithExtra = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"馬A",finish:"1"},{race:"today",number:"3",name:"馬C",finish:"2"}],
    [{race:"today",number:"1",name:"馬A",finish:""},{race:"today",number:"2",name:"馬B",finish:""}],
    sameRace,
    horseKey
  );
  assert.deepEqual(Array.from(mergedWithExtra, x => x.number), ["1","2"], "result-only horses must not be added to the starter population");
  const staleBaseResults = mergeContext.mergeRaceHorseRows(
    [],
    [{race:"today",number:"1",name:"馬A",着順:"3",タイム:"1:24.0",着差:"1/2",上がり3F:"35.2"},{race:"today",number:"2",name:"馬B",finish:"2"}],
    sameRace,
    horseKey
  );
  for (const field of ["着順","タイム","着差","上がり3F"]) {
    assert.equal(staleBaseResults[0][field], "", "stale prior result field must be cleared: " + field);
  }
  assert.equal(staleBaseResults[1].finish, "2", "unrelated generic fields are preserved rather than silently rewritten");
  const mismatchedResultMerge = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"別の馬",finish:"1",time:"1:22.0"}],
    [{race:"today",number:"1",name:"馬A",finish:"",time:""}],
    sameRace,
    horseKey
  );
  assert.equal(mismatchedResultMerge[0].finish, "", "a result with a different horse name must not be merged by number alone");
  assert.equal(mismatchedResultMerge[0].time, "", "mismatched result time must not leak into the starter");

  const identityStart = html.indexOf("function hasRaceHorseIdentityMismatch(");
  const identityEnd = html.indexOf("function getAmbiguousRaceDates(", identityStart);
  assert.ok(identityStart >= 0 && identityEnd > identityStart, "horse identity mismatch helper exists");
  const identityContext = {};
  vm.runInNewContext(html.slice(identityStart, identityEnd), identityContext);
  const identityKey = x => x.number;
  const identityName = x => x.name;
  const todayRace = x => x.race === "today";
  assert.equal(identityContext.hasRaceHorseIdentityMismatch(
    [{race:"today",number:"1",name:"馬A"}],
    [{race:"today",number:"1",name:"馬A"},{race:"today",number:"2",name:"馬B"}],
    todayRace,identityKey,identityName
  ), false, "matching horse number and name are accepted");
  assert.equal(identityContext.hasRaceHorseIdentityMismatch(
    [{race:"today",number:"1",name:"ﾏﾘﾝ  ｽﾀｰ"}],
    [{race:"today",number:"1",name:"マリンスター"}],
    todayRace,identityKey,identityName
  ), false, "NFKC and whitespace normalization preserve equivalent horse names");
  assert.equal(identityContext.hasRaceHorseIdentityMismatch(
    [{race:"today",number:"1",name:"別の馬"}],
    [{race:"today",number:"1",name:"馬A"},{race:"today",number:"2",name:"馬B"}],
    todayRace,identityKey,identityName
  ), true, "same horse number with a different name is rejected");
  assert.equal(identityContext.hasRaceHorseIdentityMismatch(
    [{race:"today",number:"1",name:"馬A"},{race:"today",number:"1",name:"別の馬"}],
    [{race:"today",number:"1",name:"馬A"}],
    todayRace,identityKey,identityName
  ), true, "conflicting duplicate result identities are rejected");
  assert.equal(identityContext.hasRaceHorseIdentityMismatch(
    [{race:"other",number:"1",name:"別の馬"}],
    [{race:"today",number:"1",name:"馬A"}],
    todayRace,identityKey,identityName
  ), false, "results from another race do not block prediction");
  assert.ok(html.includes("馬番・馬名不一致による除外"), "batch summary reports identity mismatch exclusions");

  const dateHelperStart = html.indexOf("function getAmbiguousRaceDates(");
  const dateHelperEnd = html.indexOf("async function importNARCSV()", dateHelperStart);
  assert.ok(dateHelperStart >= 0 && dateHelperEnd > dateHelperStart, "ambiguous race-date guard exists");
  const dateHelperContext = {};
  vm.runInNewContext(html.slice(dateHelperStart, dateHelperEnd), dateHelperContext);
  const dateRows = [{date:"20261128"},{date:"20261205"},{date:"20261128"}];
  assert.deepEqual(Array.from(dateHelperContext.getAmbiguousRaceDates(dateRows, "", row => row.date)), ["20261128","20261205"]);
  assert.deepEqual(Array.from(dateHelperContext.getAmbiguousRaceDates(dateRows, "20261128", row => row.date)), []);
  assert.ok(html.includes("開催日を入力するか、レース情報CSVの一覧から対象レースを選択してください。"), "ambiguous dates require explicit selection");

  const fallbackRows = selectorContext.selectRaceHorseRows(
    [row("yesterday", "過去結果")],
    [row("today", "当日出走馬")],
    matchesRace
  );
  assert.deepEqual(Array.from(fallbackRows, x => x.name), ["当日出走馬"]);
  const preferredRows = selectorContext.selectRaceHorseRows(
    [row("today", "確定結果")],
    [row("today", "出走予定")],
    matchesRace
  );
  assert.deepEqual(Array.from(preferredRows, x => x.name), ["確定結果"]);

  const finishHelperStart = html.indexOf("function hasCompleteFinishData(");
  const finishHelperEnd = html.indexOf("function predict()", finishHelperStart);
  assert.ok(finishHelperStart >= 0 && finishHelperEnd > finishHelperStart, "full-field result validation helpers exist");
  const finishRankStatusTestVm_20270101 = {};
  vm.runInNewContext(html.slice(finishHelperStart, finishHelperEnd), finishRankStatusTestVm_20270101);
  const fullField = [
    {name:"馬A",predictedRank:1,finish:2},
    {name:"馬B",predictedRank:2,finish:1},
    {name:"馬C",predictedRank:3,finish:null},
    {name:"馬D",predictedRank:4,finish:3}
  ];
  assert.equal(finishRankStatusTestVm_20270101.hasCompleteFinishData(fullField), false, "partial finish data must not qualify as a complete race");
  const finishedOnly = finishRankStatusTestVm_20270101.getFinishedPredictionRows(fullField);
  assert.deepEqual(Array.from(finishedOnly, h => h.predictedRank), [1,2,4], "finished horses retain their original full-field AI ranks");
  assert.equal(finishRankStatusTestVm_20270101.hasCompleteFinishData(fullField.filter(h => h.finish !== null)), true);
  assert.ok(html.includes("検証履歴には保存していません。"), "partial results are excluded from validation history");

  const historyStart = html.indexOf("function canonicalRaceHistoryKey(");
  const historyEnd = html.indexOf("function renderRaceHistory(", historyStart);
  assert.ok(historyStart >= 0 && historyEnd > historyStart, "race history saver exists");
  const historySource = html.slice(historyStart, historyEnd);
  const historyStore = { value: JSON.stringify([
    {key:"JRA|東京|20261128|11", label:"legacy duplicate"},
    {key:"東京|20261128|11", label:"older record"}
  ]) };
  const historyContext = {
    document: { getElementById: id => ({value: id==="place"?"東京":id==="race"?"11":"20261128"}) },
    localStorage: {
      getItem: () => historyStore.value,
      setItem: (_key, value) => { historyStore.value = value; }
    },
    KEIBA_HISTORY_KEY: "keibaAI.raceHistory.v1",
    raceType: "JRA",
    raceContext: {},
    syncRaceTypeWithVenue: () => {},
    renderRaceHistory: rows => "history:" + rows.length
  };
  vm.runInNewContext(historySource, historyContext);
  const historyPrediction = [{name:"馬A",predictedRank:1,finish:1,score:9,number:1}];
  const historyActual = [{name:"馬A",predictedRank:1,finish:1,score:9,number:1}];
  vm.runInNewContext("saveRaceHistoryAndRender(historyPrediction,historyActual)", {...historyContext, historyPrediction, historyActual});
  let savedHistory = JSON.parse(historyStore.value);
  assert.equal(savedHistory.length, 1, "legacy and current keys for one race collapse into one record");
  assert.equal(savedHistory[0].key, "東京|20261128|11");
  assert.equal(savedHistory[0].winnerHit, true);
  const revisedPrediction = [{name:"馬B",predictedRank:1,finish:1,score:9.5,number:2}];
  const revisedActual = [{name:"馬B",predictedRank:1,finish:1,score:9.5,number:2}];
  vm.runInNewContext("saveRaceHistoryAndRender(historyPrediction,historyActual)", {...historyContext, historyPrediction:revisedPrediction, historyActual:revisedActual});
  savedHistory = JSON.parse(historyStore.value);
  assert.equal(savedHistory.length, 1, "re-saving the same race replaces rather than duplicates it");
  assert.equal(savedHistory[0].horseDetails[0].name, "馬B", "re-saving stores the latest result");
  console.log("PASS: same-race history replacement and legacy-key deduplication.");


  const escapeStart = html.indexOf("function escapeHTML(value){");
  const escapeEnd = html.indexOf("function saveDraft(){", escapeStart);
  assert.ok(escapeStart >= 0 && escapeEnd > escapeStart, "HTML escaping helper exists");
  const escapeContext = {};
  vm.runInNewContext(html.slice(escapeStart, escapeEnd), escapeContext);
  assert.equal(
    vm.runInNewContext('escapeHTML("<img src=x onerror=alert(1)>")', escapeContext),
    "&lt;img src=x onerror=alert(1)&gt;",
    "untrusted text is escaped before insertion into HTML"
  );
  assert.ok(html.includes('escapeHTML(h.name)'), "horse names are escaped in result tables");
  assert.ok(html.includes('escapeHTML(x.place)'), "CSV venue names are escaped in race selector options");

  const inlineScripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(match => !/\bsrc\s*=/.test(match[1]))
    .map(match => match[2])
    .filter(source => source.trim());
  inlineScripts.forEach((source, index) => new vm.Script(source, { filename: "index.inline." + index + ".js" }));
  new vm.Script(fs.readFileSync("keiba-ai-v2.js", "utf8"), { filename: "keiba-ai-v2.js" });


  const engineContext = { window: {} };
  vm.runInNewContext(fs.readFileSync("keiba-ai-v2.js", "utf8"), engineContext);
  const engine = engineContext.window.KeibaAI;
  assert.deepEqual(
    Object.values(engine.weights).reduce((sum, weight) => sum + weight, 0),
    1,
    "prediction weights must sum to 100%"
  );
  assert.equal(
    JSON.stringify(engine.weights),
    JSON.stringify({ overall:0.25, venue:0.05, distance:0.20, jockey:0.25, course:0.15, popularity:0.10 }),
    "the established prediction allocation must remain unchanged"
  );
  assert.equal(engine.popularityScore(1, 10), 10);
  assert.equal(engine.popularityScore(10, 10), 1);
  assert.equal(engine.popularityScore(0, 10), null);
  const engineRanking = engine.predict([
    {name:"人気上位", ability:5, course:5, jockey:5, popularityRank:1},
    {name:"人気下位", ability:5, course:5, jockey:5, popularityRank:2}
  ]);
  assert.equal(engineRanking.length, 2);
  assert.equal(engineRanking[0].name, "人気上位", "valid popularity rank participates in the configured score");
  assert.equal(engineRanking[0].dataCoverage, 1, "popularity is counted as one available input when present");
  const neutralRanking = engine.predict([
    {name:"馬A", ability:5, course:5, jockey:5},
    {name:"馬B", ability:5, course:5, jockey:5}
  ]);
  assert.equal(neutralRanking.length, 2);
  assert.equal(neutralRanking[0].dataCoverage, 0, "missing records and popularity must be marked as no actual data coverage");
  assert.equal(engine.predict([{name:"単独馬"}]).length, 0, "prediction requires at least two horses");
  console.log("PASS: prediction engine weights, popularity bounds, missing-data handling, and minimum field size.");

  const snapshotStart = html.indexOf("function canonicalRaceHistoryKey(");
  const snapshotEnd = html.indexOf("function renderPredictionHistory(", snapshotStart);
  assert.ok(snapshotStart >= 0 && snapshotEnd > snapshotStart, "prediction snapshot saver exists");
  const snapshotSource = html.slice(snapshotStart, snapshotEnd);
  const snapshotStore = { value: "[]" };
  const snapshotInputs = { place: "名古屋", race: "1", date: "20261225" };
  const snapshotContext = {
    document: { getElementById: id => ({ value: id === "place" ? snapshotInputs.place : id === "race" ? snapshotInputs.race : snapshotInputs.date }) },
    localStorage: { getItem: () => snapshotStore.value, setItem: (_key, value) => { snapshotStore.value = value; } },
    raceType: "地方", raceContext: {}, KEIBA_PREDICTION_KEY: "keibaAI.predictionHistory.v1", renderPredictionHistory: () => {}
  };
  vm.runInNewContext(snapshotSource, snapshotContext);
  snapshotContext.savePredictionSnapshot([{name:"発走前の馬",number:1,score:9,predictedRank:1,finish:1,actualFinish:1,finishStatus:"finished",time:"1:23.4",着順:1,着差:"クビ",上がり3F:"34.5",resultSource:"horselist_result"}]);
  snapshotContext.savePredictionSnapshot([{name:"結果後に変わった馬",number:2,score:10,predictedRank:1}]);
  let immutableSnapshot = JSON.parse(snapshotStore.value);
  assert.equal(immutableSnapshot.length, 1, "same race keeps one prediction snapshot");
  assert.equal(immutableSnapshot[0].horses[0].name, "発走前の馬", "later prediction cannot overwrite the original pre-race snapshot");
  assert.equal(Object.hasOwn(immutableSnapshot[0].horses[0], "finish"), false, "pre-race snapshots must not store confirmed finish positions");
  assert.equal(Object.hasOwn(immutableSnapshot[0].horses[0], "actualFinish"), false, "pre-race snapshots must not store post-race actual finish fields");
  for (const field of ["finishStatus","time","着順","着差","上がり3F","resultSource"]) {
    assert.equal(Object.hasOwn(immutableSnapshot[0].horses[0], field), false, "pre-race snapshots must exclude result field: " + field);
  }
  snapshotInputs.date = "20261226";
  snapshotContext.savePredictionSnapshot([{name:"翌日の別レース",number:3,score:8,predictedRank:1}]);
  immutableSnapshot = JSON.parse(snapshotStore.value);
  assert.equal(immutableSnapshot.length, 2, "same venue and race number on a different date keeps a separate snapshot");
  assert.equal(immutableSnapshot[1].horses[0].name, "翌日の別レース");
  console.log("PASS: original pre-race snapshots are immutable and separate dates remain distinct.");

  const recordStart = html.indexOf("const recordScore=(record)=>{");
  const recordEnd = html.indexOf("const weightedRecord=(a,b)=>{", recordStart);
  assert.ok(recordStart >= 0 && recordEnd > recordStart, "pre-race record scorer exists");
  const recordSource = html.slice(recordStart, recordEnd);
  const recordContext = {};
  const recordStats = vm.runInNewContext(recordSource + String.fromCharCode(10) + "recordScore('1-3-5-2')", recordContext);
  assert.equal(recordStats.starts, 11);
  assert.equal(recordStats.stats.wins, 1);
  assert.equal(recordStats.stats.seconds, 3);
  assert.equal(recordStats.stats.thirds, 5);

  const payoutStart = html.indexOf("function getCurrentRacePaybacks(){");
  const payoutEnd = html.indexOf("function predict(){", payoutStart);
  assert.ok(payoutStart >= 0 && payoutEnd > payoutStart, "race-specific payout matching and calculator exist");
  const payoutSource = html.slice(payoutStart, payoutEnd);
  const payoutContext = {
    document: { getElementById: id => ({ value: id === "place" ? "水沢" : id === "race" ? "3" : "20261101" }) },
    racePaybacks: [
      {
        "競馬場":"水沢","競走年月日":"20261101","レース番号":"3",
        "馬複組番1":1,"馬複組番2":2,"馬複払戻金（円）":500,
        "ワイド組番1馬番1":1,"ワイド組番1馬番2":2,"ワイド払戻金1（円）":300
      },
      {
        "競馬場":"水沢","競走年月日":"20261101","レース番号":"3",
        "馬複組番1":1,"馬複組番2":3,"馬複払戻金（円）":700,
        "ワイド組番1馬番1":1,"ワイド組番1馬番2":3,"ワイド払戻金1（円）":400
      }
    ],
    raceContext: { place:"水沢", race:"3", date:"20261101" }
  };
  vm.runInNewContext(payoutSource, payoutContext);
  const payoutHtml = vm.runInNewContext("buildPairReturnSummary([{predictedRank:1,number:1},{predictedRank:2,number:2},{predictedRank:3,number:3}])", payoutContext);
  assert.ok(payoutHtml.includes("1,200円"), "quinella payouts aggregate across distinct payout rows");
  assert.ok(payoutHtml.includes("600.0%"), "quinella return rate uses the two-ticket stake");
  assert.ok(payoutHtml.includes("700円"), "wide payouts aggregate across distinct payout rows");
  assert.ok(payoutHtml.includes("350.0%"), "wide return rate uses the two-ticket stake");
  payoutContext.document.getElementById = id => ({ value: id === "place" ? "浦和" : id === "race" ? "3" : "20261101" });
  assert.equal(vm.runInNewContext("getCurrentRacePaybacks()", payoutContext), null, "payout rows from another venue must not leak into the selected race");
  payoutContext.document.getElementById = id => ({ value: id === "place" ? "水沢" : id === "race" ? "4" : "20261101" });
  assert.equal(vm.runInNewContext("getCurrentRacePaybacks()", payoutContext), null, "payout rows from another race at the same venue and date must not leak");
  payoutContext.document.getElementById = id => ({ value: id === "place" ? "水沢" : id === "race" ? "3" : "20261201" });
  assert.equal(vm.runInNewContext("getCurrentRacePaybacks()", payoutContext), null, "payout rows from another date at the same venue and race number must not leak");
  const backupStart = html.indexOf("function normalizeBackupPayload(data){");
  const backupEnd = html.indexOf("function importAppBackup(){", backupStart);
  assert.ok(backupStart >= 0 && backupEnd > backupStart, "backup validator exists");
  const backupContext = {};
  const sortBackupStart = html.indexOf("function sortBackupHistory(");
  const sortBackupEnd = html.indexOf("function mergeBackupHistory(", sortBackupStart);
  assert.ok(sortBackupStart >= 0 && sortBackupEnd > sortBackupStart, "backup history sorting helper exists");
  vm.runInNewContext(html.slice(sortBackupStart, sortBackupEnd), backupContext);
  const mergeBackupStart = html.indexOf("function mergeBackupHistory(");
  const mergeBackupEnd = html.indexOf("function normalizeBackupPayload(", mergeBackupStart);
  assert.ok(mergeBackupStart >= 0 && mergeBackupEnd > mergeBackupStart, "backup merge helpers exist");
  vm.runInNewContext(html.slice(mergeBackupStart, mergeBackupEnd), backupContext);
  vm.runInNewContext(html.slice(backupStart, backupEnd), backupContext);
  const validBackup = {
    format:"KEIBA_AI_BACKUP", version:1,
    draft:{horses:[{name:"馬A",ability:7}],raceType:"JRA",place:"東京",race:"11",raceDate:"20261128",raceContext:null},
    predictions:[{key:"東京|20261128|11",label:"JRA 東京 11R",savedAt:"2026-11-28T10:00:00.000Z",horses:[{name:"馬A",breakdown:{}}]}],
    validations:[{key:"東京|20261128|11",label:"JRA 東京 11R",savedAt:"2026-11-28T10:00:00.000Z",winnerHit:true,top3Hits:3,rankError:0.5,horseDetails:[{name:"馬A",breakdown:{}}]}]
  };
  const normalizedBackup = backupContext.normalizeBackupPayload(validBackup);
  assert.equal(normalizedBackup.predictions.length, 1, "valid prediction history is accepted");
  assert.equal(normalizedBackup.validations.length, 1, "valid validation history is accepted");
  assert.throws(() => backupContext.normalizeBackupPayload({...validBackup,predictions:[{key:"bad",label:"bad",savedAt:"not-a-date",horses:[]}]}), /予想履歴に不正なデータ/);
  assert.throws(() => backupContext.normalizeBackupPayload({...validBackup,draft:{horses:[{name:""}]}}), /保存中のレースデータ/);
  assert.throws(() => backupContext.normalizeBackupPayload({...validBackup,validations:[{key:"bad"}]}), /検証履歴に不正なデータ/);
  const oversizedBackup = {...validBackup,predictions:Array.from({length:101},(_,i)=>({...validBackup.predictions[0],key:"k"+i}))};
  assert.equal(backupContext.normalizeBackupPayload(oversizedBackup).predictions.length, 100, "restored history is capped at 100 records");

  // Exercise the actual restore handler with isolated browser/storage mocks.
  const restoreStart = html.indexOf("function importAppBackup(){");
  const restoreEnd = html.indexOf("const KEIBA_PREDICTION_KEY", restoreStart);
  assert.ok(restoreStart >= 0 && restoreEnd > restoreStart, "backup restore handler exists");
  const storage = new Map([
    ["keibaAI.predictionHistory.v1", JSON.stringify([
      {...validBackup.predictions[0],label:"既存の新しい予想",savedAt:"2026-11-29T10:00:00.000Z"},
      {...validBackup.predictions[0],key:"既存|別レース",label:"残す既存予想"}
    ])],
    ["keibaAI.raceHistory.v1", JSON.stringify([])],
    ["keibaAI.draft.v1", JSON.stringify({...validBackup.draft,updatedAt:"2026-11-29T10:00:00.000Z",place:"既存レース"})]
  ]);
  const restoreAlerts = [];
  let reloadCount = 0;
  const restoreContext = {
    document:{getElementById:()=>({files:[{size:100}]})},
    localStorage:{
      getItem:key=>storage.has(key)?storage.get(key):null,
      setItem:(key,value)=>storage.set(key,value),
      removeItem:key=>storage.delete(key)
    },
    FileReader:class {
      readAsText(){this.result=JSON.stringify(validBackup);this.onload();}
    },
    normalizeBackupPayload:backupContext.normalizeBackupPayload,
    mergeBackupHistory:backupContext.mergeBackupHistory,
    mergeBackupDraft:backupContext.mergeBackupDraft,
    confirm:()=>true,
    alert:message=>restoreAlerts.push(message),
    restoreDraft:()=>{},
    renderPredictionHistory:()=>{},
    location:{reload:()=>{reloadCount++;}}
  };
  vm.runInNewContext(html.slice(restoreStart,restoreEnd),restoreContext);
  vm.runInNewContext("importAppBackup()",restoreContext);
  const restoredPredictions=JSON.parse(storage.get("keibaAI.predictionHistory.v1"));
  assert.equal(restoredPredictions.length,2,"restore merges unique incoming predictions without deleting existing records");
  assert.equal(restoredPredictions.find(x=>x.key===validBackup.predictions[0].key).label,"既存の新しい予想","newer existing same-race prediction wins over older backup data");
  assert.equal(JSON.parse(storage.get("keibaAI.raceHistory.v1")).length,1,"restore imports validation history");
  assert.equal(JSON.parse(storage.get("keibaAI.draft.v1")).place,"既存レース","older backup draft does not overwrite newer existing draft");
  assert.equal(reloadCount,1,"successful restore reloads the app after saving");
  assert.ok(restoreAlerts.some(message=>message.includes("バックアップを復元しました")),"successful restore confirms completion");

  const brokenStorage = new Map([
    ["keibaAI.predictionHistory.v1","{broken json"],
    ["keibaAI.raceHistory.v1","[]"]
  ]);
  const brokenAlerts=[];
  const brokenContext={...restoreContext,
    localStorage:{
      getItem:key=>brokenStorage.has(key)?brokenStorage.get(key):null,
      setItem:(key,value)=>brokenStorage.set(key,value),
      removeItem:key=>brokenStorage.delete(key)
    },
    alert:message=>brokenAlerts.push(message),
    location:{reload:()=>{throw new Error("must not reload after failed restore");}}
  };
  vm.runInNewContext(html.slice(restoreStart,restoreEnd),brokenContext);
  vm.runInNewContext("importAppBackup()",brokenContext);
  assert.equal(brokenStorage.get("keibaAI.predictionHistory.v1"),"{broken json","failed restore leaves corrupt existing storage untouched for manual recovery");
  assert.ok(brokenAlerts.some(message=>message.includes("現在の履歴データが壊れている")),"failed restore explains why it stopped");

  const rollbackStorage = new Map([
    ["keibaAI.predictionHistory.v1", JSON.stringify([{...validBackup.predictions[0],key:"before|prediction",label:"復元前の予想"}])],
    ["keibaAI.raceHistory.v1", JSON.stringify([{...validBackup.validations[0],key:"before|validation",label:"復元前の検証"}])],
    ["keibaAI.draft.v1", JSON.stringify({...validBackup.draft,place:"復元前の入力"})]
  ]);
  let failValidationWriteOnce=true;
  const rollbackAlerts=[];
  let rollbackReloads=0;
  const rollbackContext={...restoreContext,
    localStorage:{
      getItem:key=>rollbackStorage.has(key)?rollbackStorage.get(key):null,
      setItem:(key,value)=>{
        if(key==="keibaAI.raceHistory.v1"&&failValidationWriteOnce){failValidationWriteOnce=false;throw new Error("simulated quota error");}
        rollbackStorage.set(key,value);
      },
      removeItem:key=>rollbackStorage.delete(key)
    },
    alert:message=>rollbackAlerts.push(message),
    location:{reload:()=>{rollbackReloads++;}}
  };
  vm.runInNewContext(html.slice(restoreStart,restoreEnd),rollbackContext);
  vm.runInNewContext("importAppBackup()",rollbackContext);
  assert.equal(JSON.parse(rollbackStorage.get("keibaAI.predictionHistory.v1"))[0].key,"before|prediction","partial restore failure rolls prediction history back");
  assert.equal(JSON.parse(rollbackStorage.get("keibaAI.raceHistory.v1"))[0].key,"before|validation","partial restore failure restores validation history");
  assert.equal(JSON.parse(rollbackStorage.get("keibaAI.draft.v1")).place,"復元前の入力","partial restore failure restores the current draft");
  assert.equal(rollbackReloads,0,"failed partial restore does not reload the app");
  assert.ok(rollbackAlerts.some(message=>message.includes("保存容量不足などで復元できませんでした")),"partial restore failure reports the storage error");
  console.log("PASS: backup restore rolls back all prior values after a simulated storage write failure.");

  console.log("PASS: actual backup restore merges safely, protects newer data, and stops on corrupt existing storage.");


  assert.ok(html.includes("function invalidatePredictionResult("), "stale prediction output invalidation helper exists");
  assert.ok(html.includes('.history-table th:nth-child(3),.history-table td:nth-child(3){width:36%;white-space:nowrap}'), "saved prediction history keeps first-place horse names on one line with wider column");
  assert.ok(html.includes("horses.splice(index,1);\n  invalidatePredictionResult();"), "removing a horse invalidates the displayed prediction");
  assert.ok(html.includes("horses.push(h);\ninvalidatePredictionResult();"), "adding a horse invalidates the displayed prediction");
  assert.ok(html.includes("racePaybacks=[];raceContext=null;invalidatePredictionResult();saveDraft();"), "editing race details invalidates the displayed prediction");
  assert.ok(html.includes('id="resultFile"'), "optional separate result CSV input exists");
  assert.ok(html.includes("const files=[...horseFiles,...raceFiles,...resultFiles,...paybackFiles]"), "all selected CSV files are included in import");
  assert.ok(html.includes("horselistまたはhorselist_result"));
  assert.ok(html.includes("buildPairReturnSummary"));
  assert.ok(html.includes('x.raceName||"","","","",h.gate'), "horse export rows must align with the CSV header columns");

  // Execute the real validation CSV exporter and verify every emitted row has the header's 31 columns.
  const exportStart = html.indexOf("function exportRaceHistory()");
  const exportEnd = html.indexOf("function getCurrentRacePaybacks()", exportStart);
  assert.ok(exportStart >= 0 && exportEnd > exportStart, "validation CSV exporter exists");
  let exportedBlob = null;
  const exportContext = {
    KEIBA_HISTORY_KEY:"keibaAI.raceHistory.v1",
    localStorage:{getItem:()=>JSON.stringify([{
      key:"東京|20261128|11",label:"JRA 東京 11R",savedAt:"2026-11-28T10:00:00.000Z",
      count:2,finishedCount:2,actualTop3Count:2,distance:"2400",weather:"晴",track:"良",
      raceName:"テスト杯",winnerHit:true,top3Hits:2,rankError:0.5,resultSource:"horselist_full",
      horseDetails:[{
        gate:1,number:1,name:"馬A",jockeyName:"騎手A",carriedWeight:56,
        predictedRank:1,actualFinish:1,rankDifference:0,score:9.1,
        breakdown:{
          "全成績・能力":{score:8.1},"競馬場成績":{score:7.2},
          "距離成績":{score:8.3},"騎手評価":{score:7.4},
          "距離・コース適性":{score:8.5},"人気度":{score:6.6}
        },dataCoverage:5,startsUsed:4
      }]
    }])},
    Blob:class {constructor(parts){this.parts=parts;exportedBlob=this;}},
    URL:{createObjectURL:()=> "blob:test",revokeObjectURL:()=>{}},
    document:{body:{appendChild:()=>{}},createElement:()=>({click:()=>{},remove:()=>{}})},
    setTimeout:()=>{},alert:message=>{throw new Error(message)}
  };
  vm.runInNewContext(html.slice(exportStart,exportEnd),exportContext);
  vm.runInNewContext("exportRaceHistory()",exportContext);
  assert.ok(exportedBlob,"validation exporter creates a CSV blob");
  const exportedText=exportedBlob.parts.join("");
  const exportedRows=api.parseCSV(exportedText.replace(/^\\uFEFF/,""));
  assert.equal(exportedRows.length,3,"CSV contains one header, one race summary, and one horse row");
  assert.equal(exportedRows[0].length,31,"CSV header has 31 columns");
  assert.ok(exportedRows.every(row=>row.length===31),"every validation CSV row has exactly 31 columns");
  assert.equal(exportedRows[2][26],"8.5","distance/course aptitude score is exported in its dedicated column");
  assert.equal(exportedRows[2][27],"6.6","popularity score is exported in its dedicated column");
  assert.equal(exportedRows[2][28],"5","data coverage remains in its correct column");
  console.log("PASS: validation CSV exporter emits consistent 31-column rows and all six factor values.");

  assert.ok(!html.includes("finish===1) w=Math.max(0,w-1)"), "current result must not be subtracted from pre-race records");
  console.log("PASS: CSV parsing/import, result-file classification, Ban'ei inclusion, venue classification, and JavaScript syntax.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

(async()=>{
  const makeCsvFile=(name,body)=>({name,arrayBuffer:async()=>new TextEncoder().encode(body).buffer});
  const horseHeader="競馬場,競走年月日,レース番号,馬番,馬名,着順";
  const raceHeader="競馬場,競走年月日,レース番号,レース名";
  const starterA=makeCsvFile("202610_horselist.csv",horseHeader+"\n大井,20261001,1,1,馬A,\n");
  const starterB=makeCsvFile("202611_horselist.csv",horseHeader+"\n大井,20261101,1,2,馬B,\n");
  const raceA=makeCsvFile("202610_racelist.csv",raceHeader+"\n大井,20261001,1,秋風特別\n");
  const raceB=makeCsvFile("202611_racelist.csv",raceHeader+"\n大井,20261101,1,初冬特別\n");
  const imported=await api.importFiles([starterA,starterB,starterA,raceA,raceB]);
  assert.equal(imported.horses.length,2,"multiple monthly starter files combine and duplicate horse rows collapse");
  assert.equal(imported.races.length,2,"multiple monthly race files combine");
  assert.equal(imported.counts.horselist,3,"counts retain source row total before deduplication");
  assert.deepEqual(Array.from(imported.horses,row=>row["馬名"]),["馬A","馬B"]);
  console.log("PASS: multiple monthly CSV aggregation and duplicate-row handling.");
})().catch(error=>{console.error(error);process.exitCode=1;});
