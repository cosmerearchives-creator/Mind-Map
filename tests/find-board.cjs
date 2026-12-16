const assert=require('node:assert/strict'),F=require('../app/src/main/assets/find-board-core.js'),C=require('../app/src/main/assets/codex-core.js');
const text='Chapter 1\nHoid smiled. This is Wit, of course.\n\nNothing here at all.\n\nHoid\'s flute played. Hoid laughed.\n\nChapter 2\nThe Hoids were many. "Wit, the jester," said Kal.';
assert.deepEqual(F.terms('Hoid, Wit ,"a, b", Hoid'),['Hoid','Wit','"a, b"']);
assert.throws(()=>F.terms(' , '),/Enter a word/);
assert.deepEqual(F.find(text,'Hoid').map(m=>m.match),['Hoid','Hoid','Hoid'],'whole words skip Hoids');
assert.equal(F.find(text,'Hoid*').length,4,'wildcard ending finds Hoids');
assert.equal(F.find(text,'hoid',{matchCase:true}).length,0);
assert.equal(F.find(text,'is').length,1,'whole word is excludes This');
assert.equal(F.find(text,'is',{whole:false}).length,2);
assert.deepEqual(F.find(text,'"wit the jester"').map(m=>m.match),['Wit, the jester']);
const ids=(()=>{let i=0;return()=>'id'+i++})();
const r=F.build(F.textSources('notes.txt',text,C),'Hoid, Wit',{uid:ids,now:1});
assert.equal(r.total,3);assert.equal(r.mentions,5);assert.equal(r.sources,2);assert.equal(r.truncated,false);
assert.equal(r.board.title,'Mentions of Hoid, Wit');assert.equal(r.board.stickyLayoutVersion,1);
const passages=r.board.cards.filter(c=>c.body.includes('¶'));assert.equal(passages.length,3);
assert.match(passages[1].body,/<b>Hoid<\/b>&#39;s flute played\. <b>Hoid<\/b> laughed\./,'one Sticky per paragraph with every mention bold');
for(const c of r.board.cards){assert.equal(c.kind,'text');assert.equal(c.hideTitle,true);assert.ok(c.body.startsWith('silverlight-rich-v1:'))}
assert.ok(new Set(r.board.cards.map(c=>c.x+','+c.y)).size===r.board.cards.length,'no stacked Stickies');
// Long paragraphs are trimmed around the match, and HTML in the source stays inert.
const long='<script>x</script> '+'Filler sentence here. '.repeat(80)+'Here Kelsier stood. '+'More words follow on. '.repeat(80);
const p=F.passages({text:long},'Kelsier')[0];assert.ok(p.end-p.start<=700&&p.clippedStart&&p.clippedEnd);
assert.ok(!F.build([{label:'L',text:long}],'script',{uid:ids}).board.cards.some(c=>c.body.includes('<script>')));
// Codex chapters carry citations that Go to source can resolve.
(async()=>{const hash=async s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
const {boards}=await C.build([{title:'One',text:'Kaladin ran.\n\nSyl laughed at Kaladin.'}],{title:'Oathbringer',author:'B'},hash,ids);
const entry=boards.find(b=>b.codexEntry),cr=F.build([F.codexSource(entry,C)],'Kaladin',{uid:ids});
const cited=cr.board.cards.filter(c=>c.citation);assert.equal(cited.length,2);
assert.deepEqual({type:cited[1].citation.type,entryId:cited[1].citation.entryId,quote:cited[1].citation.quote},{type:'codex',entryId:entry.id,quote:'Kaladin'});
assert.equal(entry.codexEntry.text.slice(cited[1].citation.start,cited[1].citation.end),'Kaladin');
assert.match(cited[1].body,/B\. Oathbringer\. One\. paragraph 2/);
const resolve=require('../app/src/main/assets/canvas-documents-core.js').resolveSource;assert.equal(resolve(boards,cited[1].citation)[0].id,entry.id);
// Board size stays bounded.
const many=F.build([{label:'M',text:Array.from({length:600},(_,i)=>'Vin '+i).join('\n\n')}],'Vin',{uid:ids});assert.equal(many.added,F.MAX_CARDS);assert.equal(many.truncated,true);
console.log('PASS: find-to-board terms, whole words, phrases, paragraph grouping, inert HTML, Codex citations and card limit.')})().catch(e=>{console.error(e);process.exit(1)});
