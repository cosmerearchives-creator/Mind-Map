window.installAutoSync=function(app,transport){
'use strict';
const core=SilverlightSync,crdt=new Proxy(SilverlightAuto,{get(target,key){return ['join','capture','verify','observed','observedSeen','envelope','merge','projection','resolve','recoverReference'].includes(key)?(...values)=>SilverlightTasks.run('auto',{method:key,values},e=>diagnostic.stage(Object.hasOwn(SilverlightSyncDiagnostics.STAGES,e.phase)?e.phase:e.phase==='images'?'images':(key==='observedSeen'?'observed':Object.hasOwn(SilverlightSyncDiagnostics.STAGES,key)?key:'worker'),e)):target[key]}});
let meta=null,running=false,retry=3000,label='Live sync is off',message='',started=false,generation=1,cleanGeneration=0,recordDigest=null,retryUntil=0,lastRepair=0,newest=0,lastChecked=0,changeCursor='',cursorDataset='',capturedGeneration=-1,sessionCache=null,sessionAt=0;const dirtyBoards=new Map(),uncommitted=new Map();let uncommittedFull=false,activeAt=Date.now();
// Unreadable cloud copies, kept in memory so an updated app reads them again after restart.
const skipped=new Map(),failures=new Map();
const unreadable=e=>!backgroundSync?.stop&&(e instanceof SyntaxError||/Unsupported automatic sync|Damaged|Invalid|checksum|mismatch|is not a verified|Unsupported|Reconstructed|missing\.|corrupt/i.test(e?.message||''))&&!/HTTP|timed out|session|sign-in|account|still running|network|offline/i.test(e?.message||'');let fullCapture=true,lastEditAt=Date.now();
const backgroundBridge=window.ArcanumBackgroundSync;
let backgroundSync=null;
const diagnostic=SilverlightSyncDiagnostics.create({render:progress=>{
 drawProgress(progress);
 if(backgroundSync?.active&&progress?.active&&backgroundSync.stage!==progress.stage){
  backgroundSync.stage=progress.stage;
  backgroundMessage('progress',{stage:progress.stage});
 }
}});
function backgroundMessage(op,args={}){
 if(backgroundSync)backgroundBridge.postMessage(JSON.stringify({id:backgroundSync.id,op,...args}));
}
function endBackground(){
 if(!backgroundSync)return;
 try{backgroundMessage('finish')}catch{}finally{backgroundSync=null;drawBackgroundControls();arm()}
}
function drawBackgroundControls(){
 const start=document.querySelector('#autoNow'),cancel=document.querySelector('#autoCancelBackground');
 if(start)start.disabled=!!backgroundSync;
 if(cancel){cancel.hidden=!backgroundSync?.active;cancel.disabled=!!backgroundSync?.stop}
}
function stopBackground(reason){
 backgroundSync.stop=reason;
 drawBackgroundControls();
 if(!running){endBackground();status('Pending',reason)}
}
function checkBackground(){
 if(backgroundSync?.stop)throw Error(backgroundSync.stop);
}
function requestSync(quiet=false){
 if(!backgroundBridge){recordDigest=null;wake();return}
 if(backgroundSync)return;
 backgroundSync={id:crypto.randomUUID(),active:false,quiet};
 drawBackgroundControls();
 try{backgroundMessage('begin',quiet?{quiet:true}:{})}catch{backgroundSync=null;drawBackgroundControls();status('Pending','Background sync could not start. Keep this app open to sync.');wake()}
}
if(backgroundBridge)backgroundBridge.onmessage=({data})=>{
 let reply;try{reply=JSON.parse(data)}catch{return}
 if(!backgroundSync&&armId&&reply.id===armId){armed=false;armId='';if(reply.status==='started'){
  // Android started background sync as the app left the foreground because unsent work was armed.
  backgroundSync={id:reply.id,active:true,quiet:true};drawBackgroundControls();if(!running)recordDigest=null;wake()}return}
 if(!backgroundSync||reply.id!==backgroundSync.id)return;
 if(reply.status==='started'){
  backgroundSync.active=true;
  drawBackgroundControls();
  if(!running)recordDigest=null;
  wake();
 }else if(reply.status==='cancelled'||reply.status==='interrupted'){
  stopBackground(reply.status==='cancelled'?'Sync cancelled.':'Background sync was interrupted. Verified parts can be reused.');
 }else if(reply.status==='unavailable'){
  const quiet=backgroundSync.quiet;
  endBackground();
  status('Pending',quiet?'Changes will send when this app is open again.':'Background sync could not start. Keep this app open to sync.');
  wake();
 }
};
const diagnosticBridge=window.ArcanumSyncDiagnostics;
let diagnosticSaving=false,diagnosticSaveStatus='';
function diagnosticFeedback(text,busy){
 diagnosticSaveStatus=text;diagnosticSaving=busy;
 const status=document.querySelector('#autoDiagnosticStatus'),button=document.querySelector('#autoDiagnostics');
 if(status)status.textContent=text;
 if(button)button.disabled=busy;
}
// Android keeps a short record of why the page last stopped (crash or out of memory) and of the device's memory. Older apps never answer.
let nativeStatusReply=null;
function nativeStatus(){if(!diagnosticBridge||!/Android/i.test(navigator.userAgent))return Promise.resolve(null);return new Promise(resolve=>{const done=value=>{if(nativeStatusReply===done)nativeStatusReply=null;clearTimeout(timer);resolve(value)},timer=setTimeout(()=>done(null),1500);nativeStatusReply=done;try{diagnosticBridge.postMessage('native-status')}catch{done(null)}})}
if(diagnosticBridge)diagnosticBridge.onmessage=({data})=>{
 if(typeof data==='string'&&data.startsWith('native-status:')){let value=null;try{value=JSON.parse(data.slice(14))}catch{}nativeStatusReply?.(value);return}
 if(!diagnosticSaving)return;
 switch(data){
  case 'writing': diagnosticFeedback('Writing diagnostic report…',true);break;
  case 'saved': diagnosticFeedback('Diagnostic report saved.',false);break;
  case 'cancelled': diagnosticFeedback('Diagnostic save cancelled.',false);break;
  case 'picker-failed': diagnosticFeedback('Could not open Save As. Check that Android’s Files app is available, then try again.',false);break;
  case 'write-failed': diagnosticFeedback('Could not save diagnostics. Check available space or choose another folder and try again.',false);break;
  case 'invalid': diagnosticFeedback('Could not save diagnostics. The report exceeds the export size limit.',false);break;
 }
};
async function downloadDiagnostics(){
 if(diagnosticSaving)return;
 diagnosticFeedback('Preparing diagnostic report…',true);
 try{
  await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  const android=await nativeStatus(),json=JSON.stringify({...diagnostic.report(),...(android?{android:SilverlightSyncDiagnostics.android(android)}:{})},null,2);
  if(diagnosticBridge){
   diagnosticFeedback('Waiting for save location…',true);
   diagnosticBridge.postMessage(json);
  }else if(/Android/i.test(navigator.userAgent)){
   diagnosticFeedback('Native diagnostic saving is unavailable. Update Android System WebView and try again.',false);
  }else{
   const url=URL.createObjectURL(new Blob([json],{type:'application/json'})),a=document.createElement('a');
   a.href=url;a.download='silverlight-sync-diagnostics.json';
   try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
   diagnosticFeedback('Diagnostic download requested.',false);
  }
 }catch{diagnosticFeedback('Could not export diagnostics. Try again.',false)}
}
function drawProgress(p){const box=document.querySelector('#autoProgress');if(!box)return;box.hidden=!p;if(!p)return;if(p.active){const status=document.querySelector('#autoStatus');if(status)status.textContent='Syncing · '+p.title}const bar=box.querySelector('progress'),caption=box.querySelector('[data-caption]'),timing=box.querySelector('[data-timing]');const measurable=p.total>0&&Number.isFinite(p.completed);if(measurable){bar.max=p.total;bar.value=Math.min(p.completed,p.total)}else if(!p.active){bar.max=1;bar.value=p.stage==='complete'?1:0}else bar.removeAttribute('value');caption.textContent=p.title+(measurable?' · '+p.completed+' of '+p.total+' steps'+(p.reused?' · '+p.reused+' reused':''):'')+(!measurable&&p.stage==='images'&&p.completed?' · '+p.completed+' unique images prepared':'')+(p.bytes?' · '+(p.bytes/1048576).toFixed(1)+(p.stage==='downloading'?' MiB verified':' MiB received'):'');timing.textContent='Elapsed '+Math.floor(p.elapsedMs/1000)+'s · Stage '+Math.floor(p.stageMs/1000)+'s · Last progress '+Math.floor(p.quietMs/1000)+'s ago'+(p.stalled?' · No reported progress for over a minute; this step may still be working. Download diagnostics.':'')+(p.retryMs?' · Retry in '+Math.ceil(p.retryMs/1000)+'s':'');box.dataset.stalled=String(p.stalled);bar.setAttribute('aria-label',p.title);}
const diagnosticTimer=setInterval(()=>diagnostic.tick(),1000);window.addEventListener('pagehide',()=>clearInterval(diagnosticTimer),{once:true});
function transferProgress(e){const stages={preparing:'preparing',images:'images',processing:'worker',checking:'checking',partHash:'partHash',uploading:'uploading',downloading:'downloading',finishing:'finishing',done:'done'};if(stages[e.phase]||Object.hasOwn(SilverlightSyncDiagnostics.STAGES,e.phase))diagnostic.stage(stages[e.phase]||e.phase,e)}
const LIVE_POLL=1500,EDIT_DELAY=300,REPAIR_INTERVAL=60000,OVERLAP=120000;
const DEFERRED=/^(Workspace changed; retrying sync|Incoming sync is waiting|Sync is waiting for the backup)/,OFFLINE=/Unable to resolve host|UnknownHost|No such host|Failed to connect|network is unreachable|NameResolution/i;
let authRetryAt=0;const scheduler=SilverlightLiveScheduler.create(cycle);
const clone=x=>SilverlightAssets.clone(x),state=()=>app.revision?app.revision():SilverlightAssets.syncFingerprint(app.getState());
// Unsent work keeps the fast poll. A quiet workspace checks Drive less often; any edit, focus or incoming copy restores it.
function idleDelay(){const quiet=Date.now()-Math.max(lastEditAt,activeAt);return quiet<60000?LIVE_POLL:quiet<300000?5000:15000}
// Unchanged Boards keep their object identity through a sparse projection, so only replaced ones need comparing.
const sameBoards=(a,b)=>a===b||(a.length===b.length&&a.every((x,i)=>x===b[i]||SilverlightAssets.fingerprint(x)===SilverlightAssets.fingerprint(b[i])));
function status(value,details=''){label=value;message=details;const el=document.querySelector('#autoStatus');if(el)el.textContent=value+(details?' · '+details:'');const last=document.querySelector('#autoLastSynced');if(last)last.textContent=meta?.lastSynced?'Last synced: '+new Date(meta.lastSynced).toLocaleString():'Not synced yet';const button=document.querySelector('#driveSync');button.title=value+(details?' · '+details:'');button.setAttribute('aria-label',button.title);button.dataset.state=value;const kind=/Needs|Retry|failed|error/i.test(value)?'error':/^Synced/.test(value)?'synced':/Offline/.test(value)?'offline':value==='Syncing'?'syncing':/Pending/.test(value)?'pending':'off';button.dataset.syncKind=kind;button.textContent=({error:'⚠',synced:'✓',offline:'☁×',syncing:'↻',pending:'◷',off:'☁'})[kind]}
// A hidden app normally stops polling. Unsent edits and a first sync may still finish briefly.
let flushHiddenUntil=0;
const canRunHidden=()=>(backgroundSync?.active&&!backgroundSync.stop)||Date.now()<flushHiddenUntil;
let armId='',armed=false;
// Tell Android whether leaving the app now should start background sync. Native code starts it in onPause, while still allowed to.
function arm(){if(!backgroundBridge)return;if(!armId)armId=crypto.randomUUID();const want=!backgroundSync&&hasUnsent();if(want===armed)return;armed=want;try{backgroundBridge.postMessage(JSON.stringify({id:armId,op:'arm',pending:want}))}catch{armed=false}}
const hasUnsent=()=>!!meta?.enabled&&(generation!==cleanGeneration||!!meta.bootstrap||!recordDigest||meta.published!==recordDigest);
function schedule(delay=EDIT_DELAY){if(meta?.enabled&&(document.visibilityState!=='hidden'||canRunHidden()))scheduler.request(Math.max(delay,retryUntil-Date.now()))}
function changed(ids){generation++;lastEditAt=Date.now();arm();if(Array.isArray(ids)){for(const id of ids)dirtyBoards.set(id,generation)}else fullCapture=true;if(meta?.enabled){status('Pending','Live sync · waiting to send saved changes');schedule()}}
function settled(){if(meta.missing?.length||meta.conflicts?.length)status('Needs attention','Conflicting BOARD versions are preserved; open the cloud menu');else if(skipped.size)status('Needs attention',skipped.size+' cloud '+(skipped.size===1?'copy':'copies')+' from another device could not be read. Update this app on every device; other changes keep syncing.');else status('Synced','Live · '+new Date(lastChecked||meta.lastSynced||Date.now()).toLocaleTimeString())}
function wake(){retryUntil=0;lastRepair=0;activeAt=Date.now();schedule(0)}
function markPoll(files,repair){lastChecked=Date.now();if(repair)lastRepair=Date.now();for(const file of files){const created=Date.parse(file.createdTime);if(Number.isFinite(created))newest=Math.max(newest,created)}}

async function persist(next,w=null,expected=state(),allowReview=false,recoveryState=null){checkBackground();diagnostic.stage('saving');SilverlightAssets.intern(next);await app.writeSync(w,next,expected,allowReview,allowReview?clone(meta):null,recoveryState);next=SilverlightAssets.resolveReferences(next);delete next.__resumeDigest;meta=next;uncommitted.clear();uncommittedFull=false;}
// Causal clocks identify verified record content; this local digest does not change wire checksums.
const recordClocks=records=>Object.fromEntries(records.map(r=>[r.id,JSON.stringify(r.versions.map(v=>v.clock))]));
const recordRevision=records=>core.revision(recordClocks(records));
async function call(op,args={}){checkBackground();return transport.request(op,{...args,checkContinue:checkBackground,silent:true,expectedAccount:meta.account,onProgress:transferProgress})}
function available(){checkBackground();return app.ready()&&app.canSync()&&(document.visibilityState!=='hidden'||canRunHidden())&&!transport.isManualBusy()}
function waitForWorkspace(){
 diagnostic.finish('waiting');
 if(backgroundSync?.active){
  endBackground();
  status('Pending','Finish the open editor or workspace operation to continue syncing.');
 }
 schedule(1000);
}
const cleanupOn=()=>meta?.cleanupEnabled!==false;
let lastCleanupFile='',lastCleanupAt=0;
// Old copies are removed only after this device publishes a complete, non-delta checkpoint that covers them.
async function cleanupOld(){
 if(!cleanupOn()||!(meta.publishedCheckpoint||!meta.incrementalHistory)||!meta.publishedFile||meta.publishedFile===lastCleanupFile&&Date.now()-lastCleanupAt<21600000)return;
 lastCleanupFile=meta.publishedFile;lastCleanupAt=Date.now();
 try{const retentionFiles=await transport.list({silent:true,expectedAccount:meta.account,dataset:meta.dataset});for(const file of SilverlightRetention.candidates(retentionFiles,{...meta,cleanupEnabled:true})){checkBackground();await transport.request('prune',{silent:true,expectedAccount:meta.account,fileId:file.id,replacementId:meta.publishedFile,dataset:meta.dataset,device:meta.device,revision:meta.publishedRevision})}}catch{message='Sync completed; old-copy cleanup will retry after the next checkpoint.'}
}
async function compactIfQuiet(){
 if(!transport.optimized?.()||(meta.incrementalUploads||0)<49||Date.now()-lastEditAt<15000)return;
 const stamp=generation,expected=state(),snapshot=await crdt.envelope(meta,app.getState());
 if(stamp!==generation)return;
 try{const result=await call('upload',{snapshot,optimized:true,dataset:meta.dataset,checkpoint:true,shouldContinue:()=>generation===stamp});
  const next=clone(meta);next.incrementalUploads=0;next.publishedFile=result.id;next.publishedRevision=snapshot.revision;next.publishedCheckpoint=result.checkpoint!==false;if(!next.files.includes(result.id))next.files.push(result.id);await persist(next,null,expected);
 }catch(e){if(!e.deferred)throw e;return}
 await cleanupOld();
}
async function captureSaved(base,current){
 if(base.bootstrap||capturedGeneration===generation)return clone(base);
 const stamp=generation,ids=fullCapture?undefined:[...dirtyBoards.keys()];
 const result=await crdt.capture(base,current,ids);capturedGeneration=stamp;if(fullCapture)uncommittedFull=true;fullCapture=false;
 // Until the capture is persisted, a deferral can return these Boards to the dirty set instead of forcing a full capture.
 for(const [id,at]of dirtyBoards)if(at<=stamp){uncommitted.set(id,Math.max(at,uncommitted.get(id)||0));dirtyBoards.delete(id)}
 return result;
}
async function mergeChanged(records,remote){const ids=new Set(remote.map(r=>r.id)),merged=await crdt.merge(records.filter(r=>ids.has(r.id)),remote);return [...records.filter(r=>!ids.has(r.id)),...merged].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)}
// Remote sparse snapshots need only reprocess the records they carry. Untouched Boards stay local.
async function projectChanged(next,current,ids){
 const wanted=new Set(ids),records=next.records.filter(r=>wanted.has(r.id)),workspace={...current,boards:current.boards.map(b=>wanted.has(b.id)?b:{id:b.id,title:b.title,cards:[],connections:[]})};
 const result=await crdt.projection(records,workspace),order=new Map(current.boards.map((b,i)=>[b.id,i]));
 result.workspace={...current,boards:[...current.boards.filter(b=>!wanted.has(b.id)),...result.workspace.boards].sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity)||(a.id<b.id?-1:a.id>b.id?1:0))};
 const present=new Set(result.workspace.boards.map(b=>b.id)),missing=new Set();
 for(const board of result.workspace.boards)for(const card of SilverlightAssets.inspectBoard(board).cards||[])if(card.kind==='nested'&&!present.has(card.boardId))missing.add(card.boardId);
 result.missing=[...missing];return result;
}
async function observeChanged(next,incoming,protectedIds,ids){
 const wanted=new Set(ids),partial={...next,records:next.records.filter(r=>wanted.has(r.id)),seen:next.seen.filter(s=>wanted.has(s.id))},workspace={...incoming,boards:incoming.boards.map(b=>wanted.has(b.id)?b:{id:b.id,title:b.title,cards:[],connections:[]})};
 const seen=await crdt.observedSeen(partial,workspace,protectedIds);return {...next,seen:[...next.seen.filter(s=>!wanted.has(s.id)),...seen]};
}
async function cycle(){
 if(running||!meta?.enabled)return;
 if(resolving){schedule(1000);return}
 if(backgroundSync?.stop){endBackground();return}
 if(!available()){if(backgroundSync?.active)waitForWorkspace();else schedule(1000);return}if(!navigator.onLine){status('Offline','Changes stay saved on this device');if(backgroundSync?.active)endBackground();scheduler.cancel();schedule(15000);return}
 running=true;try{
  if(generation!==cleanGeneration||!recordDigest)diagnostic.begin();diagnostic.stage('session');
  // Every native data request still verifies expectedAccount. Avoid redundant authorization on each poll.
  if(!sessionCache||Date.now()-sessionAt>=30000){sessionCache=await transport.request('session',{silent:true});sessionAt=Date.now()}
  checkBackground();
  const session=sessionCache;if(!session.connected){if(backgroundSync?.active)endBackground();sessionCache=null;diagnostic.finish('error','authorization');status('Needs sign-in','Open the cloud menu and Connect Google');scheduler.cancel();retryUntil=Date.now()+60000;schedule(60000);return}if(session.accountId!==meta.account){if(backgroundSync?.active)endBackground();sessionCache=null;diagnostic.finish('error','account');status('Needs attention','Google account changed; reconnect the original account');scheduler.cancel();retryUntil=Date.now()+60000;schedule(60000);return}
  let repair=Date.now()-lastRepair>=REPAIR_INTERVAL;const args={silent:true,expectedAccount:meta.account,dataset:meta.dataset};
  // Read the server journal first. Local Board processing never runs on unchanged polls.
  if(cursorDataset!==meta.dataset){changeCursor='';cursorDataset=meta.dataset;repair=true}
  diagnostic.stage('listing');let delta=null;
  try{delta=await transport.changes?.({...args,pageToken:changeCursor})}catch(e){if(!/HTTP 410\b/.test(e.message))throw e;changeCursor='';repair=true;delta=await transport.changes?.({...args,pageToken:''})}
  if(delta?.bootstrap)repair=true;
  const files=(repair||!delta?await transport.list({...args,...(!repair&&newest?{after:new Date(Math.max(0,newest-OVERLAP)).toISOString()}:{})}):delta.files).filter(f=>f.appProperties?.protocol==='auto-v1'&&f.appProperties?.dataset===meta.dataset);
  const acceptCursor=()=>{if(delta?.cursor)changeCursor=delta.cursor};
  checkBackground();
  const knownFiles=new Set(meta.files),unseen=files.filter(f=>!knownFiles.has(f.id)&&!skipped.has(f.id));if(unseen.length)diagnostic.backlog?.(unseen.map(f=>({own:f.appProperties?.device===meta.device,platform:f.appProperties?.platform,createdAt:Date.parse(f.createdTime)})),files.length,meta.files.length);if(!unseen.length&&generation===cleanGeneration&&recordDigest&&meta.published===recordDigest&&!meta.deferred){await compactIfQuiet();checkBackground();acceptCursor();markPoll(files,repair);settled();if(backgroundSync?.active&&generation===cleanGeneration)endBackground();schedule(generation!==cleanGeneration?EDIT_DELAY:idleDelay());return}
  diagnostic.begin();status('Syncing','Live sync · checking saved changes');
  // Persist local clocks before waiting on remote downloads. With no downloads,
  // the pre-upload transaction below can save those clocks once.
  if(unseen.length){activeAt=Date.now();
   diagnostic.stage('capture');
   const current=clone(app.getState()),expected=state(),captured=await captureSaved(meta,current);
   await persist(captured,null,expected);
  }
  const known=new Set(meta.files),remote=[],remoteClocks=new Map();let cloudHashes=[],catchingUp=false;
  for(const file of [...files].sort((a,b)=>String(b.createdTime).localeCompare(String(a.createdTime)))){if(known.has(file.id)||skipped.has(file.id))continue;diagnostic.stage('download');let snapshot,records;
   try{const result=await call('download',{fileId:file.id,objectResult:true,lazyResult:true,dataset:meta.dataset});snapshot=(typeof result.snapshot==='string'?JSON.parse(result.snapshot):result.snapshot);records=await crdt.verify(snapshot,meta.dataset,result.contentVerified===true);failures.delete(file.id)}
   catch(e){if(!unreadable(e))throw e;const count=(failures.get(file.id)?.count||0)+1;failures.set(file.id,{count,reason:e.message});if(count<3)throw e;
    // A damaged copy, or one from a newer app version, must not block every other change. Its sender's next full checkpoint covers it.
    skipped.set(file.id,{reason:e.message,at:Date.now()});failures.delete(file.id);continue}
   diagnostic.stage('hash');// A device catching up downloads several full copies, newest first, that mostly repeat or predate what it already has. Keep a record only when one of
// its versions is newer than, or concurrent with, every version already kept for that Board. Older copies held whole Boards in memory for nothing,
// and the page ran out of memory while they piled up. Merging would drop the same versions later.
for(const r of records){const kept=remoteClocks.get(r.id)||[],clocks=r.versions.map(v=>SilverlightAuto.clockJoin(v.clock));if(kept.length&&clocks.every(c=>kept.some(k=>SilverlightAuto.dominates(k,c))))continue;remote.push(r);remoteClocks.set(r.id,[...kept,...clocks])}cloudHashes.push(await recordRevision(records));known.add(file.id);for(const covered of snapshot.auto.coveredFiles||[]){known.add(covered);skipped.delete(covered)}
   // Drop this copy before downloading the next one; a suspended loop otherwise keeps the last copy alive.
   snapshot=records=null;
   // Catch up in steps. Once about one workspace's worth of records is waiting, merge and save it before downloading more, so memory stays bounded
   // and a restart resumes from here instead of downloading the whole backlog again. The next cycle starts right away and lists every file.
   if(remote.length>=Math.max(1,meta.records.length)&&files.some(f=>!known.has(f.id)&&!skipped.has(f.id))){catchingUp=true;break}}
  
  if(!available()||!meta.enabled){waitForWorkspace();return}
  // Capture intervening edits before learning remote clocks; they are concurrent, not overwrites.
  diagnostic.stage('capture');
  const current=clone(app.getState());let expected=state(),next=await captureSaved(meta,current);if(next.bootstrap){const stamp=generation;next=await crdt.join(next,current,remote);delete next.bootstrap;
// A joining device that adds nothing of its own now holds exactly the merged cloud records, so its first cycle need not re-upload them.
if(next.cloudOnly&&cloudHashes.length>1)cloudHashes.push(await recordRevision(next.records));delete next.cloudOnly;capturedGeneration=stamp;if(fullCapture)uncommittedFull=true;fullCapture=false;for(const [id,at]of dirtyBoards)if(at<=stamp){uncommitted.set(id,Math.max(at,uncommitted.get(id)||0));dirtyBoards.delete(id)}}else if(remote.length)next.records=await mergeChanged(next.records,remote);next.files=[...known];
  const changedRemote=remote.length&&!meta.bootstrap&&!next.deferred&&!next.missing?.length&&!next.conflicts?.length?[...new Set(remote.map(r=>r.id))]:null;
  const localOnly=!remote.length&&!next.deferred&&!next.missing?.length&&!next.conflicts?.length;
// The downloaded records are merged into next by now; release them before projection and observation need the memory.
remote.length=0;remoteClocks.clear();let projected=localOnly?{workspace:current,missing:[],conflicts:[]}:changedRemote?await projectChanged(next,current,changedRemote):await crdt.projection(next.records,current);let incoming=null;
  const protectedIds=app.protectedBoards?.()||[];next.deferred=false;
  if(!projected.missing.length){core.workspace(projected.workspace);incoming=projected.workspace;
   for(const id of protectedIds){const local=current.boards.find(b=>b.id===id),remote=incoming.boards.find(b=>b.id===id);if(SilverlightAssets.fingerprint(local||null)!==SilverlightAssets.fingerprint(remote||null)){next.deferred=true;incoming.boards=incoming.boards.filter(b=>b.id!==id);if(local)incoming.boards.push(local)}}
   if(!localOnly)next=changedRemote?await observeChanged(next,incoming,protectedIds,changedRemote):{...next,seen:await crdt.observedSeen(next,incoming,protectedIds)}}
  next.missing=projected.missing;next.conflicts=projected.conflicts;
  if(!available()){waitForWorkspace();return}
  await persist(next,incoming&&!sameBoards(current.boards,incoming.boards)?incoming:null,expected);projected=incoming=null;
  diagnostic.stage('hash');const digestGeneration=capturedGeneration,digest=await recordRevision(meta.records);
  if(cloudHashes.includes(digest)&&(meta.published!==digest||!meta.publishedRecords)){
   // A verified remote snapshot matches every local record clock. Seed the
   // upload baseline so a freshly joined device can send a sparse first edit.
   next=clone(meta);next.published=digest;next.publishedRecords=recordClocks(meta.records);
   next.publishedFile='';await persist(next)
  }
  if(!catchingUp&&meta.published!==digest){
   const optimized=!!transport.optimized?.(),revisions=recordClocks(meta.records),checkpoint=!meta.publishedRecords||(meta.incrementalUploads||0)>=49,changed=checkpoint?null:meta.records.filter(r=>meta.publishedRecords[r.id]!==revisions[r.id]).map(r=>r.id);
   const snapshot=await crdt.envelope(meta,app.getState(),changed);const result=await call('upload',{snapshot,optimized,dataset:meta.dataset});next=clone(meta);next.published=digest;next.publishedRecords=revisions;next.incrementalUploads=checkpoint?0:(meta.incrementalUploads||0)+1;next.incrementalHistory=true;next.publishedCheckpoint=!changed&&result.checkpoint!==false;next.publishedFile=result.id;next.publishedRevision=snapshot.revision;if(result.id&&!next.files.includes(result.id))next.files.push(result.id);await persist(next)
  }
  expected=state();next=await captureSaved(meta,app.getState());diagnostic.stage('hash');recordDigest=capturedGeneration===digestGeneration?digest:await recordRevision(next.records);const stillPending=recordDigest!==meta.published;next.lastSynced=new Date().toISOString();if(!stillPending&&!catchingUp)next.__resumeDigest=recordDigest;await persist(next,null,expected);retry=3000;retryUntil=0;cleanGeneration=capturedGeneration;if(catchingUp)lastRepair=0;else markPoll(files,repair);
  if(meta.missing?.length||meta.conflicts?.length)status('Needs attention','Conflicting BOARD versions are preserved; open the cloud menu');else if(catchingUp)status('Syncing','Live sync · catching up on cloud changes');else if(stillPending)status('Pending');else settled();
  if(!stillPending&&!catchingUp)await cleanupOld();
  checkBackground();
  if(!catchingUp)acceptCursor();
  if(meta.deferred&&backgroundSync?.active){waitForWorkspace();return}
  diagnostic.finish(meta.conflicts?.length||meta.missing?.length?'attention':catchingUp?'step':'complete');
  const pending=stillPending||catchingUp||generation!==cleanGeneration;
  if(backgroundSync?.active&&!pending)endBackground();
  if(!pending)flushHiddenUntil=0;
  arm();
  schedule(pending?EDIT_DELAY:idleDelay());
 }catch(error){
  // A deferral (edits during sync) keeps incremental tracking and the session. Other failures recapture everything.
  const deferral=!backgroundSync?.stop&&DEFERRED.test(error?.message||'');capturedGeneration=-1;
  if(deferral){for(const [id,at]of uncommitted)dirtyBoards.set(id,Math.max(at,dirtyBoards.get(id)||0));if(uncommittedFull)fullCapture=true}else{sessionCache=null;fullCapture=true}
  uncommitted.clear();uncommittedFull=false;
  const stopped=backgroundSync?.stop;
  diagnostic.begin();
  if(stopped){
   diagnostic.finish('waiting');endBackground();status('Pending',stopped);
   scheduler.cancel();retryUntil=Date.now()+15000;schedule(15000);
  }else if(DEFERRED.test(error?.message||'')){
   // Local edits or an open gesture are not failures: try again soon without growing the backoff.
   diagnostic.finish('waiting');status('Pending','Waiting for your edits to settle');
   scheduler.cancel();retryUntil=0;schedule(1000);
  }else if(/session expired/i.test(error?.message||'')&&Date.now()-authRetryAt>300000){
   // Access tokens expire about hourly. Reauthorize silently once before reporting a problem.
   authRetryAt=Date.now();diagnostic.finish('retry',error,500);
   scheduler.cancel();retryUntil=0;schedule(500);
  }else{
   diagnostic.finish('retry',error,retry);status(navigator.onLine&&!OFFLINE.test(error?.message||'')?'Pending':'Offline',error.message);
   const wait=Math.round(retry*(0.8+Math.random()*0.4));
   scheduler.cancel();retryUntil=Date.now()+wait;schedule(wait);retry=Math.min(retry*2,60000);
  }
 }finally{running=false}
}
async function pause(){if(running)throw Error('Wait for the current sync to finish before pausing or restoring.');if(!meta)return;const next=clone(meta);next.enabled=false;await persist(next);capturedGeneration=-1;fullCapture=true;scheduler.cancel();status('Live sync is paused')}
async function enable(){
 if(running||transport.isManualBusy())return;running=true;
 try{
  if(!app.ready())throw Error('Wait for device storage to finish loading.');
  status('Connecting');const session=await transport.request('connect');if(!session.accountId)throw Error('Update both preview apps to use automatic sync.');
  if(meta?.dataset){if(meta.account!==session.accountId)throw Error('Reconnect the original Google account. Local data and sync history were kept.');app.modal('Resume live sync','<p>Changes made on this device while paused, including deletions, will sync to your other devices. Changes from those devices will combine; competing BOARD edits will be kept for review.</p>','<button id="autoResumeCancel" class="outline">Cancel</button><button id="autoEnableConfirm" class="primary">Resume live sync</button>');document.querySelector('#autoResumeCancel').onclick=transport.show;document.querySelector('#autoEnableConfirm').onclick=async()=>{try{const next=clone(meta);next.enabled=true;await persist(next);recordDigest=null;lastRepair=0;app.close();schedule(0)}catch(e){status('Needs attention',e.message)}};return}
  const files=(await transport.list()).filter(f=>f.appProperties?.protocol==='auto-v1'),groups=new Map();for(const f of files){const dataset=f.appProperties.dataset;if(dataset&&!groups.has(dataset))groups.set(dataset,f)}
  async function join(dataset){if(running)return;running=true;try{const expected=state(),device=meta?.device||crypto.randomUUID();let next=crdt.empty(device,dataset,session.accountId);next.enabled=true;next.bootstrap=true;await persist(next,null,expected);app.close();schedule(0)}catch(e){status('Needs attention',e.message)}finally{running=false}}
  if(groups.size){app.modal('Join live sync','<p>Join your existing automatic workspace. Local BOARDS will be combined; differences in the same BOARD will be kept for review.</p><div id="autoGroups"></div>','<button id="autoJoinCancel" class="outline">Cancel</button>');document.querySelector('#autoJoinCancel').onclick=transport.show;const root=document.querySelector('#autoGroups');for(const [dataset,file]of groups){const b=document.createElement('button');b.className='outline';b.textContent='Join workspace · '+new Date(file.createdTime).toLocaleString();b.onclick=()=>join(dataset);root.append(b)}}
  else {app.modal('Enable live sync','<p>Live sync sends saved changes between open, online devices using the same Google account and workspace. Compatible edits combine; competing edits are retained for review. Existing manual cloud copies remain available.</p>','<button id="autoEnableCancel" class="outline">Cancel</button><button id="autoEnableConfirm" class="primary">Enable live sync</button>');document.querySelector('#autoEnableCancel').onclick=transport.show;document.querySelector('#autoEnableConfirm').onclick=()=>join(crypto.randomUUID())}
 }catch(e){status('Needs attention',e.message)}finally{running=false}
}
let resolving=false;
async function resolveBoard(id,index,all=false,reference=false,reviewed=JSON.stringify(meta.records.find(r=>r.id===id))){
 if(resolving)return;resolving=true;
 const buttons=[...document.querySelectorAll('#autoConflicts button, #autoConflictClose')];buttons.forEach(b=>b.disabled=true);
 const feedback=text=>{const el=document.querySelector('#autoResolutionStatus');if(el)el.textContent=text};
 let acquired=false;
 try{
  feedback('Waiting for the current sync to finish. Nothing has changed yet.');
  const deadline=Date.now()+190000;
  while(running){if(Date.now()>deadline)throw Error('The current sync has not finished. All versions are preserved; try again after checking sync diagnostics.');await new Promise(r=>setTimeout(r,100))}
  running=true;acquired=true;scheduler.cancel();
  if(JSON.stringify(meta.records.find(r=>r.id===id))!==reviewed)throw Error('BOARD versions changed during review. Go Back and reopen Review conflicts before choosing.');
  feedback('Saving every version to Local recovery…');
  const expected=state();let next=await crdt.capture(meta,app.getState());if(JSON.stringify(next.records.find(r=>r.id===id))!==reviewed)throw Error('BOARD changed locally during review. Go Back and reopen Review conflicts before choosing.');// Keeping one version discards the rest, so the recovery copy holds every version as a Board.
  const recovery=reference||all?null:(await crdt.projection((await crdt.resolve(next,id,0,true)).records,app.getState())).workspace;
  next=reference?await crdt.recoverReference(next,id):await crdt.resolve(next,id,index,all);const projected=await crdt.projection(next.records,app.getState());if(projected.missing.length)throw Error('This choice would leave a BOARD STICKY pointing to a missing BOARD. Keep that BOARD, or remove its links first.');core.workspace(projected.workspace);next={...next,seen:await crdt.observedSeen(next,projected.workspace)};next.conflicts=projected.conflicts;next.missing=[];await persist(next,projected.workspace,expected,true,recovery);recordDigest=null;app.close();schedule(0);
 }catch(e){feedback('Could not resolve: '+e.message);status('Needs attention',e.message)}finally{if(acquired)running=false;resolving=false;buttons.forEach(b=>b.disabled=false);schedule(0)}
}
function preview(html){const doc=new DOMParser().parseFromString(String(html),'text/html');doc.querySelectorAll('script,style').forEach(el=>el.remove());doc.querySelectorAll('p,div,li,br').forEach(el=>el.append(' '));return (doc.body.textContent||'').replace(/\s+/g,' ').trim().slice(0,180)}
function describe(card){return preview(card.title||card.body||'')||card.kind||'Sticky'}
function difference(label,cards){if(!cards.length)return '';const names=cards.slice(0,6).map(describe).map(n=>n.length>60?n.slice(0,60)+'…':n);return label+' ('+cards.length+'): '+names.join(' · ')+(cards.length>6?' · and '+(cards.length-6)+' more':'')}
function conflicts(){
 if(!meta)return;app.modal('Review BOARD conflicts','<p><strong>Keep this one</strong> keeps that version only. The others are saved in Local recovery, not as extra Boards. <strong>Keep all</strong> makes each other version a separate Board with its own nested Boards.</p><p id="autoStatus"></p><p id="autoResolutionStatus" role="status" aria-live="polite"></p><div id="autoConflicts"></div>','<button id="autoConflictClose" class="outline">Back</button>');document.querySelector('#autoConflictClose').onclick=transport.show;const root=document.querySelector('#autoConflicts');
 const boards=app.getState().boards,add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;root.append(el);return el};
 for(const r of meta.records.filter(r=>r.versions.length>1)){const parent=boards.find(b=>b.cards.some(c=>c.kind==='nested'&&c.boardId===r.id)),title=r.versions.find(v=>v.board)?.board.title||'Deleted BOARD';add('h3',parent?parent.title+' › '+title:title);const current=boards.find(b=>b.id===r.id)||null;
  r.versions.forEach((v,i)=>{add('h4','Version '+(i+1)+(crdt.same(v.board,current)?' · shown on this device now':''));
   if(!v.board)add('p','This Board was deleted in this version.');else{add('p',v.board.title+' · '+v.board.cards.length+' STICKIES');const d=crdt.differences(r.versions,i),lines=[difference('Only in this version',d.only),difference('Missing from this version',d.missing),difference('Edited differently',d.changed),difference('Moved',d.moved)].filter(Boolean);for(const line of lines.length?lines:['Same Stickies; Board settings or connections differ.'])add('p',line)}
   const b=add('button',v.board?'Keep version '+(i+1):'Keep the deletion (version '+(i+1)+')');b.className='outline';b.onclick=()=>resolveBoard(r.id,i,false,false,JSON.stringify(r))});
  const b=add('button','Keep all as separate Boards');b.className='primary';b.onclick=()=>resolveBoard(r.id,0,true,false,JSON.stringify(r))}
 for(const id of meta.missing||[]){const b=document.createElement('button');b.className='outline';b.textContent='Keep linked BOARD: '+(meta.records.find(r=>r.id===id)?.versions.find(v=>v.previous)?.previous.title||id);b.onclick=()=>resolveBoard(id,0,false,true);root.append(b)}
 status(label,message);drawProgress(diagnostic.snapshot());
}
function decorate(){const dialog=document.querySelector('#modalRoot .modal');if(!dialog||document.querySelector('#autoSyncPanel'))return;const panel=document.createElement('section');panel.id='autoSyncPanel';panel.innerHTML='<h3>Live Google Drive sync</h3><p id="autoStatus" role="status"></p><p id="autoLastSynced"></p><section id="autoProgress" hidden style="padding:10px;border:1px solid #c8c3d0;border-radius:8px"><progress style="width:100%"></progress><p data-caption role="status"></p><details class="syncTiming"><summary>Diagnostics</summary><p data-timing></p></details></section>';const actions=document.createElement('div');actions.className='actions';
 function button(id,title,fn){const b=document.createElement('button');b.id=id;b.dataset.driveAction='';b.className='outline';b.textContent=title;b.onclick=fn;actions.append(b)}
 button('autoEnable',meta?.enabled?'Pause live sync':'Enable live sync',()=>meta?.enabled?pause().then(transport.show).catch(e=>status('Needs attention',e.message)):enable());
 if(meta?.enabled){button('autoNow','Sync now',requestSync);if(backgroundSync)actions.querySelector('#autoNow').disabled=true;if(meta.conflicts?.length||meta.missing?.length)button('autoResolve','Review conflicts',conflicts)}
 button('autoRetention',cleanupOn()?'Disable old-copy cleanup':'Enable old-copy cleanup',()=>{app.modal('Old cloud-copy cleanup','<p>On by default: automatically delete this device’s already-merged automatic copies older than 30 days, keeping at least its 10 newest copies and a newly confirmed complete replacement. Manual copies, other devices’ copies, and shared image parts are kept. This does not reclaim shared image storage. Cleanup runs after this device uploads a complete checkpoint. Google app-data deletion is permanent.</p>','<button id="retentionCancel" class="outline">Cancel</button><button id="retentionSave" class="primary">'+(cleanupOn()?'Disable cleanup':'Enable cleanup')+'</button>');document.querySelector('#retentionCancel').onclick=transport.show;document.querySelector('#retentionSave').onclick=async()=>{if(running||!meta)return;try{const next=clone(meta);next.cleanupEnabled=!cleanupOn();await persist(next);transport.show()}catch(e){status('Needs attention',e.message)}}});
 button('autoDiagnostics','Download sync diagnostics',downloadDiagnostics);
 const saveStatus=document.createElement('p');saveStatus.id='autoDiagnosticStatus';saveStatus.setAttribute('role','status');
 if(backgroundBridge){
  const cancel=document.createElement('button');cancel.id='autoCancelBackground';cancel.className='outline';cancel.textContent='Cancel sync';cancel.hidden=true;
  cancel.onclick=()=>{if(backgroundSync?.active)stopBackground('Sync cancelled.')};panel.append(cancel);
 }
 panel.append(saveStatus,actions);dialog.querySelector('.actions').before(panel);drawBackgroundControls();diagnosticFeedback(diagnosticSaveStatus,diagnosticSaving);status(label,message);
}
async function start(){if(started)return;started=true;try{meta=await app.readSync();if(meta?.version!==1)meta=null;if(meta?.enabled){const stamp=generation;let resumed=null;try{resumed=await app.resumeSync?.(meta)}catch{}if(resumed&&generation===stamp){if(!meta.publishedRecords)meta.publishedRecords=recordClocks(meta.records);recordDigest=resumed;capturedGeneration=generation;cleanGeneration=generation;fullCapture=false}status('Pending',resumed?'Checking for cloud changes':'Starting live sync');schedule(0);arm()}}catch(e){status('Needs attention',e.message)}}
window.addEventListener('online',wake);window.addEventListener('offline',()=>{if(meta?.enabled)status('Offline','Changes stay saved on this device')});window.addEventListener('focus',wake);window.addEventListener('silverlight-resume',wake);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){flushHiddenUntil=0;wake();return}if(canRunHidden())return;if(hasUnsent()){flushHiddenUntil=Date.now()+120000;schedule(0)}else scheduler.cancel()});
return {start,changed,pause,decorate,wake:()=>{retryUntil=0;activeAt=Date.now();schedule(0)},isRunning:()=>running};
};
