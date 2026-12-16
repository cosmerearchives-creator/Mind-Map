const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:'msedge'});try{
const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{if(!localStorage.getItem('openboard.v1'))localStorage.setItem('openboard.v1',JSON.stringify({boards:[{id:'a',title:'Alpha',cards:[],homePosition:{x:0,y:0}}],tabs:[],views:{},active:null}))});
await page.goto(server.url);const tile=page.locator('[data-board="a"]');await tile.waitFor();await page.waitForTimeout(400);
const cdp=await context.newCDPSession(page),touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))});
const view=()=>page.evaluate(()=>{const m=new DOMMatrix(getComputedStyle(document.querySelector('.homeCanvas')).transform);return m.a});
async function pinch(from,to){const box=await tile.boundingBox(),cx=box.x+box.width/2,cy=box.y+box.height/2;await touch('touchStart',[[cx-from,cy]]);await touch('touchStart',[[cx-from,cy],[cx+from,cy]]);for(let i=1;i<=5;i++){const half=from+(to-from)*i/5;await touch('touchMove',[[cx-half,cy],[cx+half,cy]])}await touch('touchEnd',[]);await page.waitForTimeout(500)}
const left=()=>tile.evaluate(el=>[el.style.left,el.style.top].join());const home=await left(),start=await view();
await pinch(40,80);assert.ok(await view()>start*1.7,'spreading two fingers zooms in');
const wide=await view();await pinch(80,40);assert.ok(await view()<wide*.6,'pinching zooms out');
assert.equal(await left(),home,'pinching over a tile does not move it');assert.ok(await tile.isVisible(),'pinching does not open the Board');
assert.ok(Math.abs(await page.evaluate(()=>JSON.parse(localStorage.getItem('silverlight.homeView')).scale)-await view())<.01,'zoom is remembered');
assert.deepEqual(errors,[]);console.log('PASS: home screen pinch zooms in and out without moving or opening Boards.');
}finally{await browser.close();await server.close()}})().catch(e=>{console.error(e);process.exit(1)});
