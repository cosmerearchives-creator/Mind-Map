// Sync validation and incoming-sync compaction keep unopened Boards as stored text.
const assert=require('node:assert/strict');
const A=require('../app/src/main/assets/assets-core.js'),S=require('../app/src/main/assets/sync-core.js');
const board=(id,cards=[])=>({id,title:'Board '+id,cards,connections:[]});
const lazy=b=>A.deferBoard(JSON.stringify(b),A.boardSummary(b));
const root=board('root',[{id:'n1',kind:'nested',boardId:'child'}]),child=board('child',[{id:'c1',kind:'text',body:'x'}]);
const before=A.residency().parsedBoards;
const w=S.workspace({boards:[lazy(root),lazy(child)]});
assert.equal(A.residency().parsedBoards,before,'validation reads unopened Boards from their summaries');
assert.ok(w.boards.every(b=>A.lazySummary(b)),'the validated copy stays unopened');
assert.throws(()=>S.workspace({boards:[lazy(root)]}),/missing BOARD/,'a link to a missing Board is still rejected');
assert.throws(()=>S.workspace({boards:[lazy(child),lazy(child)]}),/duplicate BOARD/);
assert.throws(()=>S.workspace({boards:[{id:'x',title:'X',cards:[{id:'a'},{id:'a'}]}]}),/duplicate STICKY/,'opened Boards are still fully checked');
// Mirror ownership is still checked where mirrored Stickies exist.
const project=board('p',[{id:'m1',kind:'nested',boardId:'q'}]);project.mirrors={};
const q=board('q',[{id:'s',kind:'text',mirror:{version:1,id:'gone',projectId:'p'}}]);
assert.throws(()=>S.workspace({boards:[lazy(project),lazy(q)]}),/mirrored Sticky/);
// compactBoards turns opened and plain Boards back into stored text, except kept ones.
const plain=board('plain',[{id:'z',kind:'text',body:'plain'}]),opened=lazy(board('opened'));opened.cards;
const kept=board('kept');
const out=A.compactBoards([plain,opened,kept],new Set(['kept']),new Map([['plain',JSON.stringify(plain)]]));
assert.ok(A.lazySummary(out[0])&&A.lazySummary(out[1]),'plain and opened Boards are compacted');
assert.equal(out[2],kept,'kept Boards keep their identity');
assert.equal(out[0].cards[0].body,'plain','compacted content reopens unchanged');
assert.equal(A.boardJSON(out[1]),JSON.stringify(board('opened')));
console.log('PASS: lazy sync validation, missing-link and mirror checks on stored Boards, and incoming-sync compaction.');
