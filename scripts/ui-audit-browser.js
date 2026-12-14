// Real source UI + real disposable API. Screenshots and coverage, never a production build.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
const root=path.resolve(import.meta.dirname,".."), metadata=JSON.parse(await fs.readFile(path.join(root,".local/ui-audit-current.json"),"utf8"));
if(!metadata.isolated || !metadata.origin.startsWith("http://127.0.0.1:")) throw Error("An isolated audit host is required.");
const phase=process.argv.find(a=>a.startsWith("--phase="))?.split("=")[1]||"before", sample=process.argv.includes("--sample");
const out=path.join(metadata.run,phase);await fs.mkdir(out,{recursive:true});
await fetch(metadata.origin+"/.audit/refresh").catch(()=>{});
const profile=await fs.mkdtemp(path.join(os.tmpdir(),"bigi-ui-audit-browser-"));
let browser,socket,seq=0;const pending=new Map(),exceptions=[],network=new Map();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const {ids,origin}=metadata;
const requestedVariant=process.argv.find(a=>a.startsWith('--variant='))?.slice(10);
const variants=[{name:"desktop-light",width:1440,height:1000,theme:"light"},{name:"desktop-dark",width:1440,height:1000,theme:"dark"},{name:"mobile-light",width:390,height:844,theme:"light"},{name:"mobile-dark",width:390,height:844,theme:"dark"}].filter(v=>!requestedVariant||v.name===requestedVariant);
const routes=[];
const add=(role,route,name)=>routes.push({role,route,name:name||route});
for(const route of ["/portals","/school-login","/teacher-login","/student-login","/parent-login","/login","/register","/recovery-login"])add("public",route);
for(const route of ["/","/modules","/schools","/licenses","/owner","/backups","/school-recovery"])add("owner",route);
for(const slug of ["","modules","profile","staff","teacher-assignments","students","guardians","applications","forms","examinations","sessions","terms","classes","subjects","attendance/student","attendance/staff","attendance/reports","timetable","reports","announcements","backups","license","cloud-sync","finance/structures","finance/invoices","finance/payments","finance/receipts","finance/reports","attendance","teachers","settings","academics","finance"])add("school_admin","/school"+(slug?"/"+slug:""));
for(const [suffix,key] of [["students","student"],["guardians","guardian"],["examinations","exam"],["finance/invoices","invoice"],["finance/receipts","payment"]])add("school_admin",`/school/${suffix}/${ids[key]}`);
add("school_admin",`/school/examinations/${ids.exam}/report-cards/${ids.student}`);
for(const slug of ["","modules","classes","subjects","students","profile","settings","examinations","attendance","announcements","assignments","timetable"])add("teacher","/teacher"+(slug?"/"+slug:""));
add("teacher",`/teacher/students/${ids.student}`);add("teacher",`/teacher/examinations/${ids.exam}`);add("teacher",`/teacher/assignments/${ids.homework}`);
for(const slug of ["","modules","dashboard","profile","subjects","attendance","results","report-cards","fees","settings","announcements","assignments","timetable"])add("student","/student"+(slug?"/"+slug:""));
add("student",`/student/report-cards/${ids.card}`);add("student",`/student/fees/receipts/${ids.payment}`);add("student",`/student/assignments/${ids.homework}`);
add("parent","/parent");add("parent","/parent/modules");
for(const slug of ["","dashboard","profile","attendance","results","report-cards","fees","settings","announcements","assignments","timetable"])add("parent",`/parent/children/${ids.student}`+(slug?"/"+slug:""));
add("parent",`/parent/children/${ids.student}/report-cards/${ids.card}`);add("parent",`/parent/children/${ids.student}/fees/receipts/${ids.payment}`);add("parent",`/parent/children/${ids.student}/assignments/${ids.homework}`);
add("password","/change-password");
const catalog=JSON.parse(await fs.readFile(path.join(metadata.run,"catalog.json"),"utf8"));
for(const item of catalog.types||[])add("school_admin",`/school/forms/templates/${item.type}`);
const results=[];
const resume=process.argv.includes('--resume');
const only=process.argv.find(a=>a.startsWith('--indices='))?.slice(10).split(',').map(Number);
const caseFile=process.argv.find(a=>a.startsWith('--cases='))?.slice(8);
const caseMap=caseFile?JSON.parse(await fs.readFile(path.resolve(root,caseFile),'utf8')):null;
const filesAtStart=await fs.readdir(out);
async function saveResults(){const target=path.join(out,'results.json');await fs.writeFile(target+'.tmp',JSON.stringify(results,null,2));for(let attempt=0;;attempt++){try{await fs.rename(target+'.tmp',target);break;}catch(error){if(!['EPERM','EBUSY','EACCES'].includes(error.code)||attempt>=20)throw error;await new Promise(resolve=>setTimeout(resolve,100));}}}
if(resume){let saved=[];for(const file of ['results.json','results.json.tmp']){try{const rows=JSON.parse(await fs.readFile(path.join(out,file),'utf8'));if(rows.length>saved.length)saved=rows;}catch{/* Interrupted writes may be empty; recover screenshots below. */}}results.push(...saved);}
try {
  browser=spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",["--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-component-update","--disable-sync","--remote-debugging-port=0","--remote-debugging-address=127.0.0.1",`--user-data-dir=${profile}`,"about:blank"],{windowsHide:true,stdio:"ignore"});
  let port;for(let n=0;n<200;n++){try{port=(await fs.readFile(path.join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0];break;}catch{await sleep(100);}}
  if(!port)throw Error("Audit browser did not start.");
  const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();socket=new WebSocket(pages.find(p=>p.type==="page").webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  socket.onmessage=({data})=>{const p=JSON.parse(data);if(p.method==="Runtime.exceptionThrown")exceptions.push(p.params.exceptionDetails.exception?.description||p.params.exceptionDetails.text);if(p.method==="Network.requestWillBeSent"&&p.params.request.url.includes("/api/"))network.set(p.params.requestId,p.params.request.url);if(["Network.loadingFinished","Network.loadingFailed"].includes(p.method))network.delete(p.params.requestId);if(p.method==="Page.javascriptDialogOpening")call("Page.handleJavaScriptDialog",{accept:false}).catch(()=>{});const item=pending.get(p.id);if(item){pending.delete(p.id);clearTimeout(item.timer);p.error?item.reject(Error(p.error.message)):item.resolve(p.result);}};
  function call(method,params={}){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error("Browser timeout: "+method));},30000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});}
  async function evaluate(expression){const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
  await call("Page.enable");await call("Runtime.enable");await call("Network.enable");await call("Page.setDownloadBehavior",{behavior:"deny"});
  await call("Page.addScriptToEvaluateOnNewDocument",{source:"window.print=()=>{window.__auditPrintRequested=true};window.addEventListener('error',e=>{window.__auditErrors=(window.__auditErrors||[]).concat(e.message)})"});
  async function navigate(item){exceptions.length=0;network.clear();await call("Page.navigate",{url:origin+"/.audit/login/"+item.role+"?to="+encodeURIComponent(item.route)});let quiet=0;for(let n=0;n<180;n++){await sleep(100);try{const ready=await evaluate("document.readyState==='complete' && !location.pathname.startsWith('/.audit/') && document.getElementById('root')?.innerText.length>30 && !document.querySelector('.screen-loading') && ![...document.querySelectorAll('.loading-state,.loading-row')].some(e=>e.getClientRects().length&&/loading/i.test(e.textContent))");quiet=ready&&!network.size?quiet+1:0;if(quiet>=7)break;}catch{quiet=0;}}}
  async function snap(file,full=true){
    const files=[];
    async function frame(name){const size=await call("Page.getLayoutMetrics");const shot=await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:Math.min(1700,size.cssContentSize.width),height:Math.min(6000,Math.max(size.cssContentSize.height,844)),scale:1}});await fs.writeFile(path.join(out,name),Buffer.from(shot.data,"base64"));files.push(name);}
    await frame(file);
    if(full){const scroll=await evaluate("(()=>{const e=document.querySelector('.workspace-content');return e?{height:e.clientHeight,total:e.scrollHeight,top:e.scrollTop}:null})()");
      if(scroll&&scroll.total>scroll.height+20){for(let offset=Math.round(scroll.height*.85),n=1;offset<scroll.total&&n<=12;offset+=Math.round(scroll.height*.85),n++){await evaluate(`document.querySelector('.workspace-content').scrollTop=${offset}`);await sleep(100);await frame(file.replace('.png',`-scroll-${n}.png`));if(offset+scroll.height>=scroll.total)break;}await evaluate(`document.querySelector('.workspace-content').scrollTop=${scroll.top}`);}}
    return files;
  }
  async function inspect(){return evaluate(`(()=>{const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';const main=document.querySelector('main')||document.body;const all=[...document.querySelectorAll('a,button,summary,input,select,textarea')];return {path:location.pathname,title:document.querySelector('h1')?.textContent,body:document.body.innerText.slice(-5000),alerts:[...document.querySelectorAll('[role=alert],.alert.error')].filter(visible).map(e=>e.textContent.trim()),overflow:document.documentElement.scrollWidth>innerWidth+2,offenders:[...main.querySelectorAll('*')].filter(e=>visible(e)&&e.getBoundingClientRect().right>innerWidth+2&&!e.closest('.table-scroll,.nav-scroll,.sidebar,.global-search-menu,.registration-print-preview,.paper-preview')).slice(0,15).map(e=>({tag:e.tagName,css:e.className,text:e.textContent.slice(0,80)})),checkboxes:[...document.querySelectorAll('input[type=checkbox],input[type=radio]')].filter(visible).map(e=>({width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,label:e.closest('label')?.textContent.trim()})),controls:all.map(e=>({tag:e.tagName,type:e.type,text:(e.getAttribute('aria-label')||e.textContent||e.placeholder||'').trim().slice(0,120),href:e.getAttribute('href'),disabled:e.disabled,visible:!!visible(e)})),exceptions:window.__auditErrors||[]};})()`);}
  // Create application/document detail fixtures through the real isolated API.
  await navigate({role:"school_admin",route:"/school/modules"});
  const created=await evaluate(`fetch('/api/school/applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestKey:crypto.randomUUID(),sessionId:${JSON.stringify(ids.session)},classId:${JSON.stringify(ids.schoolClass)},arm:'A'})}).then(async r=>({status:r.status,data:await r.json()}))`);
  await fs.writeFile(path.join(out,"application-fixture.json"),JSON.stringify(created,null,2));
  if(created.data.application?._id){add("school_admin","/school/applications/"+created.data.application._id);const doc=created.data.document?._id||created.data.application.documentId;if(doc)add("school_admin","/school/documents/"+doc);}
  let selected=sample?routes.filter(r=>["/school/announcements","/school/profile","/school/students","/school/finance/invoices","/teacher","/student/dashboard","/parent","/owner","/portals"].includes(r.route)):routes;
  const limit=Number(process.argv.find(a=>a.startsWith('--limit='))?.slice(8));if(limit)selected=selected.slice(0,limit);
  for(const variant of variants){await call("Emulation.setDeviceMetricsOverride",{width:variant.width,height:variant.height,deviceScaleFactor:1,mobile:variant.width<700});await call("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:variant.theme}]});await call("Page.addScriptToEvaluateOnNewDocument",{source:`localStorage.setItem('bigischool.theme',${JSON.stringify(variant.theme)})`});
    for(let index=0;index<selected.length;index++){
      const item=selected[index],name=String(index).padStart(3,"0")+"-"+item.role+"-"+(item.route.replaceAll(/[^a-zA-Z0-9]+/g,"-")||"home");
      if(only&&!only.includes(index))continue;
      if(caseMap&&!caseMap[variant.name]?.includes(index))continue;
      const prefix=`${variant.name}-${String(index).padStart(3,'0')}-`;
      let existing=filesAtStart.find(f=>f.startsWith(prefix)&&f.endsWith('.png')&&!f.includes('-scroll-'));
      if(existing&&(await fs.stat(path.join(out,existing))).size===0)existing=undefined;
      if(resume&&existing){if(!results.some(r=>r.variant===variant.name&&r.image===existing))results.push({...item,index,variant:variant.name,image:existing,screenshots:filesAtStart.filter(f=>f===existing||f.startsWith(existing.slice(0,-4)+'-scroll-')),recoveredScreenshot:true,inspectionUnavailable:true});await saveResults();continue;}
      try{await navigate(item);const result=await inspect();result.exceptions.push(...exceptions);const image=`${variant.name}-${name}.png`;const screenshots=await snap(image);results.push({...item,index,variant:variant.name,image,screenshots,...result});
        if(item.route==="/school/announcements"){
          await evaluate("[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Manage'))?.click()");await sleep(300);await evaluate("[...document.querySelectorAll('button')].find(e=>/New|draft/i.test(e.textContent))?.click()");await sleep(300);await evaluate("document.querySelector('.recipient-roles,fieldset:has(legend)')?.scrollIntoView({block:'start'})");const editor=await inspect();await snap(`${variant.name}-announcement-recipients.png`);results.push({...item,name:"Announcement recipient editor",variant:variant.name,image:`${variant.name}-announcement-recipients.png`,...editor});
        }
        console.log(`${variant.name} ${index+1}/${selected.length} ${item.route} ${result.alerts.length?'ALERT':result.overflow?'OVERFLOW':'OK'}`);
      }catch(error){results.push({...item,variant:variant.name,error:error.message});console.log("AUDIT ERROR "+item.route+" "+error.message);}
      await saveResults();
    }
  }
  await fs.writeFile(path.join(out,"route-inventory.json"),JSON.stringify(routes,null,2));console.log(JSON.stringify({run:out,pages:selected.length,states:results.length,errors:results.filter(r=>r.error||r.exceptions?.length).length,alerts:results.filter(r=>r.alerts?.length).length,overflow:results.filter(r=>r.overflow).length}));
  await call("Browser.close").catch(()=>{});
}finally{socket?.close();if(browser?.exitCode===null)browser.kill();for(const item of pending.values())clearTimeout(item.timer);await sleep(500);if(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith("bigi-ui-audit-browser-"))await fs.rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250}).catch(()=>{});}
