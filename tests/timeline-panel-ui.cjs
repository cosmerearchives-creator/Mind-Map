/* Making a timeline without a dialog, editing it in the side panel, and chapter and episode lists. Lookups are answered by the test, never by the real sites. */
const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
const shots=process.env.TIMELINE_SHOTS;
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:process.env.SILVERLIGHT_BROWSER_CHANNEL||'msedge'});try{
 const world={id:'world',title:'World',cards:[{id:'note',kind:'text',title:'A note',body:'',x:20,y:520,width:220,height:120}],connections:[]},kaladin={id:'kaladin',title:'Kaladin',cards:[],connections:[]};
 async function start(viewport,options={}){const context=await browser.newContext({viewport,deviceScaleFactor:shots?2:1,permissions:['clipboard-read','clipboard-write'],...options}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
  const seen=[];await context.route(/^https:\/\//,route=>{const url=new URL(route.request().url());seen.push(url.host+url.pathname);const reply=body=>route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:JSON.stringify(body)});
   if(url.pathname==='/search/shows')return reply(url.searchParams.get('q')==='Arcane'?[{show:{id:9,name:'Arcane',premiered:'2021-11-06',webChannel:{name:'Netflix'}}}]:[]);
   if(url.pathname==='/shows/9/episodes')return reply([[1,1,'Welcome to the Playground'],[1,2,'Some Mysteries Are Better Left Unsolved'],[2,1,'Heavy Is the Crown'],[2,2,'Watch It All Burn']].map(([season,number,name])=>({season,number,name,type:'regular'})));
   if(url.pathname==='/search.json')return url.searchParams.get('q')==='Offline'?route.abort():reply({docs:[{key:'/works/OL1W',title:'The Way of Kings',author_name:['Brandon Sanderson'],first_publish_year:2010},{key:'/works/OL2W',title:'An Unknown Book',author_name:['Someone'],first_publish_year:2001}]});
   if(url.host==='coppermind.net')return reply({parse:{sections:['Prelude to the Stormlight Archive','Prologue: To Kill','Part One: Above Silence','Chapter 1: Stormblessed','Chapter 2: Honor is Dead','Interludes','Interlude I-1: Ishikk','Part Two: The Illuminating Storms','Chapter 12: Unity','Trivia'].map(line=>({line}))}});
   if(url.pathname==='/works/OL2W/editions.json')return reply({entries:[{title:'An Unknown Book'}]});
   return route.abort()});
  await page.addInitScript(boards=>{if(localStorage.testSeed)return;localStorage.testSeed='1';localStorage.setItem('openboard.v1',JSON.stringify({boards,tabs:[],views:{}}))},[world,kaladin]);
  await page.goto(server.url);await page.waitForFunction(()=>SilverlightAssetStore.stats.writes>0);
  const boards=async()=>{await page.waitForTimeout(600);return (await require('./read-workspace.cjs')(page)).boards},timelines=async board=>(await boards()).find(b=>b.id===board).cards.filter(c=>c.kind==='timeline');
  const go=async id=>{await page.locator('#home').click();await page.locator('[data-board="'+id+'"]').first().click()},shot=name=>shots?page.screenshot({path:path.join(shots,name+'.png')}):null;
  return {context,page,errors,seen,boards,timelines,go,shot}}

 /* PC */
 {const {context,page,errors,seen,timelines,go,shot}=await start({width:1360,height:800});
 const menu=async()=>{await page.locator('#add').click();await page.locator('#addTimeline').click()};
 await go('world');await menu();
 // The first timeline has nothing to choose from: it is simply placed, with no dialog.
 const card=page.locator('.note.timelineSticky').first();await card.waitFor();assert.equal(await page.locator('#modalRoot .modal').count(),0);assert.equal(await page.locator('.timelineChoose').count(),0);
 assert.equal(await card.evaluate(n=>getComputedStyle(n).backgroundColor),'rgba(0, 0, 0, 0)','The timeline is see-through');assert.equal(await card.locator('[data-document-open]').count(),0);
 await shot('new-timeline');
 // One click opens the panel beside the Board.
 await card.click({position:{x:300,y:130}});const panel=page.locator('#timelineColumn');await panel.waitFor();assert.equal(await page.locator('#modalRoot .modal').count(),0);
 await page.fill('#timelineTitle','The assassination');await page.locator('#timelineTitle').press('Enter');
 await page.click('#timelineAdd');await page.fill('#eventTitle','Feast begins');await page.fill('#eventWhen','6 pm');
 // A book, found online, brings its chapters in order.
 await page.selectOption('#eventBook','new');await page.fill('#sourceName','The Way of Kings');await page.click('#sourceFind');await page.locator('.tlResult',{hasText:'Brandon Sanderson'}).click();await page.locator('#sourceList').waitFor();
 assert.equal(await page.inputValue('#sourceList'),'Prelude: Prelude to the Stormlight Archive\nPrologue: To Kill\n# Part One: Above Silence\nChapter 1: Stormblessed\nChapter 2: Honor is Dead\n# Interludes\nInterlude 1: Ishikk\n# Part Two: The Illuminating Storms\nChapter 12: Unity');
 assert.match(await page.textContent('#sourceStatus'),/^6 chapters found, all with names/);await shot('book-found');await page.click('#sourceSave');
 assert.equal(await page.inputValue('#eventTitle'),'Feast begins','The half-written event is kept');await page.selectOption('#eventChapter','Interlude 1');await shot('event-form');await page.click('#eventSave');
 const add=async(title,chapter)=>{await page.click('#timelineAdd');await page.fill('#eventTitle',title);await page.selectOption('#eventChapter',chapter);await page.click('#eventSave')};
 await add('Szeth arrives','Prologue');await add('Dalinar rides','Chapter 12');await add('Cenn runs','Chapter 1');
 let t=(await timelines('world'))[0];assert.equal(t.title,'The assassination');assert.equal(t.timeline.unit,'minute');assert.deepEqual(t.timeline.events.map(e=>e.chapter),['Interlude 1','Prologue','Chapter 12','Chapter 1']);
 await page.locator('#timelineColumn [data-mode="book"]').click();const order=()=>page.locator('.tlEmbed .tlDot').evaluateAll(n=>n.map(n=>[n.getBoundingClientRect().left,n.getAttribute('aria-label').split(': ').pop()]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]));
 assert.deepEqual(await order(),['Szeth arrives','Cenn runs','Feast begins','Dalinar rides'],'Events follow the book, interludes included');assert.deepEqual(await page.locator('#timelineList .timelineRow strong, #timelineList .timelineRow b').allTextContents(),['Szeth arrives','Cenn runs','Feast begins','Dalinar rides']);
 await shot('panel-book');
 // A dot opens its box over the Board; typing in the box changes the panel too.
 await page.locator('.tlEmbed .tlDot').nth(1).hover();await page.locator('.tlEmbed .tlDot').nth(1).click();const box=page.locator('.tlBox').last();await box.waitFor();await shot('panel-box');
 const title=await box.locator('[role="textbox"]').evaluateAll(n=>n.map(x=>x.getAttribute('aria-label')));assert.ok(title.length>1);
 await box.locator('.tlTitle').click();await page.keyboard.press('Control+End');await page.keyboard.type(' again');await box.locator('.tlTitle').blur();await page.waitForFunction(()=>/ again/.test(document.querySelector('#timelineColumn').textContent)||/ again/.test(document.querySelector('#eventTitle')?.value||''));
 const grip=await box.locator('.tlBar, .tlHead, .tlGrip').first().boundingBox().catch(()=>null),before=await card.evaluate(n=>n.style.transform+n.style.left+n.style.top);if(grip){const b0=await box.boundingBox();await page.mouse.move(grip.x+grip.width/2,grip.y+6);await page.mouse.down();await page.mouse.move(grip.x+grip.width/2+60,grip.y+46,{steps:5});await page.mouse.up();const b1=await box.boundingBox();assert.ok(Math.abs(b1.x-b0.x-60)<6,'The box is dragged, not the timeline: '+(b1.x-b0.x));assert.equal(await card.evaluate(n=>n.style.transform+n.style.left+n.style.top),before)}
 await box.locator('[aria-label^="Close"]').click();assert.equal(await page.locator('.tlBox').count(),0);
 // A show brings its seasons and episodes.
 if(await page.locator('#eventBack').isVisible())await page.click('#eventBack');await page.click('#timelineBooksEdit');await page.click('#listAdd');await page.locator('[data-kind="show"]').click();await page.fill('#sourceName','Arcane');await page.locator('#sourceName').press('Enter');await page.locator('.tlResult').click();await page.locator('#sourceList').waitFor();assert.match(await page.textContent('#sourceStatus'),/^2 seasons and 4 episodes found/);await shot('show-found');await page.click('#sourceSave');await shot('books-list');
 // Nothing found: say how many chapters there are and where the interludes fall.
 await page.click('#listAdd');await page.fill('#sourceName','Unknown');await page.click('#sourceFind');await page.locator('.tlResult',{hasText:'Someone'}).click();await page.locator('#sourceCount').waitFor();assert.match(await page.textContent('#sourceStatus'),/No chapter list was found/);
 await page.fill('#sourceCount','6');await page.check('#sourcePrologue');await page.click('#sourceInterlude');await page.fill('[data-count]','2');await page.fill('[data-after]','3');await shot('by-hand');await page.click('#sourceMake');assert.equal(await page.inputValue('#sourceList'),'Prologue\nChapter 1\nChapter 2\nChapter 3\nInterlude 1\nInterlude 2\nChapter 4\nChapter 5\nChapter 6');await page.click('#sourceSave');
 await page.click('#listBack');t=(await timelines('world'))[0];assert.deepEqual(t.timeline.books.map(b=>[b.title,b.kind,b.parts.length]),[['An Unknown Book','book',9],['The Way of Kings','book',6],['Arcane','show',4]],'Sorted by the year they came out');
 await page.click('#timelineAdd');await page.selectOption('#eventBook',{label:'Arcane'});await page.selectOption('#eventSeason','Season 2');await page.selectOption('#eventChapter',{label:'E2: Watch It All Burn'});await page.fill('#eventTitle','Finale');await shot('event-show');await page.click('#eventSave');t=(await timelines('world'))[0];assert.equal(t.timeline.events.at(-1).chapter,'S2 E2');
 // Offline says so and leaves the by-hand route.
 await page.click('#timelineBooksEdit');await page.click('#listAdd');await page.fill('#sourceName','Offline');await page.click('#sourceFind');await page.waitForFunction(()=>/Couldn’t reach/.test(document.querySelector('#sourceStatus').textContent));await page.locator('.tlOver [data-back]').click();await page.click('#listBack');
 // Undo works with the panel open, and Escape closes it.
 await page.locator('#undo').click();assert.equal((await timelines('world'))[0].timeline.events.length,4);assert.ok(await panel.isVisible());await page.locator('#timelineTitle').focus();await page.keyboard.press('Escape');assert.ok(await panel.isHidden());
 // Another Board can take the same timeline, or make a new one.
 await go('kaladin');await menu();await page.locator('.timelineChoose').waitFor();await shot('choose');await page.locator('.timelineChoose button',{hasText:'The assassination · World'}).click();const linked=(await timelines('kaladin'))[0];assert.equal(linked.timelineLink.personId,null);assert.equal(linked.timeline.events.length,0);assert.equal(await page.locator('.tlEmbed .tlDot').count(),4);
 await page.locator('.note.timelineSticky').click({position:{x:300,y:130}});await page.click('#timelineAdd');await page.fill('#eventTitle','From Kaladin’s Board');await page.click('#eventSave');assert.equal((await timelines('world'))[0].timeline.events.length,5);assert.equal((await timelines('kaladin'))[0].timeline.events.length,0);
 await menu();await page.locator('.timelineChoose button',{hasText:'New timeline'}).click();assert.equal((await timelines('kaladin')).length,2);
 assert.ok(!seen.some(x=>/coppermind/.test(x)&&!/api\.php/.test(x)));assert.deepEqual(errors,[]);await context.close()}

 /* Phone */
 {const {context,page,errors,timelines,go,shot}=await start({width:390,height:844},{isMobile:true,hasTouch:true});await go('world');await page.locator('#add').click();await page.locator('#addTimeline').click();const card=page.locator('.note.timelineSticky');await card.waitFor();await shot('phone-new');
 const b=await card.boundingBox();await page.touchscreen.tap(Math.min(360,Math.max(30,b.x+b.width/2)),b.y+b.height*.7);const panel=page.locator('#timelineColumn');await panel.waitFor();const p=await panel.boundingBox();assert.ok(p.width>=389&&p.y>250,'A sheet that leaves the Board in view');
 await page.click('#timelineAdd');await page.fill('#eventTitle','Bridge Four');await page.fill('#eventWhen','1173');await shot('phone-form');await page.click('#eventSave');await shot('phone-panel');assert.equal((await timelines('world'))[0].timeline.events[0].at,1173);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await context.close()}
 console.log('PASS: timelines placed without a dialog, see-through on the Board, edited in the side panel, with books, shows and chapters found or set up by hand');
 }finally{await browser.close();await server.close()}})().catch(e=>{console.error(e);process.exit(1)});
