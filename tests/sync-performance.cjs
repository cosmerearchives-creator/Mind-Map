const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),A=require('../app/src/main/assets/assets-core.js');
const workspace=()=>({boards:[{id:'a',title:'A',cards:[]}],active:'a',tabs:['a'],views:{a:{x:0,y:0,scale:1}}});
(async()=>{
 // Follow current, retained and mirrored links, including cycles, once per reached record.
 const auto=require('../app/src/main/assets/auto-sync-core.js');
 let visits=0;
 const records=Array.from({length:1000},(_,i)=>({
  id:'b'+i,
  get versions(){
   visits++;
   return [{board:{cards:[{kind:'nested',boardId:'b'+((i+1)%1000)}]},
    previous:{cards:[],unsorted:[{mirror:{projectId:'retained'}}]}}];
  }
 }));
 records.push({id:'retained',versions:[]},{id:'unrelated',versions:[]});
 const linked=auto.linkedBoardIds(records,['b0']);
 assert.equal(linked.size,1001);
 assert.ok(linked.has('retained')&&!linked.has('unrelated'));
 assert.equal(visits,1000);
 const w=workspace(),fingerprint=A.syncFingerprint(w);w.views.a.x=500;w.tabs=[];w.active=null;assert.equal(A.syncFingerprint(w),fingerprint);w.boards[0].title='Actual edit';assert.notEqual(A.syncFingerprint(w),fingerprint);
 // Exercise the real application commit callback, including navigation changes during preparation.
 const html=fs.readFileSync('app/src/main/assets/index.html','utf8').replace(/\r\n/g,'\n'),source=html.slice(html.indexOf(' writeSync:')+11,html.indexOf('\n',html.indexOf(' writeSync:'))).replace(/,$/,'');
 let writes=[],beforeCommit=()=>{};const context={state:workspace(),databaseReady:true,backupBusy:false,database:{},savePending:false,workspaceDurable:true,saveSequence:0,saveDelay:null,restoringWorkspace:false,history:[],future:[],selection:null,screen:'board',savedBoardBodies:new Map(),codexController:null,paintSession:null,gesture:null,protectedSyncBoards:()=>[],activeBoard:()=>null,workspaceRevision:0,SilverlightAssets:A,SilverlightSync:{workspace:A.clone},SilverlightStickyLayout:{board:()=>false},SilverlightAssetStore:{write:async(db,entries,guard)=>{writes=entries;beforeCommit();guard(true)}},document:{querySelector:()=>({inert:false})},localStorage:{removeItem(){}},KEY:'legacy',id:()=> 'recovery',clearTimeout(){},localSaveComplete(){},saveNavigation(){},render(){},save(){},setTimeout(){},persistLocal(){}};
 context.syncToken=()=>'r'+context.workspaceRevision;
 let clones=0;context.SilverlightAssets={...A,clone:value=>{clones++;return A.clone(value)}};
 const commit=vm.runInNewContext('('+source+')',context);
 await commit(null,{records:[]},context.syncToken());assert.deepEqual(Array.from(writes,e=>e[0]),['auto-sync-meta'],'durable workspace is not repacked for a metadata-only save');
 assert.equal(clones,0,'a metadata-only sync does not copy the workspace');
 context.workspaceDurable=false;await commit(null,{},context.syncToken());assert.ok(writes.some(e=>e[0]==='main'),'a workspace without confirmed durability is never omitted');context.workspaceDurable=true;
 context.savePending=true;await commit(null,{},context.syncToken());assert.ok(writes.some(e=>e[0]==='main'),'pending local edits are committed atomically with sync');context.savePending=false;
 beforeCommit=()=>{context.state.views.a.x=812;context.state.active=null;context.state.tabs=[]};const incoming=workspace();incoming.boards[0].title='Remote';await commit(incoming,{},context.syncToken());assert.equal(context.state.views.a.x,812);assert.equal(context.state.active,null);assert.equal(context.state.boards[0].title,'Remote');assert.ok(writes.some(e=>e[0].startsWith('drive-recovery-')));
 beforeCommit=()=>{context.state.boards[0].title='Edit during save'};await assert.rejects(commit(workspace(),{},context.syncToken()),/Workspace changed/);assert.equal(context.state.boards[0].title,'Edit during save');
 // A saved edit advances the revision, so even a metadata-only commit defers without re-reading the workspace.
 beforeCommit=()=>{context.workspaceRevision++};await assert.rejects(commit(null,{},context.syncToken()),/Workspace changed/);beforeCommit=()=>{};
 // Optimized transport owns its own changed-record detection. Count actual revision calls.
 for(const editDuringUpload of [false,true]){
 let cycle,hashes=0,captures=0,uploads=0,state=workspace(),controller;const base={version:1,enabled:true,account:'account',dataset:'dataset',files:[],records:[],published:''};
 const element={setAttribute(){},dataset:{}};const context={SilverlightAssets:A,SilverlightSync:{revision:async records=>{hashes++;return JSON.stringify(records)},workspace:x=>x},SilverlightAuto:{},SilverlightTasks:{run:async(op,{method,values})=>{if(method==='capture'){captures++;return {...values[0],records:[{id:'a',versions:[{clock:[['device',captures]],board:values[1].boards[0]}]}]}}if(method==='envelope')return {revision:'snapshot'};throw Error(method)}},SilverlightSyncDiagnostics:{STAGES:{},create:()=>({stage(){},begin(){},finish(){},tick(){}})},SilverlightLiveScheduler:{create:fn=>{cycle=fn;return {request(){},cancel(){}}}},navigator:{onLine:true},document:{visibilityState:'visible',querySelector:s=>s==='#driveSync'?element:null,addEventListener(){}},setInterval(){},clearInterval(){},Date,console};context.window=context;context.addEventListener=()=>{};
 vm.runInNewContext(fs.readFileSync('app/src/main/assets/auto-sync.js','utf8'),context);
 controller=context.installAutoSync({getState:()=>state,ready:()=>true,canSync:()=>true,readSync:async()=>base,writeSync:async()=>{}},{optimized:()=>true,isManualBusy:()=>false,list:async()=>[],request:async op=>{if(op==='session')return {connected:true,accountId:'account'};if(op==='upload'){uploads++;if(editDuringUpload){state.boards[0].title='During upload';controller.changed(['a'])}return {id:'uploaded',checkpoint:true}}throw Error(op)}});
 await controller.start();await cycle();assert.equal(uploads,1);assert.equal(hashes,editDuringUpload?2:1,'unchanged records hash once; intervening edits require a new digest');assert.equal(captures,editDuringUpload?2:1);
 }
 console.log('PASS: navigation-safe sync commit, real-edit rejection, atomic recovery/pending saves, metadata-only persistence and optimized revision reuse with concurrent-edit invalidation.');
})().catch(e=>{console.error(e);process.exit(1)});

