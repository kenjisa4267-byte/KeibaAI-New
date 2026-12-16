const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const csvSource = fs.readFileSync("keiba-csv.js", "utf8");
const csvContext = { window: {}, TextDecoder };
vm.runInNewContext(csvSource, csvContext);
const api = csvContext.window.KeibaCSV;

assert.equal(api.version, "1.7");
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

  const html = fs.readFileSync("index.html", "utf8");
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
  const mergedWithExtra = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"馬A",finish:"1"},{race:"today",number:"3",name:"馬C",finish:"2"}],
    [{race:"today",number:"1",name:"馬A",finish:""},{race:"today",number:"2",name:"馬B",finish:""}],
    sameRace,
    horseKey
  );
  assert.deepEqual(Array.from(mergedWithExtra, x => x.number), ["1","2"], "result-only horses must not be added to the pre-race starter population");
  const resultOnlyRace = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"馬A",finish:"1"},{race:"today",number:"2",name:"馬B",finish:"2"}],
    [],
    sameRace,
    horseKey
  );
  assert.equal(resultOnlyRace.length, 0, "a result CSV without starter rows must never create a prediction field");

  const mismatchedResult = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"1",name:"別馬",finish:"1"}],
    [{race:"today",number:"1",name:"馬A",finish:""}],
    sameRace,
    horseKey
  );
  assert.equal(mismatchedResult.length, 1, "same horse number with a different name must not append a duplicate result horse");
  assert.equal(mismatchedResult[0].name, "馬A", "the original starter identity must be preserved");
  assert.equal(mismatchedResult[0].finish, "", "a different horse's finish must not be copied");

  const normalizedNameMatch = mergeContext.mergeRaceHorseRows(
    [{race:"today",number:"2",name:"A馬",finish:"2"}],
    [{race:"today",number:"2",name:"Ａ 馬",finish:""}],
    sameRace,
    horseKey
  );
  assert.equal(normalizedNameMatch[0].finish, "2", "Unicode width and spacing normalization should still allow a genuine horse match");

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
  const finishContext = {};
  vm.runInNewContext(html.slice(finishHelperStart, finishHelperEnd), finishContext);
  const fullField = [
    {name:"馬A",predictedRank:1,finish:2},
    {name:"馬B",predictedRank:2,finish:1},
    {name:"馬C",predictedRank:3,finish:null},
    {name:"馬D",predictedRank:4,finish:3}
  ];
  assert.equal(finishContext.hasCompleteFinishData(fullField), false, "partial finish data must not qualify as a complete race");
  const finishedOnly = finishContext.getFinishedPredictionRows(fullField);
  assert.deepEqual(Array.from(finishedOnly, h => h.predictedRank), [1,2,4], "finished horses retain their original full-field AI ranks");
  assert.equal(finishContext.hasCompleteFinishData(fullField.filter(h => h.finish !== null)), true);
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
  vm.runInNewContext(html.slice(html.indexOf("function sortBackupHistory(records){"), backupStart) + html.slice(backupStart, backupEnd), backupContext);
  const mergeBackupHistory = backupContext.mergeBackupHistory;
  const mergedBackupHistory = mergeBackupHistory(
    [
      {key:"race-a",savedAt:"2026-11-28T10:00:00.000Z",label:"current old"},
      {key:"race-b",savedAt:"2026-11-29T10:00:00.000Z",label:"current"}
    ],
    [
      {key:"race-a",savedAt:"2026-11-27T10:00:00.000Z",label:"stale backup"},
      {key:"race-b",savedAt:"2026-11-30T10:00:00.000Z",label:"new backup"},
      {key:"race-c",savedAt:"2026-12-01T10:00:00.000Z",label:"new race"}
    ]
  );
  assert.equal(mergedBackupHistory.length,3,"backup merge retains distinct current and incoming races");
  assert.equal(mergedBackupHistory.find(x=>x.key==="race-a").label,"current old","older backup duplicate cannot overwrite newer current data");
  assert.equal(mergedBackupHistory.find(x=>x.key==="race-b").label,"new backup","newer backup duplicate replaces older current data");
  assert.deepEqual(Array.from(mergedBackupHistory,x=>x.key),["race-a","race-b","race-c"],"merged history is ordered by savedAt");
  const cappedMerge = mergeBackupHistory(
    Array.from({length:100},(_,i)=>({key:"old-"+i,savedAt:new Date(Date.UTC(2026,0,1,0,i)).toISOString()})),
    [{key:"latest",savedAt:"2026-12-01T00:00:00.000Z"}]
  );
  assert.equal(cappedMerge.length,100,"merged history remains capped at 100 records");
  assert.equal(cappedMerge[99].key,"latest","100-record cap keeps the newest records");
  assert.ok(!cappedMerge.some(x=>x.key==="old-0"),"oldest record is evicted before newer records");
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
  assert.throws(() => backupContext.normalizeBackupPayload({...validBackup,validations:[{...validBackup.validations[0],top3Hits:-1}]}), /検証履歴に不正なデータ/, "negative top-three hits are rejected");
  assert.throws(() => backupContext.normalizeBackupPayload({...validBackup,validations:[{...validBackup.validations[0],top3Hits:4}]}), /検証履歴に不正なデータ/, "more than three top-three hits are rejected");
  assert.throws(() => backupContext.normalizeBackupPayload({...validBackup,validations:[{...validBackup.validations[0],top3Hits:1.5}]}), /検証履歴に不正なデータ/, "fractional top-three hits are rejected");
  assert.throws(() => backupContext.normalizeBackupPayload({...validBackup,validations:[{...validBackup.validations[0],rankError:-0.1}]}), /検証履歴に不正なデータ/, "negative rank error is rejected");
  const oversizedBackup = {...validBackup,predictions:Array.from({length:101},(_,i)=>({...validBackup.predictions[0],key:"k"+i}))};
  assert.equal(backupContext.normalizeBackupPayload(oversizedBackup).predictions.length, 100, "restored history is capped at 100 records");

  const singleImportStart=html.indexOf("async function importNARCSV()");
  const singleImportEnd=html.indexOf("async function importAllNARCSVForVenueDate()",singleImportStart);
  const singleImportSource=html.slice(singleImportStart,singleImportEnd);
  assert.ok(singleImportSource.includes('getFinishStatus(field(h,"着差",34))'),"single-race import reads the margin/status from the current horse row");
  assert.ok(!singleImportSource.includes('getFinishStatus(field(row,"着差",34))'),"single-race import must not reference an undefined row variable");
  assert.ok(html.includes('id="resultFile"'), "optional separate result CSV input exists");
  assert.ok(html.includes("const files=[...horseFiles,...raceFiles,...resultFiles,...paybackFiles]"), "all selected CSV files are included in import");
  assert.ok(html.includes("horselistまたはhorselist_result"));
  assert.ok(html.includes("buildPairReturnSummary"));
  assert.ok(html.includes('id="batchValidateButton"'), "batch validation button is available in the app");
  const batchValidationStart=html.indexOf("async function batchValidateCSVs(){");
  const batchValidationEnd=html.indexOf("function addHorse(){",batchValidationStart);
  assert.ok(batchValidationStart>=0&&batchValidationEnd>batchValidationStart,"batch validation function exists");
  const batchValidationSource=html.slice(batchValidationStart,batchValidationEnd);
  assert.ok(batchValidationSource.includes("data.schemas||[]"),"batch validation checks each selected file's own headers");
  assert.ok(batchValidationSource.includes("getConflictedRaceKeys(data.conflicts)"),"batch validation excludes CSV-conflicted races");
  assert.ok(batchValidationSource.includes('["競馬場","競走年月日","レース番号","馬番","馬名","着順"]'),"batch validation requires explicit result identity and finish columns");
  assert.ok(batchValidationSource.includes("mergeRaceHorseRows(data.resultHorses,data.horses"),"batch validation merges results onto starter rows only");
  assert.ok(batchValidationSource.includes("if(!preRace)"),"batch validation refuses result-only horses without pre-race features");
  assert.ok(batchValidationSource.includes("if(batchValidationCancelled)break"),"batch validation can stop between races");
  assert.ok(batchValidationSource.includes("if(fatalError)"),"batch validation reports fatal errors without claiming success");
  assert.ok(html.includes('onclick="cancelBatchValidation()"'),"batch validation cancel control is connected");
  assert.ok(batchValidationSource.includes("hasCompleteFinishData(horsesForRace)"),"batch validation requires complete finish statuses");
  assert.ok(batchValidationSource.includes('type==="BAN-EI"'),"batch validation excludes Ban'ei");
  assert.ok(batchValidationSource.includes("savePredictionSnapshot(active)"),"batch validation stores the pre-race prediction snapshot");
  assert.ok(batchValidationSource.includes("saveRaceHistoryAndRender(active,actual)"),"batch validation stores the prediction-result comparison");
  assert.ok(html.includes("const validationSavedAtBefore=new Map()"),"batch prediction records existing validation timestamps");
  assert.ok(html.includes("x.savedAt!==validationSavedAtBefore.get(x.key)"),"batch prediction counts updated as well as newly created validation records");
  assert.ok(!batchValidationSource.includes("Object.values(row)"),"batch validation never guesses columns by position");

  assert.ok(html.includes('x.raceName||"","","","",h.gate'), "horse export rows must align with the CSV header columns");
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
