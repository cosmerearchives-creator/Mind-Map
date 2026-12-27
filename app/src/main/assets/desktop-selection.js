window.installDesktopSelection=function(app){
 'use strict';let selectionFrame=0,pendingSelection=null;let selected=new Set(),active=null,drag=null,lastBlank=0,localCopy=null,desktopUsed=false,suppressClick=false,pendingCut=null,clipboardBusy=false;
 const canvas=()=>document.querySelector('#canvas:not([hidden])'),editing=e=>!!document.querySelector('#modalRoot').firstChild||e.target.closest?.('input,textarea,select,.codexReadingBox,.codexNotes,.tlBox')||e.target.closest?.('[contenteditable]')===document.activeElement||e.button!==1&&e.target.closest?.('.canvasSheet:has(input)');
 function sync(){
  const board=app.board();
  if(active!==board?.id){active=board?.id;selected.clear()}
  selected=new Set([...selected].filter(id=>app.card?app.card(id):board?.cards.some(c=>c.id===id)));
  const cutIds=pendingCut&&pendingCut.boardId===active?new Set(pendingCut.ids):null;
  for(const el of document.querySelectorAll('[data-card]')){
   const id=el.dataset.card,isSelected=selected.has(id);
   el.classList.toggle('cutPending',cutIds?.has(id)===true);
   el.classList.toggle('multiSelected',isSelected);
   if(desktopUsed)el.classList.toggle('selected',isSelected);
   if(el.getAttribute('aria-selected')!==String(isSelected))el.setAttribute('aria-selected',String(isSelected));
  }
  const hint=document.querySelector('#canvas .hint');
  if(hint&&(desktopUsed||matchMedia('(pointer:fine)').matches)){
   const text='Middle-drag: pan · Left-drag: select · Scroll: pan · Shift-scroll: horizontal · Ctrl-scroll: zoom';
   if(hint.firstChild.textContent!==text)hint.firstChild.textContent=text;
  }
 }
 function stop(e){e.preventDefault();e.stopImmediatePropagation()}
 function point(e){const r=canvas().getBoundingClientRect(),v=app.view();return {x:(e.clientX-r.left-v.x)/v.scale,y:(e.clientY-r.top-v.y)/v.scale}}
 document.addEventListener('pointerdown',e=>{
  const title=document.activeElement;if(title?.matches('[data-inline-title][contenteditable]')&&!title.contains(e.target))title.blur();
  const touchGroup=e.pointerType!=='mouse'&&selected.size>1&&selected.has(e.target.closest('[data-card]')?.dataset.card);if(e.pointerType!=='mouse'&&!touchGroup){desktopUsed=false;return}desktopUsed=true;
  if(!canvas()||!e.target.closest('#canvas')||app.busy()||editing(e))return;
  sync();if(!e.target.closest('.tagToolbar')){const popup=document.querySelector('#boardActionsMenu');if(popup)popup.hidden=true;document.querySelector('#boardActionsToggle')?.setAttribute('aria-expanded','false')}
  if(e.button===1){stop(e);canvas().setPointerCapture(e.pointerId);drag={kind:'pan',id:e.pointerId,x:e.clientX,y:e.clientY,v:{...app.view()}};return}
  if(e.button!==0||e.target.closest('button:not(.nestedFullButton):not(.imagePlaceholder),input,select,textarea,[data-handle],[data-image-resize],[data-resize-collection],[data-clean-person],[data-family-relation],.wireHit,.wireLabel,[data-junction]'))return;if(e.target.closest('a')&&!selected.has(e.target.closest('[data-card]')?.dataset.card))return;
  const el=e.target.closest('[data-card]');if((e.ctrlKey||e.metaKey)&&el&&['nested','shortcut'].includes(app.card(el.dataset.card)?.kind))return;
  if(el){const id=el.dataset.card;if(e.shiftKey){stop(e);selected.has(id)?selected.delete(id):selected.add(id);sync();return}
   if(!selected.has(id)){selected=SelectionCore.expand(app.board(),[id]);sync();}

   stop(e);const ids=SelectionCore.expand(app.board(),selected);drag={kind:'move',id:e.pointerId,start:point(e),before:null,beforeJunctions:null,ids,moved:false};return;
  }
  if(e.target.closest('.tools,.tagToolbar,.hint,.floatMenu'))return;
  stop(e);canvas().setPointerCapture(e.pointerId);const start=point(e);drag={kind:'box',id:e.pointerId,start,base:e.shiftKey?new Set(selected):new Set(),x:e.clientX,y:e.clientY};if(!e.shiftKey)selected.clear();let box=document.querySelector('#selectionBox');if(!box){box=document.createElement('div');box.className='selectionBox';box.id='selectionBox';canvas().append(box)}box.hidden=false;sync();
 },true);
 document.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;stop(e);
  if(drag.kind==='pan'){const v=app.view();v.x=drag.v.x+e.clientX-drag.x;v.y=drag.v.y+e.clientY-drag.y;app.transform();return}
  const p=point(e),dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(drag.kind==='move'){
   if(!drag.moved&&Math.hypot(dx,dy)>2){drag.before=SilverlightAssets.clone?SilverlightAssets.clone(app.board().cards):JSON.parse(JSON.stringify(app.board().cards));drag.beforeJunctions=JSON.parse(JSON.stringify(app.board().junctions||{}));canvas().setPointerCapture(e.pointerId);app.snapshot();drag.moved=true;app.dragging([...selected])}
   if(drag.moved){for(const id of drag.ids){const c=app.card?app.card(id):app.board().cards.find(c=>c.id===id);if(!c)continue;drag.positions||=new Map(drag.before.map(c=>[c.id,c]));const old=drag.positions.get(c.id);c.x=old.x+dx;c.y=old.y+dy}for(const [id,j]of Object.entries(drag.beforeJunctions))if(drag.ids.has(id)&&(app.board().connections||[]).filter(e=>e.from===id).every(e=>drag.ids.has(e.to))&&Number.isFinite(j.x)&&Number.isFinite(j.y))app.board().junctions[id]={...j,x:j.x+dx,y:j.y+dy};app.draw();sync()}return;
  }
  pendingSelection={p};if(!selectionFrame)selectionFrame=requestAnimationFrame(flushSelection);
 },true);
 function flushSelection(){if(selectionFrame)cancelAnimationFrame(selectionFrame);selectionFrame=0;if(!pendingSelection||drag?.kind!=='box')return;const {p}=pendingSelection;pendingSelection=null;
  const left=Math.min(p.x,drag.start.x),top=Math.min(p.y,drag.start.y),right=Math.max(p.x,drag.start.x),bottom=Math.max(p.y,drag.start.y),v=app.view(),box=document.querySelector('#selectionBox');if(box)Object.assign(box.style,{left:(left*v.scale+v.x)+'px',top:(top*v.scale+v.y)+'px',width:((right-left)*v.scale)+'px',height:((bottom-top)*v.scale)+'px'});
  selected=new Set(drag.base);for(const c of app.query?app.query({x:left,y:top,width:right-left,height:bottom-top}):app.board().cards){const size=app.size(c);if(!c.collectionHidden&&c.x<=right&&c.y<=bottom&&c.x+size.width>=left&&c.y+size.height>=top)selected.add(c.id)}sync();
 }
 function end(e){if(!drag||drag.id!==e.pointerId)return;stop(e);flushSelection();const g=drag;drag=null;const box=document.querySelector('#selectionBox');if(box)box.hidden=true;
  if(e.type==='pointercancel'){if(g.kind==='move'&&g.moved){app.board().cards=g.before;app.board().junctions=g.beforeJunctions;app.dragging(null);app.draw()}sync();return}
  if(g.kind==='move'&&g.moved){suppressClick=true;setTimeout(()=>suppressClick=false,400);const roots=[...selected].filter(id=>{let c=app.board().cards.find(c=>c.id===id),seen=new Set();while(c?.collectionId&&!seen.has(c.collectionId)){if(selected.has(c.collectionId))return false;seen.add(c.collectionId);c=app.board().cards.find(x=>x.id===c.collectionId)}return true});if(app.dropMany)app.dropMany(roots.map(id=>app.card(id)),g);else for(const id of roots){const c=app.board().cards.find(c=>c.id===id);app.drop(c,g)}app.dragging(null);app.commit();app.draw()}
  if(g.kind==='move'&&!g.moved)app.tap?.(e.target.closest('[data-card]')?.dataset.card,e);
  if(g.kind==='pan')app.persist();
  if(g.kind==='box'&&Math.hypot(e.clientX-g.x,e.clientY-g.y)<4){const now=Date.now();if(now-lastBlank<350){app.create(e.clientX,e.clientY);lastBlank=0}else lastBlank=now}
  sync();
 }
 document.addEventListener('click',e=>{if(e.shiftKey&&e.target.closest('#canvas [data-card]')){stop(e);return}if(suppressClick){suppressClick=false;if(e.target.closest('#canvas [data-card]'))stop(e)}},true);
 document.addEventListener('pointerup',end,true);document.addEventListener('pointercancel',end,true);
 document.addEventListener('auxclick',e=>{if(e.button===1&&e.target.closest('#canvas'))e.preventDefault()});
 async function copy(e,cut=false,mirror=false){if(editing(e)||!canvas()||!selected.size||app.busy()||clipboardBusy)return;stop(e);clipboardBusy=true;const progress=ArcanumProgress.begin('clipboardProgress',mirror?'Copy mirrored Stickies':cut?'Pick up related Stickies':'Copy Stickies');progress.reset();progress.update({stage:'Preparing clipboard selection'},true);try{await new Promise(r=>setTimeout(r,0));const source=app.board(),mirrorPlan=mirror?app.mirrors.prepare(source,SelectionCore.expand(source,selected)):null,payload=mirrorPlan?mirrorPlan.payload:SelectionCore.make(source,selected,app.boards()),token=crypto.randomUUID(),candidate={boardId:source.id,ids:payload.cards.map(c=>c.id),token,stamp:SilverlightCut.stamp(source,payload.cards.map(c=>c.id))};if(!cut&&!mirror)app.mirrors.detach(payload);if(cut)payload.cutToken=token;const bundle=await SilverlightTasks.run('pack',payload),text=JSON.stringify(Object.keys(bundle.assets).length?bundle:payload);if(new TextEncoder().encode(text).length>64*1024*1024)throw Error('Selection exceeds 64 MB.');progress.update({stage:'Writing clipboard'},true);if(window.SilverlightClipboard?.canWrite)await app.clipboard('write',null,null,text);else if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);else throw Error('Clipboard is unavailable.');const current=app.boards().find(b=>b.id===source.id);if(cut&&(!current||SilverlightCut.stamp(current,candidate.ids)!==candidate.stamp))throw Error('The selection changed while copying. Cut it again.');if(mirrorPlan)app.mutate(()=>app.mirrors.activate(mirrorPlan));localCopy=payload;pendingCut=cut?candidate:null;sync();progress.finish('Completed',mirror?'Mirror copied. Paste within this project.':cut?'Selection copied. Source stays in place until a successful paste.':'Selection copied and ready to paste.')}catch(error){progress.finish('Failed',error.message);alert(error.message)}finally{clipboardBusy=false}}

 document.addEventListener('keydown',e=>{if(editing(e)||!canvas())return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'&&!app.busy()){stop(e);getSelection()?.removeAllRanges();desktopUsed=true;selected=new Set(app.board().cards.map(c=>c.id));sync();return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='c'){copy(e,false,e.shiftKey)}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='x'&&!e.repeat){copy(e,true)}if(e.key==='Delete'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!app.busy()&&!drag&&selected.size){stop(e);const ids=new Set(selected),b=app.board();if(app.deleteOwned?.(ids))return;app.mutate(()=>{b.cards=b.cards.filter(c=>!ids.has(c.id));for(const c of b.cards)if(ids.has(c.collectionId)){delete c.collectionId;c.collectionHidden=false}b.connections=(b.connections||[]).filter(e=>!ids.has(e.from)&&!ids.has(e.to));b.importPendingLinks=(b.importPendingLinks||[]).filter(e=>!ids.has(e.from)&&!ids.has(e.to));for(const id of ids)if(b.junctions)delete b.junctions[id];b.updated=Date.now()});selected.clear();sync()}if(e.key==='Backspace'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&!app.busy()&&!drag&&!selected.size&&!document.querySelector('#canvas [data-card].selected,.silverlightContextMenu,.desktopCreateMenu,[data-paint="cancel"]')){const back=document.querySelector('#navigationBack');if(back&&!back.disabled){stop(e);back.click()}}if(e.key==='Escape'){pendingCut=null;selected.clear();sync()}},true);
 document.addEventListener('cut',e=>{if(!editing(e)&&canvas()&&selected.size)copy(e,true)},true);
 document.addEventListener('copy',e=>{if(editing(e)||!canvas()||!selected.size)return;copy(e)},true);
 document.addEventListener('paste',async e=>{
  if(editing(e)||!canvas())return;const raw=e.clipboardData?.getData(SelectionCore.MIME)||e.clipboardData?.getData('text/plain');if(!raw?.includes('silverlight-selection-v1'))return;
  let payload;try{payload=JSON.parse(raw)}catch{return}if(payload.format!==SelectionCore.FORMAT&&payload.format!==SilverlightAssets.FORMAT)return;stop(e);
  try{payload=await SilverlightAssets.unpack(payload);if(payload.mirrorCopy){const b=app.board(),v=app.view(),r=canvas().getBoundingClientRect(),result=app.mirrors.paste(payload,b,(r.width*.3-v.x)/v.scale,(r.height*.25-v.y)/v.scale),workspace={boards:app.boards().map(x=>x.id===b.id?{...b,cards:[...b.cards,...result.cards],connections:[...(b.connections||[]),...result.connections]}:x)};SilverlightSync.workspace(workspace);await SilverlightCapacity.preflight(workspace,{boards:app.boards()});if(app.board()!==b)throw Error('The destination changed. Paste again.');app.mirrors.check(payload,b);app.mutate(()=>{b.cards.push(...result.cards);b.connections=[...(b.connections||[]),...result.connections];b.junctions={...(b.junctions||{}),...result.junctions};b.updated=Date.now();app.mirrors.open(b)});selected=new Set(result.cards.map(c=>c.id));sync();document.querySelector('#clipboardProgress[data-state="Completed"] [data-dismiss]')?.click();return}if(pendingCut&&payload.cutToken===pendingCut.token){const cut=pendingCut,target=app.board(),r=canvas().getBoundingClientRect(),v=app.view(),destination=selected.size===1?target.cards.find(c=>selected.has(c.id)&&c.kind==='collection'):null,x=destination?destination.x+20:(r.width*.3-v.x)/v.scale,y=destination?destination.y+(app.header?.(destination)||112)+20:(r.height*.25-v.y)/v.scale;let moved=SilverlightCut.move({boards:app.boards()},cut,target.id,destination?.id,x,y);SilverlightSync.workspace(moved.workspace);await SilverlightCapacity.preflight(moved.workspace,{boards:app.boards()});if(editing(e)||app.board()?.id!==target.id)throw Error('The destination changed. Paste again on the intended Board.');moved=SilverlightCut.move({boards:app.boards()},cut,target.id,destination?.id,x,y);app.mutate(()=>app.replaceWorkspace(moved.workspace));pendingCut=null;selected=new Set(moved.ids);sync();return}const result=SelectionCore.paste(payload),v=app.view(),r=canvas().getBoundingClientRect(),minX=Math.min(...result.cards.map(c=>c.x)),minY=Math.min(...result.cards.map(c=>c.y)),dx=(r.width*.3-v.x)/v.scale-minX,dy=(r.height*.25-v.y)/v.scale-minY;
   for(const c of result.cards){c.x+=dx;c.y+=dy}for(const j of Object.values(result.junctions||{})){if(Number.isFinite(j.x))j.x+=dx;if(Number.isFinite(j.y))j.y+=dy}const b=app.board(),updated={...b,cards:[...b.cards,...result.cards],connections:[...(b.connections||[]),...result.connections],junctions:{...(b.junctions||{}),...(result.junctions||{})}},workspace={boards:app.boards().map(x=>x.id===b.id?updated:x).concat(result.boards)};SilverlightSync.workspace(workspace);await SilverlightCapacity.preflight(workspace,{boards:app.boards()});
   app.mutate(()=>{b.cards.push(...result.cards);b.junctions={...(b.junctions||{}),...(result.junctions||{})};b.connections=[...(b.connections||[]),...result.connections];app.boards().push(...result.boards);b.updated=Date.now()});selected=new Set(result.cards.map(c=>c.id));sync();
  }catch(error){alert('Selection paste failed: '+error.message)}
 },true);
 const css=document.createElement('style');css.textContent='.note.cutPending{opacity:.45}.transparentSticky{background:transparent!important;border-color:transparent;box-shadow:none}.clipboardSticky .richBody h1{font-size:22px;line-height:1.2;margin:0 0 .4em}.clipboardSticky .richBody h2{font-size:20px;line-height:1.2;margin:0 0 .4em}.clipboardSticky .richBody h3{font-size:18px;line-height:1.2;margin:0 0 .4em}.note.multiSelected{outline:2px solid #796b96;outline-offset:2px}.selectionBox{position:absolute;border:1px solid #796b96;background:#796b9622;pointer-events:none;z-index:10000}.importedSticky .noteBody,.importedSticky .nestedFullButton{color:inherit}.importedSticky .noteTitle{color:inherit}';document.head.append(css);
 return {copyMirror:()=>copy({target:canvas(),preventDefault(){},stopImmediatePropagation(){}},false,true),sync,select:id=>{desktopUsed=true;if(!selected.has(id))selected=new Set([id]);sync()},copy:cut=>copy({target:canvas(),preventDefault(){},stopImmediatePropagation(){}},cut),ids:()=>[...selected],movingClick:()=>suppressClick};
};
