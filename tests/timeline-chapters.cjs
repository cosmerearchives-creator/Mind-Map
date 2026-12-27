/* Chapter and episode lists: reading contents pages, describing a book by hand, lookups with made-up replies, and event order. */
const assert=require('node:assert/strict'),L=require('../app/src/main/assets/timeline-chapters.js'),D=require('../app/src/main/assets/canvas-documents-core.js');
const labels=parts=>parts.map(p=>p.label+(p.title?': '+p.title:''));
(async()=>{
 const contents='Contents\nPrologue: To Kill\nPart One: Above Silence\n1. Stormblessed\nCHAPTER TWENTY-ONE – Why Men Lie\nInterlude I-3: The Glory of Ignorance\nChapter IV\nEpilogue: Of Most Worth\nTrivia';
 assert.deepEqual(labels(L.parse(contents,{only:true})),['Prologue: To Kill','Chapter 1: Stormblessed','Chapter 21: Why Men Lie','Interlude 3: The Glory of Ignorance','Chapter 4','Epilogue: Of Most Worth']);
 const round=L.parse(contents);assert.deepEqual(L.parse(L.text(round)),round);assert.deepEqual(labels(L.parse('S1 E2: Two\n1x03 Three\nSeason 2, Episode 1 - One')),['S1 E2: Two','S1 E3: Three','S2 E1: One']);
 assert.deepEqual(labels(L.parse('Interlude\nInterlude\n1984')),['Interlude','Interlude (2)','Chapter 1984']);assert.deepEqual(L.parse(''),[]);
 const plan=L.outline({chapters:5,prologue:true,epilogue:true,interludes:[{after:4,count:1},{after:2,count:2}]});assert.deepEqual(labels(plan),['Prologue','Chapter 1','Chapter 2','Interlude 1','Interlude 2','Chapter 3','Chapter 4','Interlude 3','Chapter 5','Epilogue']);
 assert.throws(()=>L.outline({chapters:3,interludes:[{after:9,count:1}]}),/after chapter 0 to 3/);assert.throws(()=>L.outline({chapters:9999}),/up to/);assert.deepEqual(labels(L.seasons([2,1])),['S1 E1','S1 E2','S2 E1']);
 assert.equal(L.index(plan,'3'),5);assert.equal(L.index(plan,'interlude 2'),4);assert.equal(L.index(plan,'Elsewhere'),-1);
 // Events keep their chapter when the list is replaced.
 assert.equal(L.relabel([{label:'Chapter 1',title:'Dawn'}],[{label:'Prologue',title:'Dawn'},{label:'Chapter 1',title:'Noon'}],'Chapter 1'),'Prologue');assert.equal(L.relabel([],plan,'ch. 3'),'Chapter 3');assert.equal(L.relabel(plan,[{label:'X'}],'Chapter 3'),'Chapter 3');
 // Order in the timeline follows the list, and older timelines without one are unaffected.
 const t=D.timeline();t.books=[{id:'b',title:'Book',released:'',kind:'book',parts:plan}];t.events=['Chapter 3','Interlude 2','Prologue','Chapter 2'].map((chapter,i)=>({id:'e'+i,title:chapter,body:'',at:null,end:null,unit:t.unit,label:'',approximate:false,eraId:null,before:null,after:null,reference:null,bookId:'b',chapter}));D.validateTimeline(t);
 assert.deepEqual(D.bookOrder(t).map(e=>e.chapter),['Prologue','Chapter 2','Interlude 2','Chapter 3']);t.books[0].parts=[{label:''}];assert.throws(()=>D.validateTimeline(t),/chapter list/);
 // Lookups: only the fixed hosts are asked, and failure is told apart from "no list".
 const asked=[],reply=map=>async(url,options)=>{asked.push(url);assert.equal(options.credentials,'omit');const hit=Object.keys(map).find(k=>url.includes(k));if(!hit)return {ok:false,status:404};if(map[hit]===null)throw Error('offline');return {ok:true,status:200,json:async()=>map[hit]}};
 assert.deepEqual(await L.findShows('X & Y',reply({'search/shows':[{show:{id:1,name:'X <b>',premiered:'2020-01-01'}},{}]})),[{kind:'show',id:1,title:'X',by:'',released:'2020'}]);assert.ok(asked[0].endsWith('q=X%20%26%20Y'));
 const show=await L.episodes({id:1},reply({'/episodes':[{season:1,number:1,name:'Pilot'},{season:1,number:2,name:'Episode 2'},{season:1,number:null,name:'Special'}]}));assert.deepEqual(labels(show.parts),['S1 E1: Pilot','S1 E2']);
 const toc=await L.chapters({id:'/works/OL5W',title:'T',by:'A'},reply({'/editions.json':{entries:[{table_of_contents:[{title:'Copyright'},{label:'Chapter 1',title:'One'},{label:'Chapter 2',title:'Two'},'Chapter 3: Three']},{languages:[{key:'/languages/ger'}],table_of_contents:['1 A','2 B','3 C','4 D']}]}}));assert.equal(toc.source,'Open Library');assert.deepEqual(labels(toc.parts),['Chapter 1: One','Chapter 2: Two','Chapter 3: Three']);
 assert.equal((await L.chapters({id:'/works/OL5W',title:'T',by:'A'},reply({}))).failed,false);assert.equal((await L.chapters({id:'/works/OL5W',title:'T',by:'A'},reply({editions:null}))).failed,true);
 asked.length=0;await L.chapters({id:'x',title:'T',by:'Another Author'},reply({}));assert.deepEqual(asked,[]);
 console.log('PASS: chapter lists read, described by hand, looked up and followed by the timeline’s order.');
})().catch(e=>{console.error(e);process.exit(1)});
