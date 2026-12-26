const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:process.env.SILVERLIGHT_BROWSER_CHANNEL||'msedge'});try{
for(const viewport of [{width:1400,height:1000},{width:390,height:844}]){
const page=await browser.newPage({viewport,deviceScaleFactor:2}),errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto(server.url);await page.waitForFunction(()=>SilverlightAssetStore.stats.writes>0);
await page.evaluate(()=>document.querySelector('#newBoard').click());await page.locator('#boardTitle').fill('Start');await page.locator('#confirm').click();await page.locator('#canvas').waitFor();
await page.evaluate(()=>document.querySelector('#openTemplates').click());
await page.locator('#builtinTemplates [data-template-new]').click();await page.locator('#templateBoardName').fill('My hero');await page.locator('#applyTemplate').click();
await page.waitForFunction(()=>/Character Name/.test(document.querySelector('#canvas')?.innerText||''));
assert.match(await page.locator('.tab.active').innerText(),/My hero/);
// The whole width is in view, and no cards overlap.
const boxes=await page.locator('#cardLayer > [data-card]').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().toJSON())),canvas=await page.locator('#canvas').boundingBox();
for(const [i,a] of boxes.entries()){assert.ok(a.left>=canvas.x-1&&a.right<=canvas.x+canvas.width+1,'fits the width');for(const b of boxes.slice(i+1))assert.ok(a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1,'no overlap')}
assert.equal(await page.locator('[data-replace-placeholder]').count(),1,'empty portrait box');
if(process.env.TEMPLATE_SHOTS)await page.screenshot({path:process.env.TEMPLATE_SHOTS+'/profile-'+viewport.width+'.png'});
// Built-ins cannot be deleted and are not stored with saved templates.
await page.evaluate(()=>document.querySelector('#openTemplates').click());assert.equal(await page.locator('[data-template-delete]').count(),0);assert.equal(await page.locator('#canvasTemplates p').count(),0);
assert.deepEqual(errors,[]);await page.close()}
console.log('PASS: built-in Character profile template opens as a new Board on desktop and phone, fits the width without overlaps, and has an empty portrait box.')}finally{await browser.close();server.close()}})().catch(e=>{console.error(e);process.exit(1)});
