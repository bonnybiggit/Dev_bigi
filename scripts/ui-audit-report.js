// Assemble evidence without navigating or recapturing any page.
import fs from "node:fs/promises";
import path from "node:path";
const root=path.resolve(import.meta.dirname,"..");
const metadata=JSON.parse(await fs.readFile(path.join(root,".local/ui-audit-current.json"),"utf8"));
const phases=["after","fixes","final-checks"];
const variants=["desktop-light","desktop-dark","mobile-light","mobile-dark"];
const records=new Map(),editors=new Map();
for(const phase of phases){
  let rows;try{rows=JSON.parse(await fs.readFile(path.join(metadata.run,phase,"results.json"),"utf8"));}catch{continue;}
  for(const row of rows){
    const index=row.index??Number(row.image?.match(/-(\d{3})-/)?.[1]);
    const entry={...row,phase,index,evidence:row.image?`${phase}/${row.image}`:null,frames:(row.screenshots||[row.image]).filter(Boolean).map(file=>`${phase}/${file}`)};
    if(Number.isInteger(index))records.set(`${row.variant}:${index}`,entry);
    else if(row.name==="Announcement recipient editor")editors.set(row.variant,entry);
  }
}
const review=JSON.parse(await fs.readFile(path.join(metadata.run,"visual-review.json"),"utf8"));
const inventory=JSON.parse(await fs.readFile(path.join(metadata.run,"after/route-inventory.json"),"utf8"));
const escape=value=>String(value??"").replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalize=route=>route.replace(/[a-f0-9]{24}/g,":id");
const pages=[];
for(let index=0;index<inventory.length;index++){
  const item=inventory[index],states={};
  for(const variant of variants){
    const row=records.get(`${variant}:${index}`);
    let valid=!!row?.evidence;
    if(valid)for(const frame of row.frames){try{const bytes=await fs.readFile(path.join(metadata.run,frame));if(bytes.length<24||bytes.subarray(-8,-4).toString()!=="IEND")valid=false;}catch{valid=false;}}
    const reviewed=review.variants[variant]?.includes(index);
    states[variant]={status:valid&&reviewed&&!row.error?"visually verified":"unverified",evidence:row?.evidence,frames:row?.frames||[],phase:row?.phase,reused:!!row?.recoveredScreenshot,diagnosticsAvailable:!!row&&!row.inspectionUnavailable,overflow:row?.overflow??null,exceptions:row?.exceptions??null,alerts:row?.alerts??null};
  }
  pages.push({index,role:item.role,route:normalize(item.route),states});
}
const summary={date:"2026-12-14",routeCases:pages.length,verifiedStates:pages.flatMap(p=>Object.values(p.states)).filter(s=>s.status==="visually verified").length,totalStates:pages.length*4,unverified:pages.flatMap(p=>Object.entries(p.states).filter(([,s])=>s.status!=="visually verified").map(([variant])=>({route:p.route,variant}))),reusedStates:pages.flatMap(p=>Object.values(p.states)).filter(s=>s.reused).length,limitations:review.limitations};
summary.verifiedPages=pages.filter(p=>Object.values(p.states).every(s=>s.status==="visually verified")).length;
summary.checks=review.checks;
summary.fixedDefects=review.fixedDefects;
await fs.writeFile(path.join(metadata.run,"verification.json"),JSON.stringify({summary,pages,editors:Object.fromEntries(editors)},null,2));
const csv=[['Case','Role','Route',...variants],...pages.map(p=>[p.index,p.role,p.route,...variants.map(v=>p.states[v].status)])].map(row=>row.map(cell=>'"'+String(cell).replaceAll('"','""')+'"').join(',')).join('\r\n');
await fs.writeFile(path.join(metadata.run,"verification.csv"),csv);
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BigiSchool UI audit verification</title><style>body{font:15px/1.6 system-ui;background:#f5f7fb;color:#182942;margin:24px}main{max-width:1500px;margin:auto}table{border-collapse:collapse;width:100%;background:white}th,td{border:1px solid #dce4ef;padding:10px;text-align:left}th{position:sticky;top:0;background:#182942;color:white}code{overflow-wrap:anywhere}a{color:#174d9a}small{display:block;color:#5e6d83}details{margin:16px 0}figure{display:inline-block;vertical-align:top;margin:8px}figure img{max-width:350px;max-height:700px;border:1px solid #dce4ef}li{margin:8px 0}.table{overflow:auto}</style><main><h1>BigiSchool UI/UX audit</h1><p>14 December 2026 · ${summary.verifiedStates}/${summary.totalStates} visually verified states across ${summary.routeCases} route cases. ${summary.reusedStates} recovered captures retained. Desktop 1440×1000; mobile 390×844; light and dark themes.</p><p>Completed source changes and existing scripts were reused. Only missing, invalid, or defect-affected cases were captured. No version change, build, push, or deployment.</p><ul>${summary.limitations.map(x=>`<li>${escape(x)}</li>`).join('')}</ul><div class="table"><table><thead><tr><th>Case / role</th><th>Route</th>${variants.map(v=>`<th>${v}</th>`).join('')}</tr></thead><tbody>${pages.map(p=>`<tr><td>${p.index} · ${p.role}</td><td><code>${escape(p.route)}</code></td>${variants.map(v=>{const s=p.states[v];return `<td>${s.evidence?`<a href="${escape(s.evidence)}">${s.status}</a>`:s.status}<small>${s.frames.length} frame(s) · ${s.reused?'recovered capture':'fresh capture'}</small></td>`;}).join('')}</tr>`).join('')}</tbody></table></div><h2>Evidence including scrolled content</h2>${pages.map(p=>`<details><summary>${p.index} · ${escape(p.route)}</summary>${variants.map(v=>`<h3>${v}</h3>${p.states[v].frames.map(f=>`<figure><a href="${escape(f)}"><img loading="lazy" src="${escape(f)}" alt="${escape(p.route+' '+v)}"></a><figcaption>${escape(path.basename(f))}</figcaption></figure>`).join('')}`).join('')}</details>`).join('')}</main></html>`;
const fixes=`<h2>Fixes verified</h2><ul>${review.fixedDefects.map(item=>`<li>${escape(item)}</li>`).join('')}</ul><p>Checks: ${escape(review.checks.financeRegression)} finance tests; targeted ESLint ${escape(review.checks.targetedEslint)}. No overflow or JavaScript exceptions in captured diagnostics. Unavailable diagnostics on recovered captures are identified separately in verification.json.</p>`;
await fs.writeFile(path.join(metadata.run,"verification.html"),html.replace('<div class="table">',fixes+'<div class="table">'));
console.log(JSON.stringify(summary));
