(function(root){'use strict';
 const S=typeof module!=='undefined'?require('./selection-core.js'):root.SelectionCore,clone=x=>JSON.parse(JSON.stringify(x));
 function capture(board,boards,views={}){const all={...board,cards:[...board.cards,...(board.unsorted||[])]},payload=S.make(all,all.cards.map(c=>c.id),boards),ids=new Set(board.cards.map(c=>c.id));payload.unsorted=payload.cards.filter(c=>!ids.has(c.id));payload.cards=payload.cards.filter(c=>ids.has(c.id));payload.templateVersion=2;payload.rootId=board.id;payload.boards=payload.boards.filter(b=>b.id!==board.id);payload.root=clone(board);for(const k of ['id','title','updated','cards','connections','unsorted','junctions','importPendingLinks','templateRecoveryJunctions'])delete payload.root[k];payload.importPendingLinks=clone(board.importPendingLinks||[]);payload.view=clone(views[board.id]||{x:0,y:0,scale:1});payload.views=Object.fromEntries(payload.boards.filter(b=>views[b.id]).map(b=>[b.id,clone(views[b.id])]));return payload}
 function apply(board,payload,mode,uid=()=>crypto.randomUUID()){
  if(!['unsorted','delete','append'].includes(mode))throw Error('Choose what happens to existing content.');
  const next=clone(board);let mapping;const copy=S.paste({...payload.root,...payload},uid,{unbounded:true,rootId:payload.rootId,targetId:board.id,onRemap:m=>mapping=m});
  if(mode==='unsorted'){
   next.unsorted=[...(next.unsorted||[]),...next.cards.map(c=>{const item=clone(c);item.collectionHidden=false;if(item.collectionId){item.source={...item.source,originalCollectionId:item.collectionId};delete item.collectionId}return item})];
   next.importPendingLinks=[...(next.importPendingLinks||[]),...(next.connections||[])];
   next.templateRecoveryJunctions={...next.templateRecoveryJunctions,...next.junctions};
  }
  if(mode!=='append'){next.cards=[];next.connections=[];next.junctions={}}
  if(copy.templateVersion===2&&mode!=='append')Object.assign(next,Object.fromEntries(Object.keys(copy.root||{}).map(k=>[k,copy[k]])));next.unsorted=[...(next.unsorted||[]),...(copy.unsorted||[])];next.importPendingLinks=[...(next.importPendingLinks||[]),...(copy.importPendingLinks||[])];next.cards.push(...copy.cards);next.connections=[...(next.connections||[]),...copy.connections];next.junctions={...next.junctions,...copy.junctions};next.updated=Date.now();return {board:next,boards:copy.boards,view:copy.view,views:Object.fromEntries(Object.entries(copy.views||{}).map(([id,v])=>[mapping.get(id)||id,v]))};
 }
 function note(card,template,preserve,values={}){
  const next=clone(card),layout=clone(template),escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const substitute=(text,rich)=>String(text||'').replace(/\{\{([\w .-]{1,80})\}\}/g,(all,key)=>Object.hasOwn(values,key)?(rich?escape(values[key]):String(values[key])):all);
  const old=next.body||'',rich=String(layout.body||'').startsWith('silverlight-rich-v1:');
  for(const key of ['sizeMode','title','body','color','backgroundImageData','backgroundFit','backgroundOverlay','width','height'])if(Object.hasOwn(layout,key))next[key]=key==='body'||key==='title'?substitute(layout[key],key==='body'&&rich):layout[key];
  if(preserve){next.title=card.title||next.title;const toHTML=body=>body.startsWith('silverlight-rich-v1:')?body.slice(19):escape(body).replace(/\n/g,'<br>');if(old)next.body='silverlight-rich-v1:'+toHTML(next.body||'')+'<p><br></p>'+toHTML(old)}
  if((!next.kind||(['text','task'].includes(next.kind)&&!next.checklist))&&next.title){const title=escape(next.title),body=next.body||'';next.body='silverlight-rich-v1:<p><strong>'+title+'</strong></p>'+(body.startsWith('silverlight-rich-v1:')?body.slice(19):escape(body).replace(/\n/g,'<br>'));next.title='';next.hideTitle=true}return next;
 }
 // Ready-made layouts that ship with the app. They are not stored in the workspace; applying one makes ordinary cards.
 function characterProfile(){
  const GAP=24,COL=320,X=40,Y=40,MAIN=X+COL+GAP,WIDE=COL*2+GAP,cards=[];let n=0;
  const add=(x,y,width,height,card)=>{cards.push({id:'t'+(++n),title:'',body:'',color:'#ffffff',sizeMode:'manual',stickyLayoutVersion:1,x,y,width,height,...card});return y+height+GAP};
  const text=(html,color)=>({kind:'text',hideTitle:true,body:'silverlight-rich-v1:'+html,color});
  const note=(title,html)=>text('<h3>'+title+'</h3>'+html,'#fff3bf'),bullets=list=>'<ul>'+list.map(t=>'<li>'+t+'</li>').join('')+'</ul>';
  const table=(title,rows,widths)=>({kind:'spreadsheet',title,sheet:{version:1,rows:rows.length,cols:rows[0].length,cells:Object.fromEntries(rows.flatMap((r,y)=>r.map((value,x)=>[String.fromCharCode(65+x)+(y+1),{value}]))),widths,heights:{}}});
  const top=add(X,Y,COL*3+GAP*2,150,text('<h2>Character Name</h2><p><em>Title, role or nickname</em></p><p>One or two sentences that sum up who they are.</p>','#d8e7ff'));
  let y=add(X,top,COL,380,{kind:'image',title:'Portrait',imagePlaceholder:true,imageMode:'raw'});
  y=add(X,y,COL,360,table('Quick facts',[['Full name','…'],['Age','…'],['Born','…'],['Home','…'],['Occupation','…'],['Allegiance','…'],['Abilities','…'],['Status','…'],['First seen','…']],{0:110,1:180}));
  const person=(id,name)=>({id,name,body:''}),link=(id,from,to,type)=>({id,from,to,type,label:''});
  add(X,y,COL,420,{kind:'familyTree',title:'Family',familyTreeDisplay:'diagram',familyTree:{version:1,people:[person('p1','Parent one'),person('p2','Parent two'),person('p3','Character Name'),person('p4','Sibling')],relationships:[link('r1','p1','p3','biological'),link('r2','p2','p3','biological'),link('r3','p1','p4','biological'),link('r4','p2','p4','biological'),link('r5','p1','p2','partner')]}});
  y=add(MAIN,top,WIDE,180,note('Overview','<p>Who are they, and why do they matter to the story? Where are they when we first meet them?</p>'));
  const pair=(h,a,b)=>{add(MAIN,y,COL,h,a);y=add(MAIN+COL+GAP,y,COL,h,b)};
  pair(210,note('Appearance',bullets(['Build and features','Clothing','Something people notice first'])),note('Personality',bullets(['Three words that describe them','How they treat others','Habits and quirks'])));
  y=add(MAIN,y,WIDE,210,note('Backstory','<p>Where they came from and what shaped them.</p><p>The event that changed everything.</p>'));
  pair(210,note('Goals and motivation',bullets(['What they want','What they need','What stands in the way'])),note('Strengths and flaws',bullets(['Strength','Flaw','Fear'])));
  y=add(MAIN,y,WIDE,240,table('Key relationships',[['Person','Connection','How it stands'],['Name','Friend','…'],['Name','Rival','…'],['Name','Mentor','…']],{0:180,1:180,2:270}));
  pair(210,text('<h3>Key quote</h3><blockquote>“A line that captures them.”</blockquote><p><em>Book, chapter</em></p>','#e2d5ee'),{kind:'task',title:'Still to work out',hideTitle:false,color:'#cce5d0',body:'☐ First open question\n☐ Second open question',checklist:{version:1,items:[{id:'i1',text:'First open question',checked:false},{id:'i2',text:'Second open question',checked:false}]}});
  return {format:S.FORMAT,templateVersion:2,rootId:'builtin-character-profile',root:{stickyLayoutVersion:1},cards,connections:[],junctions:{},boards:[],unsorted:[],importPendingLinks:[],views:{}};
 }
 const BUILTIN=[{id:'builtin:character-profile',title:'Character profile',templatePayload:characterProfile()}];
 // A view that fits the layout to the canvas width, so a phone opens on the whole page.
 function fitView(payload,width){const right=Math.max(...payload.cards.map(c=>c.x+c.width)),left=Math.min(...payload.cards.map(c=>c.x)),top=Math.min(...payload.cards.map(c=>c.y)),scale=Math.max(.05,Math.min(1,(width-24)/(right-left)));return {x:Math.round((width-(right-left)*scale)/2-left*scale),y:Math.round(12-top*scale),scale}}
 const api={capture,apply,note,BUILTIN,fitView};if(typeof module!=='undefined')module.exports=api;else root.SilverlightTemplates=api;
})(globalThis);
