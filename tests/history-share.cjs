// Undo records share unopened Boards' stored text instead of copying it, and fingerprints still compare content.
const assert=require('node:assert/strict');
const A=require('../app/src/main/assets/assets-core.js');
const board=(id,body='text')=>({id,title:'Board '+id,cards:[{id:'c-'+id,kind:'text',body:body.repeat(2000)}],connections:[]});
const lazy=b=>A.deferBoard(JSON.stringify(b),A.boardSummary(b));
const workspace={boards:[lazy(board('a','stored')),lazy(board('b','stored')),board('open')],active:'open'};
const first=A.historyEncode(workspace),second=A.historyEncode(workspace);
assert.ok(!first.includes('stored'),'an Undo record does not copy stored Board text');
assert.equal(first,second,'unchanged Boards keep the same reference in every record');
const restored=A.historyDecode(first);
assert.equal(restored.boards[1].cards[0].body,'stored'.repeat(2000));
assert.deepEqual(JSON.parse(JSON.stringify(restored.boards[2])),board('open'),'opened Boards are still recorded in full');
assert.equal(A.fingerprint({boards:[lazy(board('a'))]}),A.fingerprint({boards:[lazy(board('a'))]}),'separate copies of equal Boards share a fingerprint');
assert.notEqual(A.fingerprint({boards:[lazy(board('a'))]}),A.fingerprint({boards:[lazy(board('a','edited'))]}));
A.pruneHistory([second]);assert.equal(A.historyDecode(second).boards[0].id,'a','referenced Boards survive pruning');
A.pruneHistory([]);assert.throws(()=>A.historyDecode(first),/Undo Board is unavailable/,'unreferenced Boards are released');
(async()=>{const image='data:image/png;base64,'+'A'.repeat(64);const doc={boards:[{id:'x',cards:[{id:'i',image},{id:'j',image,list:[1,'two',null]}]}]};
const packed=await A.pack(doc),ids=Object.keys(packed.assets);assert.equal(ids.length,1);assert.deepEqual(packed.document.boards[0].cards[0].image,{__silverlightAsset:ids[0]});assert.deepEqual(packed.document.boards[0].cards[1].list,[1,'two',null]);assert.deepEqual(await A.unpack(packed),doc);
console.log('PASS: shared Undo Board text, content fingerprints, history pruning and image packing.')})().catch(e=>{console.error(e);process.exit(1)});
