/* KEIBA AI CSV importer v1.2 - result files and Ban'ei exclusion */
(function(){
"use strict";
function parseCSV(text){
 text=String(text||"").replace(/^\uFEFF/,"");
 const rows=[];let row=[],cell="",quoted=false;
 for(let i=0;i<text.length;i++){
  const c=text[i],n=text[i+1];
  if(quoted){if(c==='"'&&n==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c;}
  else if(c==='"')quoted=true;
  else if(c===","){row.push(cell.trim());cell="";}
  else if(c==="\n"){row.push(cell.trim());rows.push(row);row=[];cell="";}
  else if(c!=="\r")cell+=c;
 }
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
 return {name:file.name,records:toRecords(text)};
}
function classify(filename){
 const name=String(filename||"").toLowerCase().replace(/\\/g,"/").split("/").pop();
 if(/horselist[_-]?result/.test(name)||/result[_-]?horselist/.test(name))return "result";
 if(name.includes("horselist"))return "horselist";
 if(name.includes("racelist"))return "racelist";
 if(name.includes("payback"))return "payback";
 return "unknown";
}
async function importFiles(files){
 const out={horses:[],resultHorses:[],races:[],paybacks:[],counts:{}};
 for(const file of Array.from(files||[])){
  const data=await readFile(file),type=classify(data.name);
  if(type==="horselist")out.horses=data.records;
  else if(type==="result")out.resultHorses=data.records;
  else if(type==="racelist")out.races=data.records;
  else if(type==="payback")out.paybacks=data.records;
  if(type!=="unknown")out.counts[type]=data.records.length;
 }
 return out;
}
window.KeibaCSV={version:"1.2",parseCSV,toRecords,readFile,classify,importFiles};
})();
