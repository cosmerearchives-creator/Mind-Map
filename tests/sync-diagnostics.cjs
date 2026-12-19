const assert=require('node:assert/strict'),D=require('../app/src/main/assets/sync-diagnostics.js');
let time=0,saved='',renders=0;const kept=new Map(),storage={getItem:k=>k==='silverlight.syncDiagnostics.v1'?saved:kept.get(k)??null,setItem:(k,v)=>{if(k==='silverlight.syncDiagnostics.v1')saved=v;else kept.set(k,v)}},d=D.create({now:()=>time,wall:()=>1700000000000+time,storage,render:()=>renders++});
d.begin();d.stage('images',{completed:2,secret:'TOKEN-CANARY',title:'BOARD-CANARY'});time=61000;d.tick();assert.equal(d.snapshot().stalled,true);assert.ok(d.report().events.some(e=>e.event==='stall'));
d.stage('images',{completed:3});assert.equal(d.snapshot().stalled,false);assert.equal(d.snapshot().stageMs,61000,'advancement does not reset stage duration');
d.stage('uploading',{completed:2,total:5,reused:1});assert.equal(d.snapshot().completed,2);time+=1000;d.finish('retry',new Error('HTTP 503 TOKEN-CANARY BOARD-CANARY'),3000);assert.equal(d.snapshot().retryMs,3000);assert.equal(d.report().events.at(-1).error,'network');assert.equal(d.snapshot().active,false);assert.ok(!JSON.stringify(d.report()).includes('CANARY'));
for(let i=0;i<200;i++){d.begin();d.stage('hash');d.finish()}assert.ok(d.report().events.length<=256);assert.ok(saved.length<65000);assert.ok(renders>0);
const restarted=D.create({now:()=>time,storage});assert.ok(restarted.report().events.length>0);const hostile=D.create({storage:{getItem:()=>JSON.stringify([{stage:'hash',title:'BOARD-CANARY',error:'TOKEN-CANARY',at:1}]),setItem:()=>{throw Error('quota')}},render:()=>{throw Error('UI failure')}});hostile.begin();hostile.stage('hash');hostile.finish();assert.ok(!JSON.stringify(hostile.report()).includes('CANARY'));
console.log('PASS: stage timing, one-minute stall notice, real advancement, retry countdown, bounded persisted diagnostics, allowlisted privacy and storage/UI failure isolation.');

for(const message of ['Workspace changed; retrying sync.','Workspace save was interrupted.']){d.begin();d.finish('retry',new Error(message));assert.notEqual(d.report().events.at(-1).error,'storage-capacity',message)}
for(const message of ['QuotaExceededError','Not enough disk space','Device storage full','Device storage is full','Not enough device storage for this change','Insufficient space']){d.begin();d.finish('retry',new Error(message));assert.equal(d.report().events.at(-1).error,'storage-capacity',message)}

global.SilverlightAssetStore={stats:{writes:3,syncRecordsWritten:1,lastPrepareMs:12,lastCommitMs:2,secret:'CONTENT-CANARY'}};const persistence=d.report().persistence;assert.equal(persistence.syncRecordsWritten,1);assert.equal(persistence.lastPrepareMs,12);assert.ok(!JSON.stringify(d.report()).includes('CANARY'));delete global.SilverlightAssetStore;

assert.equal(D.category(new Error('Drive download timed out after retrying an idle request.')), 'timeout');
assert.equal(D.category(new Error('Another Drive request is still running.')), 'drive-busy');
d.begin();
d.stage('receiving',{bytes:32768,private:'TOKEN-CANARY'});
assert.equal(d.report().current.bytes,32768);
assert.ok(!JSON.stringify(d.report()).includes('CANARY'));

{let t=0;const stored=new Map(),st={getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v)},make=()=>D.create({now:()=>t,wall:()=>1700000000000+t,storage:st});let k=make();
k.begin();k.stage('images');t+=90000;k.finish();for(let i=0;i<20;i++){k.begin();k.stage('hash');t+=500;k.finish('retry',new Error('Workspace changed; retrying sync.'))}k.begin();k.stage('uploading');t+=40000;k.tick();
k=make();k.begin();t+=1000;k.finish();const r=k.report();
assert.deepEqual(r.recentRuns.map(x=>[x.outcome,x.end||x.stage,x.wallMs]),[['finished','complete',90000],['interrupted','uploading',40000]],'long runs survive short retries and a page restart');
assert.equal(r.pageStarts.length,2);assert.ok(r.lastRun.run>r.recentRuns[1].run,'run numbers continue after a restart');
for(let i=0;i<5;i++){k.begin();k.stage('hash');t+=31000;k.finish()}assert.equal(k.report().recentRuns.length,3);
console.log('PASS: last three long sync runs and page restarts kept across restarts.')}

{let t=1.7e12;const m=new Map(),st={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};let d=D.create({now:()=>0,wall:()=>t,storage:st});
d.backlog([{own:true,platform:'android',createdAt:t-72e5},{own:false,platform:'BOARD-CANARY',createdAt:t-36e5*30}],120,80);d.begin();d.finish();
d=D.create({now:()=>0,wall:()=>t,storage:st});const b=d.report().backlog;assert.deepEqual([b.files,b.own,b.listed,b.known,b.oldestHours,b.newestHours],[2,1,120,80,30,2]);assert.deepEqual(b.platforms,{android:1,other:1});assert.ok(!JSON.stringify(d.report()).includes('CANARY'));
console.log('PASS: download backlog (own vs other devices, age) kept across restarts.')}
