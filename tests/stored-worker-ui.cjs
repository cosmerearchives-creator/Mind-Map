// Sync work on workspaces with stored (on-disk) images runs in the Worker, requesting image bytes on demand,
// and produces exactly the same result as the main-thread path while keeping the UI thread responsive.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:'msedge'});try{
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(server.url);await page.waitForFunction(()=>window.SilverlightTasks&&window.SilverlightAuto&&SilverlightAssetStore.stats.writes>=1,null,{timeout:60000});
 const r=await page.evaluate(async()=>{
  const imgs=[];let loads=0;
  for(let i=0;i<30;i++){const data='data:image/png;base64,'+btoa(String(i).repeat(20000)+'x'.repeat(i));const id=await SilverlightAssets.hash(data);SilverlightAssets.registerAsset(id,data.length,async()=>{loads++;return data},true);imgs.push('silverlight-asset:'+id)}
  const boards=[];for(let b=0;b<200;b++){const cards=[];for(let c=0;c<20;c++)cards.push({id:`c${b}_${c}`,kind:c%4?'note':'image',x:c*10,y:c*7,w:220,h:140,title:'Sticky '+c,body:'<p>Body '+b+'/'+c+'</p>',...(c%4?{}:{imageData:imgs[(b+c)%30]})});boards.push({id:'b'+b,title:'Board '+b,cards,connections:[]})}
  const workspace={boards,active:'b0',tabs:[],views:{}},meta=SilverlightAuto.empty('dev','data','acct');
  let last=performance.now(),gap=0;const timer=setInterval(()=>{const n=performance.now();gap=Math.max(gap,n-last);last=n},16);
  const before={...SilverlightTasks.stats},viaWorker=await SilverlightTasks.run('auto',{method:'capture',values:[meta,workspace]});
  gap=Math.max(gap,performance.now()-last);clearInterval(timer);
  const after={...SilverlightTasks.stats},direct=await SilverlightBackgroundJob('auto',{method:'capture',values:[meta,workspace]});
  return {same:JSON.stringify(viaWorker.records)===JSON.stringify(direct.records)&&JSON.stringify(viaWorker.seen)===JSON.stringify(direct.seen),records:viaWorker.records.length,
   stored:(after.storedJobs||0)-(before.storedJobs||0),fallbacks:after.storedFallbacks||0,lazy:(after.lazyJobs||0)-(before.lazyJobs||0),gap,loads,
   refs:viaWorker.records.some(r=>JSON.stringify(r).includes('silverlight-asset:'))};
 });
 assert.equal(r.records,200);assert.equal(r.same,true,'worker and main-thread results match');
 assert.equal(r.stored,1,'stored-image job ran in the Worker');assert.equal(r.fallbacks,0);assert.equal(r.lazy,0,'no main-thread lazy job');
 assert.ok(r.loads>0,'image bytes were requested on demand');assert.ok(r.refs,'results keep stored image references');
 assert.deepEqual(errors,[]);
 console.log('PASS: stored-image sync job runs in the Worker with on-demand image bytes, matches the main-thread result; longest UI gap '+Math.round(r.gap)+' ms.');
}finally{await browser.close();server.close()}})().catch(e=>{console.error(e);process.exit(1)});
