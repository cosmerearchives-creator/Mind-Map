const assert=require('node:assert/strict'),a=require('../app/src/main/assets/auto-sync-core.js');
const note=(x,body='a')=>({id:'n',kind:'text',body,x,y:0}),ws=card=>({boards:[{id:'b',title:'B',cards:[card],connections:[]}]});
(async()=>{
 const start=ws(note(0)),first=await a.capture(a.empty('A','set','account'),start);
 const other=await a.join(a.empty('B','set','account'),start,first.records);
 const left=await a.capture(first,ws(note(10))),right=await a.capture(other,ws(note(20)));
 const one=a.merge(left.records,right.records),two=a.merge(right.records,left.records),shown=a.projection(one,ws(note(10)));
 assert.deepEqual(shown.conflicts,[],'a Sticky moved on both devices needs no choice');
 assert.deepEqual(a.projection(two,ws(note(20))).workspace.boards,shown.workspace.boards,'both devices settle on one position');
 // Editing afterwards keeps that position, and the other device accepts the result.
 const x=shown.workspace.boards[0].cards[0].x,meta=await a.observed({...left,records:one},shown.workspace);
 const edited=await a.capture(meta,ws(note(x,'edited'))),final=a.projection(a.merge(edited.records,right.records),ws(note(20)));
 assert.deepEqual(final.conflicts,[]);assert.equal(final.workspace.boards[0].cards[0].x,x);assert.equal(final.workspace.boards[0].cards[0].body,'edited');
 await a.verify(await a.envelope(edited,ws(note(x,'edited'))),'set');
 // Different text is still the person's decision.
 const l=await a.capture(first,ws(note(10,'mine'))),r=await a.capture(other,ws(note(20,'theirs')));
 assert.deepEqual(a.projection(a.merge(l.records,r.records),ws(note(10,'mine'))).conflicts,['b']);
 console.log('position conflicts: ok');
})().catch(e=>{console.error(e);process.exit(1)});
