/* The story-list timeline on desktop and phone: add in place, typed dates, moving, eras, links, and timelines made before it. */
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const event=(id,title,at,extra={})=>({id,title,body:'',at,end:null,unit:'year',label:'',approximate:false,eraId:null,before:null,after:null,...extra});
const old={version:1,unit:'year',epoch:'Reference event',units:[{name:'year',ratio:1},{name:'century',ratio:100}],eras:[{id:'e1',title:'Old empire',parentId:null},{id:'e2',title:'Rebellion',parentId:'e1'}],events:[event('c','Tyrant falls',1022,{eraId:'e2'}),event('a','City founded',0,{eraId:'e1',end:50,approximate:true}),event('u','Heirs meet',null,{after:'a',before:'c',eraId:'e1',label:'Some winter'}),event('d','Far future',3000,{unit:'century',reference:{boardId:'other',cardId:'k'}})]};
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:process.env.SILVERLIGHT_BROWSER_CHANNEL||'msedge'});try{
for(const [name,options]of [['desktop',{viewport:{width:1360,height:850}}],['phone',{viewport:{width:390,height:844},isMobile:true,hasTouch:true}]]){
 const context=await browser.newContext(options),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.addInitScript(old=>{if(localStorage.testSeed)return;localStorage.testSeed='1';localStorage.setItem('silverlight.timeline.old',JSON.stringify({collapsed:[]}));localStorage.setItem('openboard.v1',JSON.stringify({boards:[{id:'parent',title:'World',cards:[{id:'old',kind:'timeline',title:'Before the update',body:'',x:20,y:60,width:320,height:320,timeline:old}],connections:[]},{id:'other',title:'Other',cards:[{id:'k',kind:'text',title:'Linked note',body:'',x:0,y:0}],connections:[]}],tabs:[],views:{}}))},old);
 await page.goto(server.url);await page.waitForFunction(()=>SilverlightAssetStore.stats.writes>0);await page.locator('[data-board="parent"]').first().click();await page.locator('.hint button').click();
 const rows=()=>page.locator('#timelineList [data-event-id] strong').allInnerTexts(),whens=()=>page.locator('#timelineList [data-event-id] .timelineWhen').allInnerTexts();
 const open=()=>page.locator('.note[data-card="old"] .timelineHost').click({position:{x:6,y:12}});
 const stored=async()=>{await page.waitForTimeout(700);return (await require('./read-workspace.cjs')(page)).boards.find(b=>b.id==='parent').cards.find(c=>c.id==='old').timeline};
 await open();
 assert.deepEqual(await rows(),['City founded','Heirs meet','Tyrant falls','Far future']);assert.deepEqual(await whens(),['≈ 0 – 50','Some winter','1022','30 century']);
 assert.deepEqual(await stored(),old,'opening an existing timeline changes nothing');
 if(process.env.TIMELINE_SHOTS)await page.screenshot({path:process.env.TIMELINE_SHOTS+'/'+name+'-list.png'});
 // Editing only the title keeps every other field.
 await page.getByText('City founded').last().click();await page.locator('#eventTitle').fill('The city is founded');await page.locator('#eventSave').click();
 assert.deepEqual(await stored(),{...old,events:old.events.map(e=>e.id==='a'?{...e,title:'The city is founded',reference:null,bookId:null,chapter:'',personId:null}:e)});
 // Add between two events without a date.
 await page.locator('.timelineInsert[data-before="u"]').first().click();assert.equal(await page.locator('#eventEra').inputValue(),'e1');await page.locator('#eventTitle').fill('A thief is born');
 if(process.env.TIMELINE_SHOTS)await page.screenshot({path:process.env.TIMELINE_SHOTS+'/'+name+'-add.png'});
 await page.locator('#eventTitle').press('Enter');assert.deepEqual(await rows(),['The city is founded','A thief is born','Heirs meet','Tyrant falls','Far future']);
 // Move it later, then give it a date that sends it elsewhere.
 await page.getByText('A thief is born').last().click();await page.locator('[data-move="1"]').click();assert.deepEqual((await rows()).slice(0,3),['The city is founded','Heirs meet','A thief is born']);
 await page.locator('#eventWhen').fill('spring 1500');assert.match(await page.locator('#eventHint').innerText(),/1500/);await page.locator('#eventSave').click();
 assert.deepEqual(await rows(),['The city is founded','Heirs meet','Tyrant falls','A thief is born','Far future']);assert.equal((await whens())[3],'spring 1500');
 // A title is required, and Cancel leaves nothing behind.
 await page.locator('#timelineAdd').click();await page.locator('#eventSave').click();assert.match(await page.locator('#eventError').innerText(),/what happened/);await page.locator('#eventCancel').click();assert.equal((await rows()).length,5);
 // Notes and a new era from the event itself.
 await page.getByText('Far future').last().click();await page.locator('#timelinePanel [contenteditable=true]').fill('Ships return');if(!await page.locator('#eventEra').isVisible())await page.locator('#eventMore summary').click();await page.locator('#eventEra').selectOption('new');await page.locator('#eventNewEra').fill('Space age');await page.locator('#eventSave').click();
 assert.equal(await page.locator('.timelineEra').filter({hasText:'Space age'}).count(),1);assert.match(await page.locator('[data-event-id="d"]').innerText(),/Ships return/);
 // Android Back closes the event first, then the panel.
 await page.locator('[data-event-id="d"]').click();await page.evaluate(()=>silverlightBack());assert.equal(await page.locator('#timelinePanel').isVisible(),false);assert.equal(await page.locator('#timelineList').isVisible(),true);
 await page.locator('#timelineQuery').fill('tyrant');assert.deepEqual(await rows(),['Tyrant falls']);await page.locator('#timelineQuery').fill('');
 assert.ok(await page.evaluate(()=>{const m=document.querySelector('#timelineColumn'),r=m.getBoundingClientRect();return m.scrollWidth<=m.clientWidth+1&&r.right<=innerWidth&&r.bottom<=innerHeight+1}),name+' fits the screen');
 // Delete, then Undo.
 await page.locator('[data-event-id="a"]').click();await page.locator('#eventDelete').click();assert.deepEqual(await rows(),['Heirs meet','Tyrant falls','A thief is born','Far future']);await page.locator('#timelineClose').click();await page.locator('#undo').click();
 const final=await stored();assert.equal(final.events.length,5);assert.equal(final.events.find(e=>e.id==='d').reference.cardId,'k');assert.equal(final.events.find(e=>e.title==='A thief is born').at,1500);
 await open();await page.locator('[data-event-id="d"]').click();await page.getByText('Open related Board / Sticky').click();await page.locator('.note[data-card="k"]').waitFor();
 assert.deepEqual(errors,[]);await context.close();
}
console.log('PASS: story-list timelines on desktop and phone keep existing data, add and move events in place, read typed dates, fold eras, search, link, delete and undo.');
}finally{await browser.close();await server.close()}})().catch(e=>{console.error(e);process.exit(1)});
