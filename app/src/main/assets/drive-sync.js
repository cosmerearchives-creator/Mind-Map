/* Manual transfer milestone: immutable cloud snapshots, explicit restore, no auto-merge. */
window.installDriveSync=function(app){
 'use strict';
 const core=window.SilverlightSync,pending=new Map();let uploadState=null;let busy=false,connected=false,status='Ready';
 let features=[];const native=window.SilverlightNative||window.chrome?.webview;
 function receive(event){
  let response;
  try{response=typeof event.data==='string'?JSON.parse(event.data):event.data}catch{return}
  if(response?.channel!=='silverlight-drive')return;
  const request=pending.get(response.id);
  if(!request)return;
  if(response.progress){
   const bytes=response.progress.bytes;
   if(request.download&&Number.isSafeInteger(bytes)&&bytes>request.bytes){
    request.bytes=bytes;
    request.arm();
    try{request.onProgress?.({phase:'receiving',bytes})}catch{}
   }
   return;
  }
  pending.delete(response.id);
  clearTimeout(request.timer);
  if(typeof response.result?.connected==='boolean')connected=response.result.connected;
  if(response.error)request.reject(Error(response.error));
  else{
   if(response.result?.features)features=response.result.features;
   request.resolve(response.result);
  }
 }
 if(window.SilverlightNative)window.SilverlightNative.onmessage=receive;else native?.addEventListener('message',receive);
 function rawRequest(op,args={},onProgress){
  if(!native)return Promise.reject(Error('Google Drive transfers require the Android or Windows app.'));
  return new Promise((resolve,reject)=>{
   const id=crypto.randomUUID();
   const download=op==='download'||(op==='batch'&&args.requests?.every(r=>r.op==='download'));
   const request={resolve,reject,download,onProgress,bytes:0,arm(){
    clearTimeout(request.timer);
    request.timer=setTimeout(()=>{
     pending.delete(id);
     reject(Error(download?'Drive download timed out waiting for the app to respond.':'The request timed out. Your local workspace is unchanged; check Drive snapshots before retrying an upload.'));
    },240000);
   }};
   pending.set(id,request);
   request.arm();
   const message={channel:'silverlight-drive',id,op,...args};
   try{native.postMessage(window.SilverlightNative?JSON.stringify(message):message)}catch(error){
    clearTimeout(request.timer);
    pending.delete(id);
    reject(error);
   }
  });
 }
 function text(message){let el=document.querySelector('#driveStatus');if(!el){const dialog=document.querySelector('#modalRoot .modal');if(dialog){el=document.createElement('p');el.id='driveStatus';el.setAttribute('role','status');dialog.append(el)}}if(el)el.textContent=message}
 function uploadProgress(event){uploadState=event;drawUploadProgress()}
 function drawUploadProgress(){if(!uploadState)return;let panel=document.querySelector('#driveUploadProgress');if(!panel){const anchor=document.querySelector('#driveStatus');if(!anchor)return;panel=document.createElement('section');panel.id='driveUploadProgress';panel.className='driveUploadProgress';panel.innerHTML='<label for="driveUploadBar">Workspace copy upload</label><progress id="driveUploadBar" max="100" aria-label="Workspace copy upload"></progress><p id="driveUploadCaption" role="status" aria-live="polite"></p>';anchor.after(panel)}const p=uploadState,bar=panel.querySelector('progress'),caption=panel.querySelector('p'),measurable=p.total>0,percent=measurable?Math.floor(100*p.completed/p.total):null;panel.dataset.phase=p.phase;if(measurable){bar.value=percent;bar.setAttribute('aria-valuetext',percent+'% of upload steps complete')}else if(p.phase==='error'){bar.value=0;bar.setAttribute('aria-valuetext','Upload failed')}else{bar.removeAttribute('value');bar.removeAttribute('aria-valuetext')}caption.textContent=p.phase==='error'?'Upload failed: '+p.message:p.phase==='done'?'Upload complete · 100%':p.phase==='images'?'Loading local images…':p.phase==='processing'?'Processing workspace…':p.phase==='preparing'?'Preparing workspace…':p.phase==='checking'?'Checking reusable image and workspace parts…':p.phase==='finishing'?'Finishing · saving the workspace copy…':measurable?`Uploading · ${percent}% · ${p.completed} of ${p.total} steps complete${p.reused?' · '+p.reused+' reused parts':''}`:'Uploading workspace…';}
 const progressStyle=document.createElement('style');progressStyle.textContent='.driveUploadProgress{padding:12px;margin:12px 0;border:1px solid #dfded6;border-radius:10px;background:#f2eef7}.driveUploadProgress label{font-weight:650}.driveUploadProgress progress{display:block;width:100%;height:22px;margin:9px 0;accent-color:#665b85}.driveUploadProgress p{margin:4px 0;font-size:13px}.driveUploadProgress[data-phase=error]{border-color:#b24848}';document.head.append(progressStyle);

 async function run(fn){if(busy)return;if(auto.isRunning()){text('Automatic sync is running. Please try again in a moment.');return;}busy=true;const button=document.querySelector('#driveSync'),previous={text:button.textContent,title:button.title,state:button.dataset.state,kind:button.dataset.syncKind};let failed=false;button.dataset.state='Syncing';button.dataset.syncKind='syncing';button.textContent='↻';button.title='Transferring with Google Drive';button.setAttribute('aria-label',button.title);document.querySelectorAll('#modalRoot [data-drive-action]').forEach(el=>el.disabled=true);try{await fn()}catch(e){failed=true;if(uploadState&&!['done','error'].includes(uploadState.phase))uploadProgress({...uploadState,phase:'error',message:e.message});status=e.message;text(status);button.dataset.state='Needs attention';button.dataset.syncKind='error';button.textContent='⚠';button.title=status;button.setAttribute('aria-label',status)}finally{busy=false;if(!failed&&button.dataset.state==='Syncing'){button.textContent=previous.kind==='error'?'☁':previous.text;button.title=previous.kind==='error'?'Google Drive transfers':previous.title;button.dataset.state=previous.kind==='error'?'Ready':previous.state||'';button.dataset.syncKind=previous.kind==='error'?'off':previous.kind||'';button.setAttribute('aria-label',button.title)}document.querySelectorAll('#modalRoot [data-drive-action]').forEach(el=>el.disabled=false)}}
 async function list(args={}){let files=[],pageToken='';do{const r=await rawRequest('list',{pageToken,...args});files.push(...r.files);pageToken=r.nextPageToken||'';if(files.length>100000)throw Error('Too many cloud snapshots to list safely.')}while(pageToken);return files}
 async function changes(args={}){if(!features.includes('drive-changes-v1'))return null;let pageToken=args.pageToken||'',files=[],cursor='';do{const r=await rawRequest('changes',{...args,pageToken});if(r.bootstrap)return r;files.push(...r.files);if(files.length>10000)throw Error('Too many changes to read safely.');pageToken=r.nextPageToken||'';cursor=r.cursor||cursor;}while(pageToken);if(!cursor)throw Error('Drive did not return a changes cursor.');return {files,cursor};}
 const legacy=installAssetTransfer(rawRequest,list,{checkpoints:app.checkpoints}),request=installFastAssetTransfer(legacy,rawRequest,list,{supported:()=>features.includes('fast-transfer-v3'),batchSize:()=>features.includes('parallel-parts-v2')?8:3,cache:app.transferCache,checkpoints:app.checkpoints});
 function show(){app.modal('Google Drive transfers',`<p id="driveStatus" role="status"></p><div id="driveSnapshots"></div>`, '<button id="driveClose" class="outline">Close</button><button id="driveRecovery" data-drive-action class="outline">Local recovery</button><button id="driveDisconnect" data-drive-action class="outline">Sign out on this PC</button><button id="driveConnect" data-drive-action class="outline">Connect Google</button><button id="driveList" data-drive-action class="outline">View cloud copies</button><button id="driveUpload" data-drive-action class="primary">Upload this device</button>');document.querySelector('#modalRoot .modal').dataset.syncMonitor='true';text(status);drawUploadProgress();document.querySelector('#driveClose').onclick=app.close;auto.decorate();if(busy)document.querySelectorAll('#modalRoot [data-drive-action]').forEach(el=>el.disabled=true);
 document.querySelector('#driveDisconnect').hidden=!window.chrome?.webview||!connected;
 document.querySelector('#driveDisconnect').onclick=()=>run(async()=>{await auto.pause();await request('disconnect');connected=false;status='Signed out on this PC. Local changes are saved; Connect Google to reconnect.';show()});
 document.querySelector('#driveConnect').onclick=()=>run(async()=>{text('Opening Google sign-in…');await request('connect');connected=true;status='Connected. Google authorization is remembered securely on this device.';show()});
 document.querySelector('#driveUpload').onclick=()=>run(async()=>{if(!app.ready())throw Error('Wait for local storage to finish loading, or resolve the storage error before uploading.');uploadProgress({phase:'preparing'});text('Preparing complete workspace…');const snapshot=await core.create(app.getState(),'device');const count=core.summary(snapshot.workspace);uploadState=null;app.modal('Upload workspace copy',`<p>Upload ${count.boards} BOARDS and ${count.stickies} STICKIES, including images and connections? Existing cloud copies will be kept.</p>`,'<button id="driveCancelUpload" data-drive-action class="outline">Cancel</button><button id="driveConfirmUpload" data-drive-action class="primary">Upload copy</button>');document.querySelector('#driveCancelUpload').onclick=show;document.querySelector('#driveConfirmUpload').onclick=()=>run(async()=>{text('Uploading…');await request('upload',{snapshot,onProgress:uploadProgress});status='Cloud copy uploaded at '+new Date().toLocaleString()+'.';show()})});
 document.querySelector('#driveList').onclick=()=>run(async()=>{text('Reading cloud snapshots…');const files=await list();const root=document.querySelector('#driveSnapshots');if(!root)return;root.innerHTML='';for(const file of files.filter(f=>!['auto-v1','part-v2'].includes(f.appProperties?.protocol)).sort((a,b)=>String(b.createdTime).localeCompare(String(a.createdTime)))){const button=document.createElement('button');button.className='outline';button.dataset.driveAction='';button.style.cssText='display:block;margin:8px 0;width:100%;text-align:left';button.textContent=new Date(file.createdTime).toLocaleString()+' · '+(file.appProperties?.platform||'device')+' · '+(file.appProperties?.boards||'?')+' BOARDS';button.onclick=()=>run(async()=>{text('Downloading and checking snapshot…');const before=SilverlightAssets.fingerprint(app.getState());const r=await request('download',{fileId:file.id,objectResult:true,lazyResult:true});const w=await core.verify((typeof r.snapshot==='string'?JSON.parse(r.snapshot):r.snapshot));review(w,before,false)});root.append(button)}status=files.length?'Choose a copy to review before restoring.':'No cloud copies yet. Upload from the device holding your BOARDS first.';text(status)});
 document.querySelector('#driveRecovery').onclick=()=>run(async()=>{const records=await app.recoveries();const root=document.querySelector('#driveSnapshots');root.innerHTML='';for(const record of records){const button=document.createElement('button');button.className='outline';button.textContent='Recover workspace before '+new Date(record.savedAt).toLocaleString();button.onclick=()=>run(async()=>{const before=SilverlightAssets.fingerprint(app.getState()),w=await app.readRecovery(record.key);review(core.workspace(w),before,true)});root.append(button)}text(records.length?'Choose a local recovery copy.':'No recovery copies have been needed yet.')});compactDriveControls(document.querySelector('#modalRoot .modal'),connected);
 }
 function review(w,before,local){const count=core.summary(w),current=core.summary(app.getState());app.modal(local?'Review local recovery':'Review cloud restore',`<p>Incoming: ${count.boards} BOARDS and ${count.stickies} STICKIES.</p><p>This device: ${current.boards} BOARDS and ${current.stickies} STICKIES.</p><p>Restore replaces the complete workspace on this device, including deletions. It does not merge edits. A recovery copy of the current workspace will be saved before replacement. Other devices and cloud copies stay as they are.</p>`,'<button id="driveCancelRestore" class="outline">Cancel</button><button id="driveConfirmRestore" class="primary">Save recovery copy and restore</button>');document.querySelector('#driveCancelRestore').onclick=show;document.querySelector('#driveConfirmRestore').onclick=()=>run(async()=>{if(SilverlightAssets.fingerprint(app.getState())!==before)throw Error('This workspace changed during review. Open the snapshot again before restoring.');await auto.pause();await app.apply(w,before);status='Restored successfully. Your previous workspace is available under Local recovery.';show()})}
 const auto=installAutoSync(app,{request,list,changes,optimized:()=>features.includes('fast-transfer-v3'),isManualBusy:()=>busy,show});
 document.querySelector('#driveSync').onclick=show;return auto;
};
