/* Verified sparse transfers layered over the legacy backup/restore transport. */
window.installFastAssetTransfer=function(legacy,raw,list,options){'use strict';options=options||{};
 const A=SilverlightAssets,D=SilverlightDelta,heads=new Map(),documents=new Map(),scopes=new Map(),catalogs=new Map(),verified=new WeakSet(),checkpointedAssets=new Map(),verifiedParts=new Set();
// Parts are content-addressed: a part hashed once this session need not be hashed again when the image is assembled.
const partSeen=(account,revision)=>verifiedParts.has(account+':'+revision),partVerified=(account,revision)=>{if(verifiedParts.size>200000)verifiedParts.clear();verifiedParts.add(account+':'+revision)};

 function remember(cache,key,entry,limit){
  cache.delete(key);
  cache.set(key,entry);
  while(cache.size>limit)cache.delete(cache.keys().next().value);
 }
 const hash=x=>A.stream.hashJSON(x,true),partition=args=>(args.expectedAccount||'')+':'+(args.dataset||'');
 const get=async(args,key)=>options.cache?.get(args.expectedAccount||'',key);
 const put=async(args,key,value)=>options.cache?.put(args.expectedAccount||'',key,value);
 function scopeKey(snapshot){return A.hash(JSON.stringify((snapshot.auto?.records||[]).map(r=>r.id).sort()))}
 async function saveCatalog(args,assets){const key=partition(args),previous=catalogs.get(key)||{},all=new Map(Object.entries(previous));for(const [id,entry]of Object.entries(assets)){all.delete(id);all.set(id,entry)}while(all.size>4096)all.delete(all.keys().next().value);let value=Object.fromEntries(all);if(A.logicalSize(value)>4*1024*1024)return;catalogs.set(key,value);if(D.equal(previous,value))return;await put(args,'assets:'+args.dataset,{assets:value,checksum:await hash(value)})}
 async function basis(args,id){const saved=await get(args,id);if(!saved?.cacheDocument)return saved;const entry=await get(args,'document:'+saved.fileId);return entry?.fileId===saved.fileId&&entry.documentHash===saved.documentHash?entry:null}
 async function saveEntry(args,entry,scope){verified.add(entry);heads.set(partition(args),entry);if(A.logicalSize(entry.document)<=32*1024*1024){
  remember(documents,partition(args)+':'+entry.fileId,entry,2);
  remember(scopes,partition(args)+':'+scope,entry,4);
 }const alias={cacheDocument:true,fileId:entry.fileId,documentHash:entry.documentHash},writes=[['document:'+entry.fileId,entry],['head:'+args.dataset,alias],['scope:'+args.dataset+':'+scope,alias]];if(options.cache?.putMany)await options.cache.putMany(args.expectedAccount||'',writes);else for(const [id,value]of writes)await put(args,id,value)}
 const checkpoint=()=>{const e=Error('Checkpoint deferred for saved edits.');e.deferred=true;throw e};
 // Parts per native request. Apps reporting parallel-parts-v2 accept up to 8; older ones 3.
const batchSize=()=>Math.max(1,Math.min(8,options.batchSize?.()||3));
async function batch(jobs,args){const out=[],wire={silent:args.silent,expectedAccount:args.expectedAccount},size=batchSize();for(let at=0;at<jobs.length;at+=size){args.checkContinue?.();if(args.shouldContinue&&!args.shouldContinue())checkpoint();const group=jobs.slice(at,at+size);if(group.length===1)out.push(await raw(group[0].op,{...wire,...group[0].args},args.onProgress));else{const r=await raw('batch',{...wire,requests:group.map(j=>({op:j.op,...j.args}))},args.onProgress);if(r.results?.length!==group.length)throw Error('Incomplete transfer batch.');for(const item of r.results){if(item.error)throw Error(item.error);out.push(item.result)}}}return out}
 async function pack(value,known){const assets={},data={},seen=new Map();let visited=0,yieldAt=performance.now();
  async function visit(v){if(++visited%512===0&&performance.now()-yieldAt>=8){await new Promise(r=>setTimeout(r,0));yieldAt=performance.now()}v=A.resolve(v);if(A.diskRef(v)){const id=v.slice(18);if(known[id])assets[id]=known[id];else data[id]=v;return {__silverlightAsset:id}}
   if(typeof v==='string'&&v.startsWith('data:image/')){let id=seen.get(v);if(!id){id=await A.hash(v);seen.set(v,id)}if(known[id])assets[id]=known[id];else data[id]=v;return {__silverlightAsset:id}}
   if(Array.isArray(v)){const out=[];for(const x of v)out.push(await visit(x));return out}if(v&&typeof v==='object'){const out={};for(const [k,x]of Object.entries(v)){if(['__proto__','prototype','constructor'].includes(k))throw Error('Invalid transfer property.');if(x!==undefined)out[k]=await visit(x)}return out}return v;
  }return {document:await visit(value),assets,data};
 }
 async function upload(args){const {onProgress,shouldContinue,checkContinue,...wire}=args,notify=e=>{try{onProgress?.(e)}catch{}},key=partition(args);notify({phase:'preparing'});
  const original=typeof args.snapshot==='string'?JSON.parse(args.snapshot):args.snapshot,scope=await scopeKey(original),scopeId=key+':'+scope;notify({phase:'transferList'});
  const files=await list({silent:true,expectedAccount:args.expectedAccount}),available=new Set(files.map(f=>f.id)),partFiles=new Map(files.filter(f=>f.appProperties?.protocol==='part-v2').map(f=>[f.id,f.appProperties.revision])),known=new Map([...partFiles].map(([id,revision])=>[revision,id]));
  notify({phase:'transferBasis'});let base=scopes.get(scopeId)||await basis(args,'scope:'+args.dataset+':'+scope)||heads.get(key)||await basis(args,'head:'+args.dataset);if(base&&(!available.has(base.fileId)||base.document?.auto?.dataset!==args.dataset||(!verified.has(base)&&await hash(base.document)!==base.documentHash)))base=null;if(base)verified.add(base);
  notify({phase:'transferCatalog'});let catalog=catalogs.get(key);if(!catalog){const saved=await get(args,'assets:'+args.dataset);catalog=saved?.assets&&!Array.isArray(saved.assets)&&A.logicalSize(saved.assets)<=4*1024*1024&&await hash(saved.assets)===saved.checksum?saved.assets:{};catalogs.set(key,catalog)}
  const validAssets={};for(const [id,entry]of Object.entries({...catalog,...(base?.assets||{})}))if(/^[a-f0-9]{64}$/.test(id)&&entry?.name===id&&Array.isArray(entry.parts)&&entry.parts.every(p=>partFiles.get(p.id)===p.revision&&/^[a-f0-9]{64}$/.test(p.revision)&&Number.isSafeInteger(p.length)&&p.length>=0&&p.length<=1048576)&&entry.length===entry.parts.reduce((n,p)=>n+p.length,0))validAssets[id]=entry;
  notify({phase:'transferPack'});const packed=await pack(original,validAssets);if(shouldContinue&&!shouldContinue())checkpoint();
  // Old copies can be cleaned up after 30 days. Never build a delta on a base this device has held for over 7 days.
  if(base&&!(Date.now()-(base.at||0)<7*86400000))base=null;
  notify({phase:'transferDiff'});const patch=base&&!args.checkpoint?(D.diff(base.document,packed.document)||{object:{},remove:[]}):null;
  const delta=base&&!args.checkpoint&&A.logicalSize(patch)<A.logicalSize(packed.document)*.7;
  let payload=delta?patch:packed.document,parts=0,reused=0;const assets={...packed.assets};
  async function pieces(name,value,json=false){const refs=[],group=[],chunkSize=1024*1024;let pending='';
   async function flush(){if(!group.length)return;checkContinue?.();if(shouldContinue&&!shouldContinue())checkpoint();const missing=[];for(const job of group){job.revision=await A.hash(job.data);job.id=known.get(job.revision);if(job.id)reused++;else missing.push({op:'upload',args:{snapshot:JSON.stringify({format:'silverlight-part-v2',workspace:{boards:[]},revision:job.revision,data:job.data})}})}const uploaded=await batch(missing,{...wire,shouldContinue,checkContinue});let i=0;for(const job of group){if(!job.id){job.id=uploaded[i++]?.id;if(!job.id)throw Error('Drive did not confirm a transfer part.');known.set(job.revision,job.id)}if(options.checkpoints)await options.checkpoints.put(args.expectedAccount||'','upload:'+job.revision,{id:job.id,revision:job.revision,length:job.data.length});refs.push({id:job.id,revision:job.revision,length:job.data.length});parts++;notify({phase:'uploading',completed:parts,reused})}group.length=0}
   for(const chunk of json?A.stream.json(value):A.stream.textChunks(value)){pending+=chunk;while(pending.length>=chunkSize){group.push({data:pending.slice(0,chunkSize)});pending=pending.slice(chunkSize);if(group.length===3)await flush()}}if(pending)group.push({data:pending});await flush();return {name,length:refs.reduce((n,p)=>n+p.length,0),parts:refs};
  }
  for(const [id,source]of Object.entries(packed.data)){try{assets[id]=await pieces(id,await A.load(source))}finally{A.releaseOriginal(source)}}
  let documentParts=null;if(A.logicalSize(payload)>128*1024){documentParts=await pieces('document',payload,true);payload=null}
  checkContinue?.();if(shouldContinue&&!shouldContinue())checkpoint();
  const assetChanges=delta?Object.fromEntries(Object.entries(assets).filter(([id,entry])=>!D.equal(base.assets[id],entry))):assets;
  notify({phase:'transferHash'});const manifest={format:'silverlight-transfer-v3',originalFormat:'silverlight-auto-v1',workspace:{boards:[]},auto:{dataset:args.dataset,device:packed.document.auto.device,checkpoint:!delta},revision:packed.document.revision,base:delta?{id:base.fileId,hash:base.documentHash}:null,payload,documentParts,assets:assetChanges,assetIds:[...A.refs(packed.document)].sort(),documentHash:await hash(packed.document),depth:delta?(base.depth||0)+1:0};
  manifest.checksum=await hash(manifest);notify({phase:'uploading',completed:parts,total:parts+1,reused});const result=await raw('upload',{...wire,snapshot:JSON.stringify(manifest)});if(!result?.id)throw Error('Drive did not confirm the sync manifest.');notify({phase:'finishing',completed:parts+1,total:parts+1,reused});
  const entry={fileId:result.id,document:packed.document,documentHash:manifest.documentHash,assets,depth:manifest.depth,at:Date.now()};await saveEntry(args,entry,scope);await saveCatalog(args,assets);notify({phase:'done',completed:parts+1,total:parts+1,reused});return {...result,checkpoint:!delta,depth:entry.depth};
 }
 async function download(args){const notify=e=>{try{args.onProgress?.(e)}catch{}},cacheKey=id=>partition(args)+':'+id;
  let listed=null;async function authorize(){if(!listed)listed=new Set((await list({silent:true,expectedAccount:args.expectedAccount})).map(f=>f.id));return listed}
  async function readParts(entry,onPart=null){if(!entry||!Array.isArray(entry.parts)||entry.parts.length>16384||!Number.isSafeInteger(entry.length)||entry.length<0)throw Error('Invalid transfer entry.');const values=[],size=batchSize();let length=0;
   for(let at=0;at<entry.parts.length;at+=size){args.checkContinue?.();const group=entry.parts.slice(at,at+size),texts=new Array(group.length),missing=[];for(let n=0;n<group.length;n++){const p=group[n];if(!/^[a-f0-9]{64}$/.test(p.revision)||!Number.isInteger(p.length)||p.length<0||p.length>1048576)throw Error('Invalid transfer part.');const saved=options.checkpoints?await options.checkpoints.get(args.expectedAccount||'','part:'+p.revision):await get(args,'part:'+p.revision);if(typeof saved==='string'&&saved.length===p.length&&(partSeen(args.expectedAccount||'',p.revision)||await A.hash(saved)===p.revision)){partVerified(args.expectedAccount||'',p.revision);texts[n]=saved}else missing.push({n,p})}
    if(missing.length){await authorize();if(missing.some(j=>!listed.has(j.p.id)))throw Error('A transfer part is missing. Local changes are kept.');const results=await batch(missing.map(j=>({op:'download',args:{fileId:j.p.id}})),args),saves=[];for(let n=0;n<missing.length;n++){notify({phase:'verify'});const j=missing[n],value=JSON.parse(results[n].snapshot);if(value.format!=='silverlight-part-v2'||typeof value.data!=='string'||value.data.length!==j.p.length||value.revision!==j.p.revision||await A.hash(value.data)!==j.p.revision)throw Error('Transfer checksum failed.');partVerified(args.expectedAccount||'',j.p.revision);texts[j.n]=value.data;saves.push(['part:'+j.p.revision,value.data])}
    // One transaction and one capacity check per group instead of per part.
    if(options.checkpoints?.putMany)await options.checkpoints.putMany(args.expectedAccount||'',saves);else for(const [key,data]of saves){if(options.checkpoints)await options.checkpoints.put(args.expectedAccount||'',key,data);else await put(args,key,data)}}
    notify({phase:'verify'});for(const value of texts){length+=value.length;if(onPart)await onPart(value);else values.push(value)}notify({phase:'downloading',completed:Math.min(at+size,entry.parts.length),total:entry.parts.length})
   }if(length!==entry.length)throw Error('Transfer is incomplete.');return values;
  }
  async function metadata(id){const cached=documents.get(cacheKey(id))||await get(args,'document:'+id);if(cached&&(verified.has(cached)||await hash(cached.document)===cached.documentHash)){verified.add(cached);return cached}return null}
  const chain=[],seen=new Set();let id=args.fileId,base=null;
  while(!base){args.checkContinue?.();if(seen.has(id)||seen.size>=4096)throw Error('Invalid sync dependency chain.');seen.add(id);base=await metadata(id);if(base)break;
   if(chain.length)await authorize();const response=await raw('download',{silent:args.silent,expectedAccount:args.expectedAccount,fileId:id},args.onProgress),manifest=JSON.parse(response.snapshot);
   if(manifest.format!=='silverlight-transfer-v3'){
    const restored=await legacy('download',{...args,fileId:id,objectResult:true,prefetched:response}),snapshot=typeof restored.snapshot==='string'?JSON.parse(restored.snapshot):restored.snapshot;return chain.length?Promise.reject(Error('A delta base is not a verified v3 checkpoint.')):{snapshot:args.objectResult?snapshot:JSON.stringify(snapshot)};
   }
   const {checksum,...signed}=manifest;if(await hash(signed)!==checksum||manifest.auto?.dataset!==args.dataset&&args.dataset||manifest.originalFormat!=='silverlight-auto-v1'||!Array.isArray(manifest.assetIds))throw Error('Sync manifest checksum or workspace mismatch.');chain.push({id,manifest});if(!manifest.base)break;id=manifest.base.id;
  }
  while(chain.length){const {id,manifest:m}=chain.pop();let payload=m.payload;if(m.documentParts){const parser=new A.stream.Parser();await readParts(m.documentParts,text=>parser.write(text));payload=parser.finish()}
   if(m.base&&(!base||base.documentHash!==m.base.hash))throw Error('Sync delta base checksum mismatch.');const document=m.base?D.apply(base.document,payload):payload;if(await hash(document)!==m.documentHash)throw Error('Reconstructed sync checksum failed.');const assets={...(m.base?base.assets:{}),...m.assets};if(m.assetIds.some(k=>!assets[k]||!/^[a-f0-9]{64}$/.test(k)))throw Error('A sync image entry is missing.');base={fileId:id,document,documentHash:m.documentHash,assets,depth:m.depth||0,at:Date.now()};verified.add(base);if(A.logicalSize(base.document)<=32*1024*1024)remember(documents,cacheKey(id),base,2);await put(args,'document:'+id,base);
  }
  let snapshot;
  if(args.lazyResult&&options.checkpoints){const sizes={};let checked=0;const ids=[...A.refs(base.document)];
   // Fetch every missing image part first, many parts per request across images, instead of one image at a time.
   {const parts=[],revisions=new Set();for(const id of ids){const entry=base.assets[id];if(!entry||!Array.isArray(entry.parts)||checkpointedAssets.get((args.expectedAccount||'')+':'+id)===entry.length)continue;for(const p of entry.parts)if(p&&!revisions.has(p.revision)){revisions.add(p.revision);parts.push(p)}}
    for(let at=0;at<parts.length;at+=16384){const slice=parts.slice(at,at+16384);await readParts({parts:slice,length:slice.reduce((n,p)=>n+(Number.isInteger(p.length)?p.length:0),0)},()=>{})}}const ready=[],saveReady=async()=>{if(!ready.length)return;const items=ready.splice(0);if(options.checkpoints.assetMany)await options.checkpoints.assetMany(args.expectedAccount||'',items.map(([id,parts,length])=>[id,parts,length]));else for(const [id,parts,length] of items)await options.checkpoints.asset(args.expectedAccount||'',id,parts,length);for(const [id,,length,seenKey] of items){sizes[id]=length;checkpointedAssets.set(seenKey,length);notify({phase:'verify',completed:++checked,total:ids.length})}};
for(const id of ids){const entry=base.assets[id];if(!entry)throw Error('Missing image entry.');
   // Images are content-addressed: one verified this session need not be read and hashed again for every later snapshot.
   const seenKey=(args.expectedAccount||'')+':'+id;if(checkpointedAssets.get(seenKey)===entry.length&&A.assetBytes?.('silverlight-asset:'+id)===entry.length){sizes[id]=entry.length;continue}
   // A single-part image whose part revision is the image hash is fully verified by readParts.
   if(entry.parts?.length===1&&entry.parts[0].revision===id)await readParts(entry,()=>{});else{// Hash the assembled image with the native digest; fall back to the streaming hash if the text split across parts differently.
const texts=await readParts(entry);if(await A.stream.hashChunks(texts)!==id){const sha=new A.stream.TextSHA256();for(const text of texts)sha.update(text);if(sha.digest()!==id)throw Error('Image checksum failed.')}}
   ready.push([id,entry.parts,entry.length,seenKey]);if(ready.length>=64)await saveReady()}await saveReady();snapshot=A.lazyDocument(base.document,sizes,()=>{throw Error('Verified image checkpoint is unavailable.')})}
  else {const assets={};for(const asset of A.refs(base.document)){try{const local=await A.load('silverlight-asset:'+asset);if(await A.hash(local)===asset){assets[asset]=local;continue}}catch{}const chunks=await readParts(base.assets[asset]);assets[asset]=chunks.join('');if(await A.hash(assets[asset])!==asset)throw Error('Image checksum failed.')}snapshot=await A.unpack({format:A.FORMAT,document:base.document,assets})}
  const scope=await scopeKey(base.document);await saveEntry(args,base,scope);await saveCatalog(args,base.assets);notify({phase:'done'});
// The document was checked against its uploaded hash above, so the caller can skip hashing the whole workspace again.
return {snapshot:args.objectResult?snapshot:JSON.stringify(snapshot),contentVerified:true};
 }
 return async function request(op,args={}){args.checkContinue?.();if(op==='upload'&&args.optimized&&options.supported?.())return upload(args);if(op==='download'&&options.supported?.())return download(args);const {optimized,checkpoint,shouldContinue,dataset,...legacyArgs}=args;const {checkContinue,...wire}=args;return legacy(op,op==='upload'||op==='download'?legacyArgs:wire)};
};
