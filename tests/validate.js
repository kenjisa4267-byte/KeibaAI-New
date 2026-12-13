const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const csvSource = fs.readFileSync("keiba-csv.js", "utf8");
const csvContext = { window: {}, TextDecoder };
vm.runInNewContext(csvSource, csvContext);
const api = csvContext.window.KeibaCSV;

assert.equal(api.version, "1.5");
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

(async () => {
  const makeFile = (name, content) => ({
    name,
    arrayBuffer: async () => Buffer.from(content, "utf8")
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
  assert.equal(imported.schemas.length, 4, "import retains a header schema for every selected source file");
  assert.deepEqual(Array.from(imported.schemas[0].headers), ["競馬場","競走年月日","レース番号","馬番","馬名","着順"]);
  assert.equal(imported.schemas[1].type, "result");
  const conflicting = await api.importFiles([
    makeFile("202611_horselist_result.csv", "競馬場,競走年月日,レース番号,馬番,馬名,着順\n浦和,20261101,1,1,馬A,1"),
    makeFile("202612_horselist_result.csv", "競馬場,競走年月日,レース番号,馬番,馬名,着順\n浦和,20261101,1,1,馬A,2")
  ]);
  assert.equal(conflicting.conflicts.length, 1, "conflicting duplicate finish positions are detected");
  assert.equal(conflicting.conflicts[0].key, "浦和|20261101|1|1");


  const html = fs.readFileSync("index.html", "utf8");
  assert.match(html, /async function batchValidateCSVs\(\)/, "batch CSV validation must be async because it awaits file import");
  const finishStart = html.indexOf("function parseFinishValue(value){");
  const finishEnd = html.indexOf("function isKnownNonFinisher(value){", finishStart);
  assert.ok(finishStart >= 0 && finishEnd > finishStart, "finish-result parser and status classifier exist");
  const finishValueParserContext = {};
  vm.runInNewContext(html.slice(finishStart, finishEnd), finishValueParserContext);
  assert.equal(finishValueParserContext.parseFinishValue("1"), 1);
  assert.equal(finishValueParserContext.parseFinishValue("2着"), 2);
  assert.equal(finishValueParserContext.parseFinishValue("3位"), 3);
  assert.equal(finishValueParserContext.parseFinishValue("1(同着)"), 1);
  assert.equal(finishValueParserContext.parseFinishValue("取消"), null);
  assert.equal(finishValueParserContext.parseFinishValue("失格"), null);
  assert.equal(finishValueParserContext.parseFinishValue(""), null);
  assert.equal(finishValueParserContext.getFinishStatus("取消"), "withdrawn");
  assert.equal(finishValueParserContext.getFinishStatus("競走除外"), "withdrawn");
  assert.equal(finishValueParserContext.getFinishStatus("中止"), "non-finisher");
  assert.equal(finishValueParserContext.getFinishStatus("失格"), "non-finisher");
  assert.equal(finishValueParserContext.getFinishStatus("落馬"), "unknown", "unrecognized statuses must not be silently accepted");

  const helperStart = html.indexOf("const LOCAL_FLAT_VENUES=");
  const helperEnd = html.indexOf("async function importCSV()", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "venue helper block exists");
  const helper = html.slice(helperStart, helperEnd);
  const venueContext = { document: { getElementById: () => ({ value: "" }) }, setType: () => {} };
  vm.runInNewContext(helper, venueContext);
  assert.equal(vm.runInNewContext("venueType('帯広ば')", venueContext), "BAN-EI");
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
  const mergedNameMismatch = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"別の馬",finish:"1"}],
    [{race:"today",number:"1",name:"馬A",finish:""}],
    sameRace,
    horseKey
  );
  assert.equal(mergedNameMismatch.length, 1, "same horse number with a different name must not create a duplicate");
  assert.equal(mergedNameMismatch[0].name, "馬A", "mismatched result name must not replace the starter name");
  assert.equal(mergedNameMismatch[0].finish, "", "mismatched result finish must not be attached");

  const mergedWithExtra = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"馬A",finish:"1"},{race:"today",number:"3",name:"馬C",finish:"2"}],
    [{race:"today",number:"1",name:"馬A",finish:""},{race:"today",number:"2",name:"馬B",finish:""}],
    sameRace,
    horseKey
  );
  assert.deepEqual(Array.from(mergedWithExtra, x => x.number), ["1","2","3"]);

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
  const finishParserCaseContext = {};
  vm.runInNewContext(html.slice(finishHelperStart, finishHelperEnd), finishParserCaseContext);
  const fullField = [
    {name:"馬A",predictedRank:1,finish:2},
    {name:"馬B",predictedRank:2,finish:1},
    {name:"馬C",predictedRank:3,finish:null},
    {name:"馬D",predictedRank:4,finish:3}
  ];
  assert.equal(finishParserCaseContext.hasCompleteFinishData(fullField), false, "partial finish data must not qualify as a complete race");
  const finishedOnly = finishParserCaseContext.getFinishedPredictionRows(fullField);
  assert.deepEqual(Array.from(finishedOnly, h => h.predictedRank), [1,2,4], "finished horses retain their original full-field AI ranks");
  assert.equal(finishParserCaseContext.hasCompleteFinishData(fullField.filter(h => h.finish !== null)), true);

  const withWithdrawn = [
    {name:"馬A",finish:1,finishStatus:"finished"},
    {name:"馬B",finish:null,finishStatus:"withdrawn"},
    {name:"馬C",finish:2,finishStatus:"finished"},
    {name:"馬D",finish:null,finishStatus:"non-finisher"}
  ];
  assert.equal(finishParserCaseContext.hasCompleteFinishData(withWithdrawn), true, "withdrawals and known non-finishers count as resolved statuses");
  const activeAfterScratch = finishParserCaseContext.getActivePredictionRows(withWithdrawn.map((h,i)=>({...h,predictedRank:i+1})));
  assert.deepEqual(Array.from(activeAfterScratch, h=>h.name), ["馬A","馬C","馬D"], "withdrawn horses are removed from the active prediction field");
  assert.deepEqual(Array.from(activeAfterScratch, h=>h.predictedRank), [1,2,3], "active prediction ranks are compressed after withdrawals");
  assert.deepEqual(Array.from(finishParserCaseContext.getFinishedPredictionRows(activeAfterScratch), h=>h.name), ["馬A","馬C"], "only horses with numeric finish positions enter finish-order metrics");
  assert.equal(finishParserCaseContext.hasCompleteFinishData(withWithdrawn.map(h=>({...h,finishStatus:"unknown"}))), false, "unknown missing finish states invalidate the race");

  assert.ok(html.includes("検証履歴には保存していません。"), "partial results are excluded from validation history");

  const historyStart = html.indexOf("function saveRaceHistoryAndRender(");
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
  assert.equal(savedHistory.length, 2, "duplicate legacy keys collapse while the new version is appended");
  assert.equal(savedHistory[0].key, "東京|20261128|11");
  assert.equal(savedHistory[0].label, "older record", "the latest legacy duplicate is retained");
  assert.ok(savedHistory[1].id, "new validation records receive a unique version ID");
  assert.equal(savedHistory[1].winnerHit, true);
  assert.equal(savedHistory[1].predictionSnapshotId, null, "new records without a prediction link remain readable");

  const firstVersionId=savedHistory[1].id;
  const revisedPrediction = [{name:"馬B",predictedRank:1,finish:1,score:9.5,number:2}];
  const revisedActual = [{name:"馬B",predictedRank:1,finish:1,score:9.5,number:2}];
  vm.runInNewContext("saveRaceHistoryAndRender(historyPrediction,historyActual)", {...historyContext, historyPrediction:revisedPrediction, historyActual:revisedActual});
  savedHistory = JSON.parse(historyStore.value);
  assert.equal(savedHistory.length, 3, "revalidation preserves both versions alongside one legacy record");
  assert.equal(savedHistory[2].horseDetails[0].name, "馬B", "new validation version stores its own result");
  assert.notEqual(savedHistory[2].id, firstVersionId, "revalidation creates a separate immutable version");

  
  const snapshotStart=html.indexOf("function savePredictionSnapshot(rows){");
  const snapshotEnd=html.indexOf("function renderPredictionHistory(){",snapshotStart);
  assert.ok(snapshotStart>=0&&snapshotEnd>snapshotStart,"prediction snapshot saver exists");
  const snapshotStore={value:"[]"};
  const snapshotContext={
    document:{getElementById:id=>({value:id==="place"?"東京":id==="race"?"11":"20261128"})},
    localStorage:{getItem:()=>snapshotStore.value,setItem:(_key,value)=>{snapshotStore.value=value;}},
    KEIBA_PREDICTION_KEY:"keibaAI.predictionHistory.v1",raceType:"JRA",raceContext:{distance:"1600"},
    renderPredictionHistory:()=>{}
  };
  vm.runInNewContext(html.slice(snapshotStart,snapshotEnd),snapshotContext);
  const snapshotRows=[{name:"馬A",number:1,score:9,predictedRank:1,ability:8,breakdown:{base:8}}];
  const snapshotOne=vm.runInNewContext("savePredictionSnapshot(snapshotRows)",{...snapshotContext,snapshotRows});
  const snapshotTwo=vm.runInNewContext("savePredictionSnapshot(snapshotRows)",{...snapshotContext,snapshotRows});
  const savedSnapshots=JSON.parse(snapshotStore.value);
  assert.equal(savedSnapshots.length,2,"repeated predictions for the same race are preserved as separate snapshots");
  assert.notEqual(snapshotOne,snapshotTwo,"each saved prediction has a distinct snapshot ID");
  assert.equal(savedSnapshots[0].horses[0].predictedRank,1,"saved prediction rank is stored");
  assert.equal(savedSnapshots[0].modelVersion,"keiba-ai-engine-v1","model version is recorded");
  assert.ok(html.includes("saveRaceHistoryAndRender(active,actual,predictionSnapshotId)"),"batch validation links its saved prediction snapshot");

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

  const batchStart = html.indexOf("async function batchValidateCSVs(){");
  const batchEnd = html.indexOf("function addHorse(){", batchStart);
  assert.ok(batchStart >= 0 && batchEnd > batchStart, "batch CSV validation action exists");
  const batchSource = html.slice(batchStart, batchEnd);
  assert.ok(batchSource.includes("hasCompleteFinishData(batchHorses)"), "batch validation excludes partial result races");
  assert.ok(batchSource.includes("hasRequiredHeaders(data.horses"), "batch validation requires starter CSV headers");
  assert.ok(batchSource.includes("hasRequiredHeaders(data.races"), "batch validation requires race CSV headers");
  assert.ok(batchSource.includes("hasRequiredHeaders(data.resultHorses"), "batch validation requires result CSV headers");
  assert.ok(batchSource.includes('"着順"],"結果CSV"'), "batch validation requires an explicit finish-position column");
  assert.ok(batchSource.includes("const missing=required.filter"), "missing CSV columns are reported rather than guessed by position");
  const batchFieldStart=batchSource.indexOf("const field=(row,name)=>{");
  const batchFieldEnd=batchSource.indexOf("const recordScore=",batchFieldStart);
  assert.ok(batchFieldStart>=0&&batchFieldEnd>batchFieldStart,"batch field accessor exists");
  assert.ok(!batchSource.slice(batchFieldStart,batchFieldEnd).includes("Object.values(row)"),"batch validation never falls back to positional columns");
  assert.ok(batchSource.includes("(data.schemas||[]).filter(schema=>schema.type===type)"), "every selected CSV file schema is checked independently before merged rows are validated");
  assert.ok(batchSource.includes('type==="BAN-EI"'), "batch validation excludes Ban'ei races");
  assert.ok(batchSource.includes("saveRaceHistoryAndRender(active,actual,predictionSnapshotId)"), "batch validation uses the existing deduplicated history saver");
  assert.ok(batchSource.includes("priorSavedAt"), "batch validation confirms history was actually updated");
  assert.ok(batchSource.includes("oldResultHTML"), "batch validation preserves the existing result panel");
  assert.ok(batchSource.includes('field(preRaceHorse,"人気")'), "batch validation uses pre-race popularity rather than result CSV popularity");
  assert.ok(batchSource.includes('recordScore(field(preRaceHorse,"全成績",25))'), "batch validation takes overall record only from pre-race CSV");
  assert.ok(batchSource.includes('recordScore(field(preRaceHorse,"当競馬場成績",28))'), "batch validation takes venue record only from pre-race CSV");
  assert.ok(batchSource.includes('field(preRaceHorse,"騎手名",15)'), "batch validation takes jockey identity only from pre-race CSV");
  assert.ok(batchSource.includes('field(h,"着順",32)'), "batch validation takes finish result from result CSV");
  assert.ok(batchSource.includes("const preRaceHorse=preRaceByHorse.get(horseKey);"), "batch validation never falls back to result-only rows for pre-race features");
  assert.ok(batchSource.includes("batchHorses.length!==preRaceRows.length"), "batch validation rejects races with missing pre-race starter records");
  assert.ok(batchSource.includes("hasConflictingHorseNames(startersForRace)||hasConflictingHorseNames(resultsForRace)"), "batch validation rejects duplicate horse numbers with conflicting names");
  assert.ok(batchSource.includes("if(resultNameMismatch){skipped++;continue;}"), "batch validation rejects starter/result horse-name mismatches");
  assert.ok(batchSource.includes('startersForRace.some(row=>!digits(field(row,"馬番",6))||!clean(field(row,"馬名",7)))'), "batch validation rejects starters missing horse number or name");



  new vm.Script(fs.readFileSync("keiba-ai-v2.js", "utf8"), { filename: "keiba-ai-v2.js" });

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
  const backupStart = html.indexOf("function normalizeBackupPayload(data){");
  const backupEnd = html.indexOf("function importAppBackup(){", backupStart);
  assert.ok(backupStart >= 0 && backupEnd > backupStart, "backup validator exists");
  const backupContext = {};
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
  const oversizedValidations = {...validBackup,validations:Array.from({length:501},(_,i)=>({...validBackup.validations[0],key:"race"+i,id:"version"+i,savedAt:"2026-11-28T10:00:00.000Z"}))};
  assert.equal(backupContext.normalizeBackupPayload(oversizedValidations).validations.length, 500, "versioned validation history is capped at 500 records");
  assert.ok(html.includes('merge("keibaAI.predictionHistory.v1",data.predictions,100)'), "backup restore preserves the 100 prediction limit");
  assert.ok(html.includes('merge("keibaAI.raceHistory.v1",data.validations,500)'), "backup restore preserves up to 500 validation versions");
  assert.ok(html.includes('map.set(identity,item)'), "backup merge uses a stable per-version identity");
  assert.ok(html.includes('x.id||"",x.modelVersion||"",x.predictionSnapshotId||""]));'), "horse CSV rows include validation version metadata");
  assert.ok(html.includes('x.id||"",x.modelVersion||"",x.predictionSnapshotId||""]);'), "summary CSV rows include validation version metadata");


  assert.ok(html.includes('id="resultFile"'), "optional separate result CSV input exists");
  assert.ok(html.includes("const files=[...horseFiles,...raceFiles,...resultFiles,...paybackFiles]"), "all selected CSV files are included in import");
  assert.ok(html.includes("horselistまたはhorselist_result"));
  assert.ok(html.includes("buildPairReturnSummary"));
  assert.ok(html.includes('before.slice().reverse().find(x=>x.key===raceKey)'), "batch validation compares against the latest prior version");
  assert.ok(html.includes('after.slice().reverse().find(x=>x.key===raceKey)'), "batch validation verifies the newly appended version");
  const versionCheckStart = html.indexOf("function hasNewValidationVersion(before,after,raceKey){");
  const versionCheckEnd = html.indexOf("async function batchValidateCSVs(){", versionCheckStart);
  assert.ok(versionCheckStart >= 0 && versionCheckEnd > versionCheckStart, "batch version check helper exists");
  const versionCheckContext = {};
  vm.runInNewContext(html.slice(versionCheckStart, versionCheckEnd), versionCheckContext);
  const raceKey = "大井|20261101|1";
  const firstVersion = {key:raceKey,id:"v1",savedAt:"2026-11-01T10:00:00.000Z"};
  const secondVersion = {key:raceKey,id:"v2",savedAt:"2026-11-01T10:01:00.000Z"};
  assert.equal(versionCheckContext.hasNewValidationVersion([firstVersion],[firstVersion,secondVersion],raceKey), true, "a newly appended version counts as saved");
  assert.equal(versionCheckContext.hasNewValidationVersion([firstVersion],[firstVersion],raceKey), false, "an unchanged version is not counted as saved");
  assert.equal(versionCheckContext.hasNewValidationVersion([{key:raceKey,savedAt:"old"}],[{key:raceKey,savedAt:"new"}],raceKey), true, "legacy history without IDs uses its timestamp");

  assert.ok(html.includes("新しい検証バージョンとして履歴に追加します"), "batch completion text matches versioned history behavior");
  assert.ok(html.includes("最大500バージョン保存されます"), "validation history retention guidance matches the 500-version limit");

  assert.ok(html.includes('x.raceName||"","","","",h.gate'), "horse export rows must align with the CSV header columns");
  const csvRowsHelperStart = html.indexOf("function normalizeValidationCSVRows(rows) {");
  const csvRowsHelperEnd = html.indexOf("function exportRaceHistory()", csvRowsHelperStart);
  assert.ok(csvRowsHelperStart >= 0 && csvRowsHelperEnd > csvRowsHelperStart, "validation CSV row-width normalizer exists");
  const csvRowsContext = {};
  vm.runInNewContext(html.slice(csvRowsHelperStart, csvRowsHelperEnd), csvRowsContext);
  const normalizedCSVRows = csvRowsContext.normalizeValidationCSVRows([
    ["列A","列B","列C","列D"],
    ["レース集計","東京11R","2026-12-13"],
    ["馬別","東京11R","2026-12-13","馬A"]
  ]);
  assert.deepEqual(Array.from(normalizedCSVRows, row => row.length), [4,4,4], "every exported row has exactly the header width");
  assert.equal(normalizedCSVRows[1][3], "", "short summary rows are padded with empty trailing cells");
  assert.equal(normalizedCSVRows[2][3], "馬A", "horse columns are preserved while normalizing");
  assert.throws(() => csvRowsContext.normalizeValidationCSVRows([["A","B"],["too","many","columns"]]), /列数が見出しと一致しません/, "over-wide rows fail rather than silently truncate");

  assert.ok(!html.includes("finish===1) w=Math.max(0,w-1)"), "current result must not be subtracted from pre-race records");
  console.log("PASS: CSV parsing/import, result-file classification, Ban'ei exclusion, venue classification, and JavaScript syntax.");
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
