const assert=require('node:assert/strict'),D=require('../app/src/main/assets/canvas-documents-core.js');
const titles=t=>D.order(t).map(e=>e.title);
const add=(t,title,when,before=null)=>D.place(t,{id:title,title,body:'',after:null,before:null,eraId:null,...D.parseWhen(t,when)},before);
let t=D.timeline();
for(const when of ['Feb. 20th','Feb. 21st','S2E10','Feb. 22nd','Feb. 19th','Feb. 20th'])t=add(t,when+(t.events.some(e=>e.title===when)?' again':''),when);
const at=n=>titles(t).indexOf(n);
assert.ok(at('Feb. 19th')<at('Feb. 20th')&&at('Feb. 20th')<at('Feb. 20th again')&&at('Feb. 20th again')<at('Feb. 21st')&&at('Feb. 21st')<at('Feb. 22nd'),titles(t).join());
assert.ok(at('S2E10')>at('Feb. 21st'),'an event with no date follows the one it was added after');
assert.equal(D.date(t,t.events.find(e=>e.id==='Feb. 19th')),'Feb. 19th','the date still reads as written');
D.validateTimeline(t);
let y=D.timeline();for(const [title,when]of [['c','Feb 20, 1987'],['a','1986'],['b','19 February 1987']])y=add(y,title,when);
assert.deepEqual(titles(y),['a','b','c']);assert.equal(y.events.find(e=>e.id==='c').at,1987);
console.log('timeline dates: ok');

// By book / show: each season and episode is named once, and events sit under it.
const s=D.timeline();s.books=[{id:'f',title:'From',kind:'show'}];
s.events=['S1 E1','S1 E1','S1 E2','S2 E1'].map((chapter,i)=>({id:'e'+i,title:'e'+i,body:'',at:null,end:null,unit:'year',label:'',approximate:false,eraId:null,before:null,after:null,bookId:'f',chapter}));
const [group]=D.layout(s,D.order(s),'book').groups;
assert.deepEqual(group.parts.map(p=>[p.season,p.short]),[['Season 1','Ep 1'],['Season 1','Ep 2'],['Season 2','Ep 1']]);
console.log('timeline seasons: ok');

// Dates saved only as words, on a timeline that also numbers years, still sort; same-day events can be rearranged.
const old=(id,label,at=null)=>({id,title:id,body:'',at,end:null,unit:'year',label,approximate:false,eraId:null,before:null,after:null});
let r={...D.timeline(),events:[old('start','',1990),old('late','Feb. 22nd, 2022'),old('a','Feb. 20th, 2022'),old('b','Feb. 20th, 2022'),old('c','Feb. 20th, 2022')]};
assert.deepEqual(titles(r),['start','a','b','c','late']);
r=D.reorder(r,'c','a');assert.deepEqual(titles(r),['start','c','a','b','late']);
r=D.reorder(r,'c','late');assert.deepEqual(titles(r),['start','a','b','c','late']);
assert.equal(D.reorder(r,'a',null),null,'a different date cannot be passed');
console.log('timeline rearranging: ok');
