"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const extract = (startText, endText) => {
  const start = html.indexOf(startText);
  const end = html.indexOf(endText, start);
  assert.ok(start >= 0 && end > start, "source block exists: " + startText);
  return html.slice(start, end);
};

test("batch validation saves only complete, conflict-free races and restores the UI", async () => {
  const batchSource = extract("async function batchValidateCSVs(){", "function addHorse(){");
  const mergeSource = extract("function mergeRaceHorseRows(", "function getAmbiguousRaceDates(");
  const finishSource = extract("function parseFinishValue(", "function isKnownNonFinisher(");
  const completionSource = extract("function hasCompleteFinishData(", "function predict(){");
  const finishStatusContext = {};
  vm.runInNewContext(finishSource, finishStatusContext);
  for (const status of ["出走取消","競走除外","競走取止め","取止め"]) {
    assert.equal(finishStatusContext.getFinishStatus(status), "withdrawn", status + " must be recognized as a withdrawal");
  }
  for (const status of ["競走中止","失格"]) {
    assert.equal(finishStatusContext.getFinishStatus(status), "non-finisher", status + " must be recognized as a non-finisher");
  }

  const headers = ["競馬場","競走年月日","レース番号","枠番","馬番","馬名","全成績","当競馬場成績","うち当距離成績","騎手成績","着順"];
  const starter = (race, number, name, popularity, finish=String(number), margin="") => ({
    "競馬場":"大井","競走年月日":"20261101","レース番号":String(race),
    "枠番":String(number),"馬番":String(number),"馬名":name,
    "全成績":"2-1-1-0","当競馬場成績":"1-0-0-0",
    "うち当距離成績":"1-0-0-0","騎手成績":"1-0-0-0",
    "着順":finish,"着差":margin,"人気":String(popularity),"騎手名":"騎手A","負担重量":"56"
  });
  const result = (race, number, name, finish) => ({
    "競馬場":"大井","競走年月日":"20261101","レース番号":String(race),
    "馬番":String(number),"馬名":name,"着順":finish
  });
  const horses = [
    starter(1,1,"馬A",1),starter(1,2,"馬B",2),
    starter(2,1,"馬C",1),starter(2,2,"馬D",2,""),
    starter(3,1,"馬E",1),starter(3,2,"馬F",2)
  ];
  const resultHorses = [];
  const races = [1,2,3].map(race=>({
    "競馬場":"大井","競走年月日":"20261101","レース番号":String(race),
    "レース名":"検証レース","距離":"1600","天候":"晴","馬場":"良"
  }));
  const data = {
    horses,resultHorses,races,conflicts:[],
    schemas:[
      {name:"horselist.csv",type:"horselist",headers},
      {name:"racelist.csv",type:"racelist",headers:["競馬場","競走年月日","レース番号"]}
    ]
  };
  const elements = {
    horseFile:{files:[{name:"horselist.csv"}]},
    raceFile:{files:[{name:"racelist.csv"}]},
    resultFile:{files:[]},
    place:{value:"旧競馬場"},race:{value:"9"},raceDate:{value:"20251231"},
    result:{innerHTML:"既存の予想表示"},
    batchValidateStatus:{textContent:"準備中"},
    batchValidateButton:{disabled:false},batchValidateCancelButton:{disabled:true}
  };
  const store = new Map();
  const savedPredictions=[];
  const savedValidations=[];
  const alerts=[];
  const context = {
    assert,
    document:{getElementById:id=>elements[id]||null},
    localStorage:{
      getItem:key=>store.has(key)?store.get(key):"[]",
      setItem:(key,value)=>store.set(key,value)
    },
    window:{
      KeibaCSV:{
        importFiles:async()=>data,
        getConflictedRaceKeys:()=>new Set(["大井|20261101|3"])
      },
      KeibaAI:{
        parseBestTime:()=>null,
        predict:rows=>{assert.ok(rows.every(h=>h.popularityRank===null),"post-race popularity in historical starter CSV must be excluded");return rows.slice().sort((a,b)=>b.ability-a.ability).map(h=>({...h,score:h.ability}));}
      }
    },
    KEIBA_HISTORY_KEY:"keibaAI.raceHistory.v1",
    raceType:"JRA",raceContext:null,racePaybacks:[],horses:[],
    venueType:place=>place==="大井"?"地方":place==="帯広ば"?"BAN-EI":null,
    savePredictionSnapshot:rows=>{savedPredictions.push(rows);return true;},
    saveRaceHistoryAndRender:(predictionRows,actualRows)=>{
      const key=[elements.place.value,elements.raceDate.value,elements.race.value].join("|");
      const history=JSON.parse(store.get("keibaAI.raceHistory.v1")||"[]");
      const record={key,savedAt:"saved-"+(savedValidations.length+1),predictionCount:predictionRows.length,actualCount:actualRows.length};
      savedValidations.push(record);
      const old=history.findIndex(x=>x.key===key);
      if(old>=0)history.splice(old,1);
      history.push(record);
      store.set("keibaAI.raceHistory.v1",JSON.stringify(history));
      return "saved";
    },
    showHorses:()=>{},renderPredictionHistory:()=>{},
    alert:message=>alerts.push(String(message)),
    setTimeout:callback=>callback(),
    console
  };
  vm.createContext(context);
  vm.runInContext(mergeSource+finishSource+completionSource+batchSource,context);
  await vm.runInContext("batchValidateCSVs()",context);

  assert.equal(savedPredictions.length,1,"only the complete race gets a prediction snapshot");
  assert.equal(savedValidations.length,1,"only races with fully classified finish data are saved");
  assert.equal(savedValidations[0].key,"大井|20261101|1");
  assert.equal(savedValidations[0].predictionCount,2);
  assert.equal(savedValidations[0].actualCount,2);
  assert.equal(elements.place.value,"旧競馬場","selected venue is restored after batch validation");
  assert.equal(elements.race.value,"9","selected race number is restored after batch validation");
  assert.equal(elements.raceDate.value,"20251231","selected date is restored after batch validation");
  assert.equal(elements.result.innerHTML,"既存の予想表示","existing prediction panel is preserved");
  assert.equal(elements.batchValidateButton.disabled,false,"batch validation button is re-enabled");
  assert.equal(elements.batchValidateCancelButton.disabled,true,"batch validation cancel button is disabled after completion");
  assert.match(elements.batchValidateStatus.textContent,/完了：3レース確認、保存1件、除外2件/);
  assert.match(alerts.at(-1),/保存候補：1件/);

  const savedPredictionCount=savedPredictions.length;
  const savedValidationCount=savedValidations.length;
  const historyBeforeDryRun=store.get("keibaAI.raceHistory.v1");
  context.window.location={search:"?dryrun=1"};
  await vm.runInContext("batchValidateCSVs()",context);
  assert.equal(savedPredictions.length,savedPredictionCount,"dry-run must not save prediction snapshots");
  assert.equal(savedValidations.length,savedValidationCount,"dry-run must not save validation history");
  assert.equal(store.get("keibaAI.raceHistory.v1"),historyBeforeDryRun,"dry-run must preserve existing local history");
  assert.match(elements.batchValidateStatus.textContent,/履歴は変更していません/);
  assert.match(alerts.at(-1),/保存履歴は変更していません/);
});
