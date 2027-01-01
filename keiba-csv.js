/* KEIBA AI CSV importer v1.7 - strict quote validation, result files, and Ban'ei-compatible shared import */
(function(){
"use strict";
function parseCSV(text){
 text=String(text||"").replace(/^\uFEFF/,"");
 const rows=[];let row=[],cell="",quoted=false,afterQuote=false;
 for(let i=0;i<text.length;i++){
  const c=text[i],n=text[i+1];
  if(quoted){
   if(c==='"'&&n==='"'){cell+='"';i++;}
   else if(c==='"'){quoted=false;afterQuote=true;}
   else cell+=c;
  }else if(afterQuote){
   if(c===","){row.push(cell.trim());cell="";afterQuote=false;}
   else if(c==="\n"||c==="\r"){if(c==="\r"&&n==="\n")i++;row.push(cell.trim());rows.push(row);row=[];cell="";afterQuote=false;}
   else if(c===" "||c==="\t")continue;
   else throw new Error("CSVの閉じ引用符の後に不正な文字があります。");
  }else if(c==='"'){
   if(cell.length)throw new Error("CSVの引用符の位置が正しくありません。");
   quoted=true;
  }else if(c===","){row.push(cell.trim());cell="";}
  else if(c==="\n"||c==="\r"){if(c==="\r"&&n==="\n")i++;row.push(cell.trim());rows.push(row);row=[];cell="";}
  else cell+=c;
 }
 if(quoted)throw new Error("CSVの引用符が閉じられていません。");
 if(cell.length||row.length){row.push(cell.trim());rows.push(row);}
 return rows.filter(r=>r.some(v=>v!==""));
}
function toRecords(text){
 const rows=parseCSV(text);if(rows.length<2)return [];
 const headers=rows[0].map(x=>String(x||"").trim());
 return rows.slice(1).map(row=>{const o={};headers.forEach((k,i)=>{if(k)o[k]=row[i]??"";});return o;});
}
async function readFile(file){
 const buf=await file.arrayBuffer();let text;
 try{text=new TextDecoder("utf-8",{fatal:true}).decode(buf);}
 catch(e){text=new TextDecoder("shift_jis").decode(buf);}
 const rows=parseCSV(text);
 return {name:file.name,headers:rows[0]||[],records:toRecords(text)};
}
function classify(filename){
 const name=String(filename||"").toLowerCase().replace(/\\/g,"/").split("/").pop();
 if(/horselist[_-]?result/.test(name)||/result[_-]?horselist/.test(name))return "result";
 if(name.includes("horselist"))return "horselist";
 if(name.includes("racelist"))return "racelist";
 if(name.includes("payback"))return "payback";
 return "unknown";
}
function normalized(value){
 return String(value??"").normalize("NFKC").replace(/\s|\u3000|\uFEFF/g,"").trim();
}
function rowKey(row,type){
 const get=(...names)=>{for(const name of names){const value=normalized(row[name]);if(value)return value;}return "";};
 const venue=get("競馬場");
 const date=get("競走年月日").replace(/\.0+$/,"").replace(/\D/g,"");
 const race=get("レース番号").replace(/\.0+$/,"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");
 // CSVによって日付の区切りや数値のゼロ埋めが異なる場合も同一キーにそろえる。
 // 必須キーが欠けた行を部分キーで統合すると、別レース・別馬のデータを誤結合する。
 if(!venue||!date||!race)return "";
 if(type==="racelist"||type==="payback")return [venue,date,race].join("|");
 const horseNumber=get("馬番").replace(/\.0+$/,"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");
 const horse=horseNumber||get("馬名");
 if(!horse)return "";
 return [venue,date,race,horse].join("|");
}
function mergeRecords(records,type,conflicts){
 const map=new Map();
 for(const row of records){
  const key=rowKey(row,type);
  if(!key)continue;
  if(!map.has(key)){map.set(key,{...row});continue;}
  const prior=map.get(key);
  for(const [name,value] of Object.entries(row)){
   if(value===null||value===undefined||String(value).trim()==="")continue;
   const incoming=String(value).trim();
   const existing=String(prior[name]??"").trim();
   if(existing&&existing!==incoming){
    if(conflicts)conflicts.push({type,key,field:name,values:[existing,incoming]});
    continue;
   }
   if(!existing)prior[name]=value;
  }
 }
 return Array.from(map.values());
}
function getConflictedRaceKeys(conflicts){
 const keys=new Set();
 for(const conflict of Array.from(conflicts||[])){
  const parts=String(conflict?.key||"").split("|");
  if(parts.length<3)continue;
  const venue=normalized(parts[0]);
  const date=normalized(parts[1]).replace(/\.0+$/,"").replace(/\D/g,"");
  const race=normalized(parts[2]).replace(/\.0+$/,"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");
  if(venue&&date&&race)keys.add([venue,date,race].join("|"));
 }
 return keys;
}
function deduplicatePaybacks(records){
 const seen=new Set(),out=[];
 for(const row of records){
  const signature=JSON.stringify(Object.keys(row).sort().map(key=>[key,row[key]]));
  if(seen.has(signature))continue;
  seen.add(signature);
  out.push(row);
 }
 return out;
}
async function importFiles(files){
 const out={horses:[],resultHorses:[],races:[],paybacks:[],counts:{},schemas:[],conflicts:[]};
 const buckets={horselist:out.horses,result:out.resultHorses,racelist:out.races,payback:out.paybacks};
 for(const file of Array.from(files||[])){
  const data=await readFile(file),type=classify(data.name);
  if(type!=="unknown"){
   out.schemas.push({name:data.name,type,headers:data.headers});
   buckets[type].push(...data.records);
   out.counts[type]=(out.counts[type]||0)+data.records.length;
  }
 }
 out.horses=mergeRecords(out.horses,"horselist",out.conflicts);
 out.resultHorses=mergeRecords(out.resultHorses,"result",out.conflicts);
 out.races=mergeRecords(out.races,"racelist",out.conflicts);
 // 同一レースに複数の払戻行（同着等）があるため、レース単位では統合せず完全一致行だけを除く。
 out.paybacks=deduplicatePaybacks(out.paybacks);
 return out;
}
window.KeibaCSV={version:"1.7",parseCSV,toRecords,readFile,classify,importFiles,mergeRecords,getConflictedRaceKeys};
})();
