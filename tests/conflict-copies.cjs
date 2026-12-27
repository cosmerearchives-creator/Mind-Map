const assert=require('node:assert/strict'),a=require('../app/src/main/assets/auto-sync-core.js'),{deletionSet}=require('../app/src/main/assets/milanote-core.js');
const clone=structuredClone,note=(id,body,x=0)=>({id,kind:'text',body,x,y:0}),nest=boardId=>({id:'card-'+boardId,kind:'nested',boardId,x:0,y:0});
const board=(id,title,...cards)=>({id,title,cards,connections:[]});
const one=board('root','Cosmere',nest('theory'),note('same','same'),note('edit','first'),note('a','only a'));
const two=board('root','Cosmere',nest('theory'),note('same','same',50),note('edit','second'),note('b','only b'));
const meta={device:'d1',records:[{id:'root',versions:[{clock:[['d1',1]],board:one},{clock:[['d2',1]],board:two}]},
 {id:'theory',versions:[{clock:[['d1',1]],board:board('theory','Theory',nest('deep'))}]},{id:'deep',versions:[{clock:[['d1',1]],board:board('deep','Deep')}]}]};
const diff=a.differences(meta.records[0].versions,0),ids=list=>list.map(c=>c.id);
assert.deepEqual([ids(diff.only),ids(diff.missing),ids(diff.changed),ids(diff.moved)],[['a'],['b'],['edit'],['same']]);
assert.equal(a.resolve(meta,'root',1).records.length,3,'keeping one version creates nothing');
const boards=m=>m.records.map(r=>r.versions[0].board),all=a.resolve(meta,'root',0,true),copy=boards(all).find(b=>b.title==='Cosmere (conflict copy)');
assert.equal(all.records.length,6,'the copy gets its own nested Boards');
const removed=deletionSet(boards(all),copy.id,true);assert.equal(removed.size,3);for(const id of ['root','theory','deep'])assert.ok(!removed.has(id));
const elsewhere=a.resolve({...clone(meta),device:'d2'},'root',0,true),merged=a.merge(all.records,elsewhere.records);
assert.equal(merged.length,6,'two devices resolving the same conflict create one set of copies');
assert.ok(merged.every(r=>r.versions.length===1),'and no new conflict');
// Edit times: recorded with each edit, never part of causality, and added later to versions made before they existed.
(async()=>{
 const T=1700000000000,space=(title,updated)=>({boards:[{...board('b',title),updated}],tabs:[],views:{},active:null});
 const base=await a.capture(a.empty('d1','set','acct'),space('Start',T));assert.equal(base.records[0].versions[0].edited.at,T,'a first capture uses the Board\'s own edit time');
 const peer=await a.observed({...a.empty('d2','set','acct'),records:base.records},space('Start'));
 const mine=await a.capture(base,space('Mine',T+1000)),theirs=await a.capture(peer,space('Theirs',T+9000));
 const both=a.merge(mine.records,theirs.records)[0].versions;assert.equal(both.length,2);
 assert.deepEqual(both.map(v=>[v.board.title,v.edited.at,v.edited.device]).sort(),[['Mine',T+1000,'d1'],['Theirs',T+9000,'d2']]);
 const noted=await a.capture(mine,space('Again',T+1000),['b'],{b:T+5000});assert.equal(noted.records[0].versions[0].edited.at,T+5000,'an offline edit keeps the time it was made, not when it synced');
 const old=a.merge(mine.records,theirs.records).map(r=>({...r,versions:r.versions.map(({edited,...v})=>v)}));
 const one={...mine,records:clone(old),conflicts:['b']},two={...theirs,records:clone(old),conflicts:['b']};
 assert.equal(a.stampConflicts(one,space('Mine',T+1000).boards),true);assert.equal(a.stampConflicts(one,space('Mine',T+1000).boards),false,'only once');
 a.stampConflicts(two,space('Theirs',T+9000).boards);assert.equal(one.records[0].versions.filter(v=>v.edited).length,1,'a device only vouches for its own version');
 const ab=a.merge(one.records,two.records),ba=a.merge(two.records,one.records);assert.deepEqual(ab,ba,'both devices agree');assert.deepEqual(ab[0].versions.map(v=>v.edited.at).sort(),[T+1000,T+9000]);
 console.log('conflict copies: ok');
})().catch(e=>{console.error(e);process.exit(1)});
