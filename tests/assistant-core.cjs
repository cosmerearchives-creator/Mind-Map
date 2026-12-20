const assert=require('node:assert/strict'),A=require('../app/src/main/assets/assistant-core.js'),C=require('../app/src/main/assets/codex-core.js'),resolve=require('../app/src/main/assets/canvas-documents-core.js').resolveSource;
const hash=async s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
(async()=>{let n=0;const uid=()=>'id'+n++;
const {overview,boards}=await C.build([{title:'One',text:'Kaladin ran across the plateau.\n\nKaladin clenched his fists, furious at Amaram.\n\nSyl laughed.'},{title:'Two',text:'The storm raged. He was angry again, and Kaladin swore.'}],{title:'Way',author:'B'},hash,uid);
const books=[{id:overview.id,title:'Way',author:'B',chapters:boards.filter(b=>b.codexEntry)}];
const sources=()=>[...A.codexSources(books,C),...A.documentSources('notes.md','Hoid visited.\n\nNothing.',C)];
// Tools: list, search, read, propose with validation.
const t=A.createTools(sources);
const list=t.run('list_sources',{});assert.equal(list.books[0].chapters.length,2);assert.equal(list.documents[0].id,'doc1');
const found=t.run('search_text',{query:'Kaladin'});assert.equal(found.total,3);assert.match(found.results[1].text,/furious/);
assert.equal(t.run('search_text',{query:'Kaladin',source_id:overview.id}).total,3,'book id scopes to its chapters');
const read=t.run('read_chapter',{source_id:books[0].chapters[0].id,from_paragraph:2,count:2});assert.deepEqual(read.paragraphs.map(p=>p.paragraph),[2,3]);
assert.equal(read.paragraphs[0].ref,found.results[1].ref,'same paragraph keeps its ref');
assert.throws(()=>t.run('propose_board',{title:'X',sections:[{heading:'A',items:[{ref:'p999'}]}]}),/Unknown refs/);
const ok=t.run('propose_board',{title:'Angry Kaladin',summary:'Moments of anger.',sections:[{heading:'Chapter One',items:[{ref:found.results[1].ref,note:'Furious at Amaram'}]},{heading:'Chapter Two',items:[{ref:found.results[2].ref}]}]});assert.equal(ok.passages,2);
const board=A.board(t.proposal(),'claude','scenes where Kaladin is angry <b>',{uid});
assert.equal(board.title,'Angry Kaladin');const cited=board.cards.filter(c=>c.citation);assert.equal(cited.length,2);
assert.equal(resolve(boards,cited[0].citation)[0].id,books[0].chapters[0].id,'Go to source resolves');
assert.match(cited[0].body,/Furious at Amaram/);assert.ok(!board.cards.some(c=>c.body.includes('<b>\'')||c.body.includes('angry <b>')),'request text escaped');
// Full loop through mocked Claude and ChatGPT endpoints.
function mock(provider){const calls=[];let step=0;return {calls,fetch:async(url,init)=>{const body=JSON.parse(init.body);calls.push({url,headers:init.headers,body});step++;
 const tool=(name,input)=>provider==='claude'?{content:[{type:'text',text:'Searching.'},{type:'tool_use',id:'t'+step,name,input}],stop_reason:'tool_use'}:{choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:'t'+step,type:'function',function:{name,arguments:JSON.stringify(input)}}]}}]};
 const done=text=>provider==='claude'?{content:[{type:'text',text}],stop_reason:'end_turn'}:{choices:[{finish_reason:'stop',message:{role:'assistant',content:text}}]};
 const last=provider==='claude'?body.messages.at(-1):body.messages.at(-1);
 const prior=provider==='claude'?(Array.isArray(last.content)?JSON.parse(last.content[0].content):null):(last.role==='tool'?JSON.parse(last.content):null);
 let out;if(step===1)out=tool('search_text',{query:'Kaladin, angry'});else if(step===2)out=tool('propose_board',{title:'Angry',sections:[{heading:'All',items:prior.results.filter(r=>/furious|angry/.test(r.text)).map(r=>({ref:r.ref}))}]});else out=done('Included 2 passages.');
 return {ok:true,status:200,json:async()=>out}}}}
for(const provider of ['claude','openai']){const m=mock(provider),steps=[];const conv=A.conversation({provider,key:'k',model:provider==='claude'?'claude-opus-5-5':'gpt-5',getSources:sources,fetch:m.fetch,onStep:s=>steps.push(s.kind)});
 const r=await conv.ask('scenes where Kaladin is angry');assert.equal(r.text,'Included 2 passages.');assert.equal(r.proposal.count,2);assert.equal(m.calls.length,3);assert.ok(steps.includes('tool'));
 if(provider==='claude'){const h=m.calls[0].headers;assert.equal(h['x-api-key'],'k');assert.equal(h['anthropic-dangerous-direct-browser-access'],'true');assert.equal(h['anthropic-beta'],'server-side-fallback-2026-07-01');assert.equal(m.calls[0].body.fallbacks,'default');assert.deepEqual(m.calls[0].body.output_config,{effort:'medium'});assert.ok(!('temperature' in m.calls[0].body));assert.equal(m.calls[0].body.tools.length,4);assert.equal(m.calls[1].body.messages[1].role,'assistant');}
 else{assert.equal(m.calls[0].headers.authorization,'Bearer k');assert.equal(m.calls[0].body.messages[0].role,'system');assert.equal(m.calls[0].body.tools[0].type,'function');assert.equal(m.calls[1].body.messages.at(-1).role,'tool');}}
// Theme-neutral by default: nothing the AI reads names a series; optional context is passed through.
{const seen=JSON.stringify({s:A.SYSTEM,t:A.TOOLS});for(const w of ['Kaladin','Hoid','Cephandrius','Cosmere','Roshar','Way of Kings'])assert.ok(!seen.includes(w),'AI-facing text mentions '+w);
assert.equal(A.systemPrompt(''),A.SYSTEM);assert.match(A.systemPrompt('  Hunger   Games '),/describes their material like this.*: Hunger Games$/);{const long=A.systemPrompt('x'.repeat(5000));assert.ok(long.endsWith('x'.repeat(A.CONTEXT_MAX))&&!long.includes('x'.repeat(A.CONTEXT_MAX+1)),'context is capped');}
for(const provider of ['claude','openai']){const m=mock(provider);let ctx='Panem novels';const conv=A.conversation({provider,key:'k',model:provider==='claude'?'claude-opus-5-5':'gpt-5',getSources:sources,getContext:()=>ctx,fetch:m.fetch});await conv.ask('angry scenes');
 const sys=c=>provider==='claude'?c.body.system:c.body.messages[0].content;assert.match(sys(m.calls[0]),/Panem novels/);ctx='';
 const m2=mock(provider),c2=A.conversation({provider,key:'k',model:provider==='claude'?'claude-opus-5-5':'gpt-5',getSources:sources,fetch:m2.fetch});await c2.ask('x');assert.equal(sys(m2.calls[0]),A.SYSTEM);}
assert.match(A.packet(sources(),'x',{context:'Panem novels',id:'AA-C'}).text,/ABOUT THE MATERIAL \(background from the person\): Panem novels/);assert.ok(!/ABOUT THE MATERIAL/.test(A.packet(sources(),'x',{id:'AA-N'}).text));}
// Errors surface cleanly.
const bad=A.conversation({provider:'claude',key:'k',model:'claude-opus-5-5',getSources:sources,fetch:async()=>({ok:false,status:401,json:async()=>({error:{message:'invalid x-api-key'}})})});await assert.rejects(bad.ask('x'),/invalid x-api-key/);
const refused=A.conversation({provider:'claude',key:'k',model:'claude-opus-5-5',getSources:sources,fetch:async()=>({ok:true,status:200,json:async()=>({content:[],stop_reason:'refusal',stop_details:{explanation:'Policy.'}})})});await assert.rejects(refused.ask('x'),/declined.*Policy/);
assert.throws(()=>A.conversation({provider:'claude',key:'',model:'m',getSources:sources}),/API key/);
// Plan mode: packet out, reply back, without any API.
{const pk=A.packet(sources(),'scenes where Kaladin is angry',{filter:'Kaladin',id:'AA-TEST'});
assert.equal(pk.stats.paragraphs,3);assert.match(pk.text,/Packet: AA-TEST/);assert.match(pk.text,/\[S1-2\] Kaladin clenched his fists, furious at Amaram\./);assert.ok(!/Syl laughed/.test(pk.text),'filter leaves out other paragraphs');assert.ok(!/Hoid/.test(pk.text));
const reply='Here you go!\n```json\n{"packet":"AA-TEST","title":"Angry Kaladin","summary":"Temper.","sections":[{"heading":"One","items":[{"ref":"S1-2","note":"Furious"},{"ref":"S9-9"}]},{"heading":"Two","items":["[S2-1]"]}]}\n```\nHope that helps.';
const r=A.fromReply(A.parseReply(reply),pk.manifest,sources());assert.equal(r.proposal.count,2);assert.deepEqual(r.unknown,['S9-9']);
const b=A.board(r.proposal,'your Claude or ChatGPT app','scenes where Kaladin is angry',{uid});const cited=b.cards.filter(c=>c.citation);assert.equal(cited.length,2);assert.match(cited[0].body,/<b>Kaladin<\/b> clenched/);assert.equal(resolve(boards,cited[1].citation)[0].id,books[0].chapters[1].id);
assert.throws(()=>A.fromReply({packet:'AA-OTHER',sections:[]},pk.manifest,sources()),/not AA-TEST/);
assert.throws(()=>A.parseReply('I could not find anything.'),/No Board found/);
const doc=A.packet(sources(),'Hoid',{id:'AA-D'});assert.match(doc.text,/\[S3-1\] Hoid visited\./);
assert.throws(()=>A.fromReply(A.parseReply('{"sections":[{"heading":"H","items":[{"ref":"S3-1"}]}]}'),doc.manifest,[...A.codexSources(books,C)]),/Re-attach/);
}
console.log('PASS: assistant tools (list/search/read/propose with ref validation), cited board, Claude and ChatGPT tool loops, headers, errors and refusals, plan-mode packet and reply import.')})().catch(e=>{console.error(e);process.exit(1)});
