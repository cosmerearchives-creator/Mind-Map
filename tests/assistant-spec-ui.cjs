const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:'msedge'});try{
const page=await browser.newPage({viewport:{width:1600,height:1100}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
// A 1x1 PNG the "web" serves with CORS, and one that refuses.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
await page.route('https://img.example.com/**',route=>route.fulfill({status:200,contentType:'image/png',headers:{'access-control-allow-origin':'*'},body:png}));
await page.route('https://blocked.example.com/**',route=>route.fulfill({status:403,body:'no'}));
await page.goto(server.url);await page.waitForFunction(()=>SilverlightAssetStore.stats.writes>0);
await page.evaluate(()=>document.querySelector('#home')?.click());await page.locator('.assistantOpen').click();
await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>{window.copiedPacket=t}}}));
assert.equal(await page.locator('#planWeb').isChecked(),true,'web allowed by default');
await page.locator('#planScope').selectOption('none');await page.locator('#planRequest').fill('Make a profile page for Katniss Everdeen');await page.locator('#planPrepare').click();
await page.waitForFunction(()=>/is ready/.test(document.querySelector('#planStatus').textContent));await page.locator('#planCopy').click();
const packet=await page.evaluate(()=>window.copiedPacket);assert.match(packet,/CARD GUIDE/);assert.match(packet,/may search the web/);const pid=/Packet: (AA-\w+)/.exec(packet)[1];
const reply={packet:pid,title:'Katniss Everdeen',layout:'profile',summary:'The girl on fire, from **District 12**.',cards:[
 {type:'image',area:'side',url:'https://img.example.com/katniss.png',title:'Portrait',source:{kind:'web',url:'https://example.com/katniss'}},
 {type:'table',area:'side',title:'Quick facts',rows:[['Home','District 12'],['Weapon','Bow and arrow'],['Allies','Rue, Peeta']],source:{kind:'ai'}},
 {id:'fam',type:'family_tree',area:'side',title:'Family',people:[{id:'k',name:'Katniss'},{id:'p',name:'Prim'},{id:'m',name:'Mrs. Everdeen'},{id:'f',name:'Mr. Everdeen'},{id:'pe',name:'Peeta'}],relationships:[{from:'m',to:'k',type:'biological'},{from:'f',to:'k',type:'biological'},{from:'m',to:'p',type:'biological'},{from:'f',to:'p',type:'biological'},{from:'k',to:'pe',type:'partner'}],source:{kind:'ai'}},
 {type:'heading',text:'Biography'},{id:'bio',type:'note',title:'Early life',text:'Grew up in the Seam and kept her family fed after her father died.\n\n- Hunts in the woods\n- Trades at the Hob',source:{kind:'ai'}},
 {type:'note',title:'The Reaping',text:'Volunteers as tribute in place of Prim.',source:{kind:'web',url:'https://example.com/katniss'}},
 {type:'heading',text:'More'},{type:'link',title:'Character page',url:'https://example.com/katniss',source:{kind:'web',url:'https://example.com/katniss'}},
 {type:'image',url:'https://blocked.example.com/x.png',title:'Mockingjay pin',source:{kind:'web'}},
 {type:'tasks',title:'Research',items:[{text:'Read book one',done:true},{text:'Compare to the film',done:false}],source:{kind:'ai'}},
 {type:'board',title:'The Games',summary:'Each Games she fought in.',layout:'grid',cards:[{type:'heading',text:'74th Hunger Games'},{type:'note',text:'Allies with Rue.',source:{kind:'ai'}}]}
],lines:[{from:'bio',to:'fam',label:'family'}]};
await page.locator('#planReply').fill('Here it is:\n```json\n'+JSON.stringify(reply)+'\n```');await page.locator('#planRead').click();
await page.waitForFunction(()=>/Found 9 cards/.test(document.querySelector('#planStatus').textContent));assert.equal(await page.locator('[data-assistant-item]').count(),9);
assert.match(await page.locator('#assistantProposal').innerText(),/Family tree · Family[\s\S]*AI knowledge/);
await page.locator('#assistantCreate').click();await page.waitForFunction(()=>/Katniss Everdeen/.test(document.querySelector('#canvas')?.innerText||''));
await page.waitForFunction(()=>document.querySelectorAll('#canvas img.importedImage').length===1,null,{timeout:10000});
const text=await page.locator('#canvas').innerText();
for(const t of ['District 12','Quick facts','Bow and arrow','Early life','Hunts in the woods','From the web','AI knowledge','Read book one','The Games','Mockingjay pin'])assert.ok(text.includes(t),'shows '+t);
assert.ok(await page.locator('[data-card]').count()>=11);
// API-key mode with Claude: no books, a web search, then a profile proposal with a family tree.
let call=0,sent=[];await page.route('https://api.anthropic.com/**',async route=>{const body=JSON.parse(route.request().postData());sent.push(body);call++;
 const out=call===1?{content:[{type:'server_tool_use',id:'s1',name:'web_search',input:{query:'Katniss Everdeen family'}},{type:'web_search_tool_result',tool_use_id:'s1',content:[]},{type:'tool_use',id:'t1',name:'propose_board',input:{title:'Katniss (API)',layout:'profile',cards:[{type:'family_tree',area:'side',title:'Everdeens',people:[{id:'k',name:'Katniss'},{id:'p',name:'Prim'}],relationships:[{from:'k',to:'p',type:'chosen',label:'sister'}],source:{kind:'web',url:'https://example.com/k'}},{type:'heading',text:'About'},{type:'note',text:'Archer.',source:{kind:'ai'}}]}}],stop_reason:'tool_use'}:{content:[{type:'text',text:'Built a profile with her family.'}],stop_reason:'end_turn'};
 await route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(out)})});
await page.evaluate(()=>document.querySelector('#home')?.click());await page.locator('.assistantOpen').click();await page.locator('input[name=assistantMode][value=api]').check();
await page.locator('#planScope').selectOption('none');await page.locator('#assistantKey').fill('sk-ant-test');await page.locator('#assistantPrompt').fill('Profile page for Katniss');await page.locator('#assistantSend').click();
await page.locator('#assistantProposal h3',{hasText:'Katniss (API)'}).waitFor();assert.match(await page.locator('#assistantLog').innerText(),/Searching the web for Katniss Everdeen family…[\s\S]*Built a profile/);
assert.ok(sent[0].tools.some(t=>t.type==='web_search_20250305'));assert.match(sent[0].system,/CARD GUIDE/);assert.match(await page.locator('#assistantNotice').innerText(),/Web searches are billed/);
await page.locator('#assistantCreate').click();await page.waitForFunction(()=>/Katniss \(API\)/.test(document.querySelector('#canvas')?.innerText||''));
const apiText=await page.locator('#canvas').innerText();assert.match(apiText,/Made by Claude \(Anthropic\)/);assert.match(apiText,/Everdeens/);assert.match(apiText,/From the web/);
assert.deepEqual(errors,[]);
console.log('PASS: chat-app and API-key (Claude with web search) assistants build profile Boards with no books: image downloaded (blocked one stays a link), table, family tree, notes, link, checklist, sub-board, source badges.');
}finally{await browser.close();server.close()}})().catch(e=>{console.error(e);process.exit(1)});
