const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const csvSource = fs.readFileSync("keiba-csv.js", "utf8");
const csvContext = { window: {}, TextDecoder };
vm.runInNewContext(csvSource, csvContext);
const api = csvContext.window.KeibaCSV;

assert.equal(api.version, "1.2");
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
    makeFile("202611_horselist.csv", "馬名,着順\n馬A,1"),
    makeFile("202611_horselist_result.csv", "馬名,着順\n馬B,2"),
    makeFile("202611_racelist.csv", "競馬場,レース番号\n浦和,1"),
    makeFile("202611_payback.csv", "競馬場,レース番号\n浦和,1")
  ]);
  assert.equal(imported.horses.length, 1);
  assert.equal(imported.resultHorses.length, 1);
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

  const inlineScripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(match => !/\bsrc\s*=/.test(match[1]))
    .map(match => match[2])
    .filter(source => source.trim());
  inlineScripts.forEach((source, index) => new vm.Script(source, { filename: "index.inline." + index + ".js" }));
  new vm.Script(fs.readFileSync("keiba-ai-v2.js", "utf8"), { filename: "keiba-ai-v2.js" });

  assert.ok(html.includes("horselistまたはhorselist_result"));
  assert.ok(html.includes("buildPairReturnSummary"));
  assert.ok(!html.includes("finish===1) w=Math.max(0,w-1)"), "current result must not be subtracted from pre-race records");
  console.log("PASS: CSV parsing/import, result-file classification, Ban'ei exclusion, venue classification, and JavaScript syntax.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
