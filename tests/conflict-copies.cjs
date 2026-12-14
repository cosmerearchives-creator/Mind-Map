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
console.log('conflict copies: ok');
