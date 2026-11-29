const assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const body=(workspace)=>workspace?.boards?.find(board=>board.id==='root')?.cards[0]?.body;
const baseline=process.env.SYNC_BASELINE;
const source=baseline&&execFileSync('git',['show',baseline+':app/src/main/assets/auto-sync.js'],{encoding:'utf8'});

async function scenario(browser,url,latency){
 const files=[],wire=[];
 async function device(name){
  const page=await browser.newPage({viewport:{width:1280,height:960}});
  if(source)await page.route('**/auto-sync.js',route=>route.fulfill({contentType:'text/javascript',body:source}));
  await page.exposeFunction('mockLatencyDrive',async request=>{
   const event={name,op:request.op,fileId:request.fileId,text:request.snapshot,start:Date.now(),up:Buffer.byteLength(JSON.stringify(request)),down:0};
   wire.push(event);
   await sleep(latency);
   let result;
   switch(request.op){
    case 'connect':case 'session':result={connected:true,accountId:'synthetic-account',features:['drive-changes-v1','fast-transfer-v3']};break;
    case 'changes':{
     const cursor=String(files.length),since=request.pageToken;
     result=since?{cursor,files:files.slice(Number(since)).filter(file=>file.appProperties.protocol==='auto-v1').map(({text,...file})=>file)}:{bootstrap:true,cursor};
     break;
    }
    case 'list':result={files:files.filter(file=>!request.dataset||file.appProperties.dataset===request.dataset).map(({text,...file})=>file)};break;
    case 'upload':result=upload(request);break;
    case 'download':result=download(request);break;
    case 'batch':result={results:request.requests.map(item=>({result:item.op==='upload'?upload(item):download(item)}))};break;
    default:throw Error(request.op);
   }
   event.end=Date.now();
   if(request.op==='upload')event.uploadId=result.id;
   event.down=Buffer.byteLength(JSON.stringify(result));
   return result;
  });
  await page.addInitScript(name=>{
   window.syncPhases=[];
   let diagnostics;
   Object.defineProperty(window,'SilverlightSyncDiagnostics',{configurable:true,get:()=>diagnostics,set:api=>{
    diagnostics=api;
    const create=api.create;
    api.create=options=>{
     const instance=create(options),stage=instance.stage;
     instance.stage=(code,counts)=>{
      if(window.syncPhases.at(-1)?.code!==code)window.syncPhases.push({code,at:Date.now()});
      return stage(code,counts);
     };
     return instance;
    };
   }});
   const referenceBoards=Array.from({length:24},(_,i)=>({id:'image-'+i,title:'Reference '+i,cards:[{id:'photo-'+i,kind:'image',imageData:'data:image/png;base64,'+i.toString(36).padStart(2,'0')+'A'.repeat(128*1024),x:0,y:0}],connections:[]}));
   if(!localStorage.seeded){
    localStorage.seeded='1';
    localStorage.setItem('openboard.v1',JSON.stringify({boards:name==='A'?[{id:'root',title:'Shared project',cards:[{id:'note',kind:'text',title:'Note',body:'Initial',x:100,y:100}],connections:[]},...referenceBoards]:[],tabs:[],views:{}}));
   }
   window.SilverlightNative={postMessage:async raw=>{
    const {channel,id,...request}=JSON.parse(raw);
    try{const result=await mockLatencyDrive(request);SilverlightNative.onmessage({data:JSON.stringify({channel,id,result})})}
    catch(error){SilverlightNative.onmessage({data:JSON.stringify({channel,id,error:error.message})})}
   }};
  },name);
  await page.goto(url);
  await page.waitForFunction(()=>typeof document.querySelector('#driveSync')?.onclick==='function');
  await page.evaluate(()=>{
   const store=SilverlightAssetStore,write=store.write;
   window.durable={};
   store.write=async function(db,entries,...args){
    const root=entries.find(([key])=>key==='main')?.[1].state?.boards.find(board=>board.id==='root');
    const text=root&&SilverlightAssets.inspectBoard(root).cards[0]?.body;
    const result=await write.call(this,db,entries,...args);
    if(text){
     const plain=text.replace(/^silverlight-rich-v1:/,'').replace(/<[^>]+>/g,'');
     window.durable[plain]??=Date.now();
    }
    return result;
   };
  });
  return page;
 }
 function upload({snapshot:text}){
  const data=JSON.parse(text),id=String(files.length+1),part=data.format==='silverlight-part-v2';
  files.push({id,createdTime:new Date().toISOString(),text,appProperties:{protocol:part?'part-v2':'auto-v1',dataset:data.auto?.dataset,revision:data.revision}});
  return {id};
 }
 function download({fileId}){return {snapshot:files.find(file=>file.id===fileId).text}}
 async function enable(page,join){
  await page.locator('#driveSync').click();
  await page.locator('#autoEnable').click();
  await page.locator(join?'#autoGroups button':'#autoEnableConfirm').first().click();
  await page.waitForFunction(()=>document.querySelector('#driveSync').dataset.syncKind==='synced',null,{timeout:60000});
 }
 async function edit(page,value){
  await page.locator('[data-card="note"]').dispatchEvent('contextmenu',{clientX:400,clientY:300});
  await page.getByRole('menuitem',{name:'Edit note',exact:true}).click();
  await page.locator('.richEditor').fill(value);
  const clicked=Date.now();
  await page.locator('#confirm').click();
  return clicked;
 }
 const a=await device('A'),b=await device('B');
 try{
  const boot=Date.now();
  await enable(a,false);
  await enable(b,true);
  const initial={ms:Date.now()-boot,calls:wire.length,bytes:wire.reduce((n,event)=>n+event.up+event.down,0)};
  assert.equal((await require('./read-workspace.cjs')(b)).boards.length,25);
  for(const page of [a,b])await page.locator('[data-board="root"]').evaluate(button=>button.click());
  const samples=[];
  for(let i=0;i<6;i++){
   if(i===0||i===3)await sleep(2700);
   const sender=i%2?a:b,receiver=i%2?b:a,from=i%2?'A':'B',value='Edit '+i;
   const start=await edit(sender,value);
   await receiver.waitForFunction(value=>window.durable[value]&&document.querySelector('[data-card="note"] .noteBody')?.textContent===value,value,{timeout:18000}).catch(async error=>{
    console.log(await receiver.evaluate(()=>({durable,body:document.querySelector('[data-card="note"] .noteBody')?.textContent,status:document.querySelector('#driveSync')?.title})));
    throw error;
   });
   const applied=await receiver.evaluate(value=>window.durable[value],value);
   assert.ok(body(await require('./read-workspace.cjs')(receiver)).includes(value));
   const saved=await sender.evaluate(value=>window.durable[value],value);
   const requests=wire.filter(event=>event.start>=start&&event.start<applied);
   const published=requests.find(event=>event.name===from&&event.op==='upload'&&event.text.includes(value));
   const firstDownload=requests.find(event=>event.name!==from&&event.op==='download'&&event.fileId===published?.uploadId);
   assert.ok(saved&&published&&firstDownload);
   const phases=(await receiver.evaluate(()=>window.syncPhases)).filter(phase=>phase.at>=firstDownload.start&&phase.at<applied);
   const verifying=phases.find(phase=>phase.code==='verify'||phase.code==='worker')?.at;
   const merging=phases.find(phase=>phase.code==='merge'||phase.code==='projection')?.at;
   const saving=phases.find(phase=>phase.code==='saving')?.at;
   samples.push({direction:from,clickToDurableMs:applied-start,savedToDurableMs:applied-saved,
    prepareMs:published.start-saved,uploadMs:published.end-published.start,
    discoverMs:firstDownload.start-published.end,receiveAndSaveMs:applied-firstDownload.start,
    ...(verifying&&merging&&saving?{receiveMs:verifying-firstDownload.start,verifyMs:merging-verifying,mergeMs:saving-merging,saveMs:applied-saving}:{}),
    calls:requests.length,bytes:requests.reduce((n,event)=>n+event.up+event.down,0)});
  }
  await b.context().setOffline(true);
  await edit(a,'Rapid first');
  await edit(a,'Rapid final');
  await a.waitForFunction(()=>Boolean(window.durable['Rapid final']));
  assert.equal(await b.evaluate(()=>Boolean(window.durable['Rapid final'])),false);
  await b.context().setOffline(false);
  await b.waitForFunction(()=>window.durable['Rapid final']&&document.querySelector('[data-card="note"] .noteBody')?.textContent==='Rapid final',null,{timeout:30000});
  return {latency,initial,samples};
 }finally{await a.close();await b.close()}
}

(async()=>{
 const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({channel:'msedge',headless:true});
 try{for(const latency of [40,250])console.log(JSON.stringify(await scenario(browser,server.url,latency)))}
 finally{await browser.close();await server.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
