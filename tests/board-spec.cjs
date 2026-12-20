const assert=require('node:assert/strict'),B=require('../app/src/main/assets/board-spec-core.js'),A=require('../app/src/main/assets/assistant-core.js'),C=require('../app/src/main/assets/codex-core.js'),FT=require('../app/src/main/assets/family-tree-core.js'),resolve=require('../app/src/main/assets/canvas-documents-core.js').resolveSource;
const hash=async s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
(async()=>{let n=0;const uid=()=>'id'+n++;
const overlap=cards=>{for(const a of cards)for(const b of cards)if(a!==b&&a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height)return [a.title||a.body.slice(0,40),b.title||b.body.slice(0,40)];return null};
// Katniss-style profile with no books: every card kind, web and AI sources, a family tree and a sub-board.
const reply={packet:'AA-K',title:'Katniss Everdeen',layout:'profile',summary:'Tribute from **District 12**.',cards:[
 {type:'image',area:'side',url:'https://example.com/k.jpg',title:'Portrait',source:{kind:'web',url:'https://example.com/katniss'}},
 {type:'table',area:'side',title:'Quick facts',rows:[['Home','District 12'],['Weapon','Bow']],source:{kind:'ai'}},
 {id:'fam',type:'family_tree',area:'side',title:'Family',people:[{id:'k',name:'Katniss',about:'Hunter'},{id:'p',name:'Prim'},{id:'m',name:'Mrs. Everdeen'},{id:'pe',name:'Peeta'}],relationships:[{from:'m',to:'k',type:'biological'},{from:'m',to:'p',type:'biological'},{from:'k',to:'pe',type:'spouse'}],source:{kind:'ai'}},
 {type:'heading',text:'Biography'},{id:'bio',type:'note',title:'Early life',text:'Grew up in the Seam.\n\n- Hunts\n- Trades',source:{kind:'ai'}},
 {type:'link',title:'Wiki',url:'https://example.com/katniss',source:{kind:'web',url:'https://example.com/katniss'}},
 {type:'tasks',title:'To read',items:[{text:'Book one',done:true},'Book two'],source:{kind:'ai'}},
 {type:'board',title:'The Games',summary:'Each Games.',layout:'grid',cards:[{type:'heading',text:'74th'},{type:'note',text:'Volunteers for Prim.',source:{kind:'ai'}},{type:'board',title:'Too deep',cards:[]}]},
 {type:'note',text:'<script>alert(1)</script>',source:{kind:'web',url:'javascript:alert(1)'}},
 {type:'link',url:'javascript:alert(1)'},{type:'spaceship'},{type:'quote',ref:'S1-1'}
],lines:[{from:'bio',to:'fam',label:'family'},{from:'bio',to:'nope'}]};
const spec=B.normalize(reply);
assert.equal(spec.layout,'profile');assert.equal(B.count(spec),8,'bad cards dropped');
for(const w of ['unsafe web address','unknown type "spaceship"','ref S1-1 is not in the request','not supported','nope'])assert.ok(spec.warnings.some(x=>x.includes(w)),'warning: '+w);
const {board,boards}=B.build(spec,{uid,now:1});
assert.equal(boards.length,2,'sub-board created');assert.equal(boards[0],board);
const kinds=board.cards.map(c=>c.kind);for(const k of ['text','link','task','spreadsheet','familyTree','nested'])assert.ok(kinds.includes(k),'has '+k);
assert.equal(overlap(board.cards),null,'profile cards do not overlap');
const tree=board.cards.find(c=>c.kind==='familyTree');FT.validate(tree.familyTree);assert.equal(tree.familyTree.people.length,4);assert.equal(tree.familyTree.relationships.find(r=>r.type==='partner')?.to,tree.familyTree.people[3].id,'spouse maps to partner');assert.equal(tree.tags,'#AI knowledge');
const sheet=board.cards.find(c=>c.kind==='spreadsheet').sheet;assert.equal(sheet.cells.A1.value,'Home');assert.equal(sheet.cells.B2.value,'Bow');
const task=board.cards.find(c=>c.kind==='task');assert.deepEqual(task.checklist.items.map(i=>[i.text,i.checked]),[['Book one',true],['Book two',false]]);assert.match(task.body,/^☑ Book one\n☐ Book two$/);
const img=board.cards.find(c=>c.pendingImage);assert.equal(img.kind,'link');assert.equal(img.url,'https://example.com/k.jpg');assert.equal(img.tags,'#From the web');
const side=board.cards.filter(c=>c.x===40&&c.y>100);assert.ok(side.length>=3,'side column');assert.ok(board.cards.find(c=>c.kind==='nested').x>40,'main area to the right');
const note=board.cards.find(c=>c.body.includes('Early life'));assert.match(note.body,/<ul><li>Hunts<\/li><li>Trades<\/li><\/ul>/);assert.equal(note.tags,'#AI knowledge');
assert.ok(!board.cards.some(c=>/<script|javascript:/.test(c.body||'')),'no unsafe markup or links');
assert.match(board.cards[0].body,/<strong>District 12<\/strong>/);
assert.equal(board.connections.length,1);assert.equal(board.connections[0].label,'family');
const nested=board.cards.find(c=>c.kind==='nested');assert.equal(nested.boardId,boards[1].id);assert.equal(boards[1].cards.length,3);
// Unchecked cards are left out, and a heading with nothing under it goes too.
{const keys=B.review(spec);const bio=keys.find(k=>k.label==='Early life'),lnk=keys.find(k=>k.type==='link'),tasks=keys.find(k=>k.type==='tasks'),sub=keys.find(k=>k.type==='board');const scr=keys.find(k=>k.label.startsWith('<script'));const b2=B.build(spec,{uid,keep:k=>![bio.key,lnk.key,tasks.key,sub.key,scr.key].includes(k)}).board;assert.ok(!b2.cards.some(c=>/Biography|Early life/.test(c.body||'')),'empty section dropped');assert.equal(b2.connections.length,0);}
// Family tree with a parent loop keeps the people as plain links.
{const s=B.normalize({title:'Loop',cards:[{type:'family_tree',people:[{id:'a',name:'A'},{id:'b',name:'B'}],relationships:[{from:'a',to:'b',type:'biological'},{from:'b',to:'a',type:'biological'}],source:{kind:'ai'}}]});assert.ok(s.warnings.some(w=>/loop/.test(w)));assert.ok(s.cards[0].tree.relationships.every(r=>r.type==='custom'));}
// Every layout keeps cards apart.
const many={title:'Layouts',cards:[...['One','Two','Three'].flatMap((h,i)=>[{type:'heading',text:h},...Array.from({length:3+i},(_,j)=>({type:'note',text:'x'.repeat(50+j*200),size:j===1?'wide':undefined,source:{kind:'ai'},row:j%2,col:j}))]),{type:'table',rows:[['a','b','c','d','e']],source:{kind:'ai'}}]};
for(const layout of B.LAYOUTS){const b=B.build(B.normalize({...many,layout}),{uid}).board;assert.equal(overlap(b.cards),null,layout+' has no overlaps');if(layout==='mindmap')assert.equal(b.connections.length,3,'mindmap joins sections to the title')}
assert.throws(()=>B.normalize({cards:[{type:'spaceship'}]}),/no cards/);assert.throws(()=>B.normalize({sections:[]}),/no "cards"/);
// Through the chat-app packet: quotes from a Codex book resolve with Go to source; web can be turned off.
const {overview,boards:codex}=await C.build([{title:'One',text:'Kaladin ran.\n\nKaladin clenched his fists.'}],{title:'Way',author:'B'},hash,uid);
const books=[{id:overview.id,title:'Way',author:'B',chapters:codex.filter(b=>b.codexEntry)}],sources=()=>A.codexSources(books,C);
const pk=A.packet(sources(),'angry Kaladin',{id:'AA-Q'});assert.match(pk.text,/CARD GUIDE/);assert.match(pk.text,/may search the web/);assert.match(pk.text,/\[S1-2\] Kaladin clenched/);assert.match(pk.text,/"packet": "AA-Q"/);assert.match(pk.text,/"type":"quote"/);
const r=A.fromReply(A.parseReply('```json\n'+JSON.stringify({packet:'AA-Q',title:'Angry',layout:'grid',cards:[{type:'quote',ref:'[S1-2]',note:'Fists'},{type:'note',text:'Summary',source:{kind:'ai'}},{type:'quote',ref:'S1-9'}]})+'\n```'),pk.manifest,sources());
assert.equal(r.proposal.kind,'spec');assert.equal(r.proposal.count,2);assert.ok(r.warnings.some(w=>/S1-9/.test(w)));
const qb=B.build(r.proposal.spec,{uid}).board,quote=qb.cards.find(c=>c.citation);assert.match(quote.body,/Kaladin clenched his fists/);assert.equal(quote.tags,'#From your sources');assert.equal(resolve(codex,quote.citation)[0].id,books[0].chapters[0].id,'Go to source resolves');
const none=A.packet([],'A profile of Katniss',{id:'AA-N'});assert.ok(!/SOURCES\n/.test(none.text)&&!/"type":"quote"/.test(none.text),'no sources section or quote example without books');
assert.throws(()=>A.packet([],'x',{web:false}),/allow the web/);
const off=A.packet(sources(),'x',{web:false,id:'AA-O'});assert.match(off.text,/Do not search the web/);assert.equal(off.manifest.web,false);
console.log('PASS: board spec (profile/grid/mindmap/list/free layouts without overlaps, notes, quotes with Go to source, links, images, checklists, tables, family trees, sub-boards, lines, source badges, unsafe input) and chat-app packets with and without books or web.')})().catch(e=>{console.error(e);process.exit(1)});
