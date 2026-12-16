const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:'msedge'});try{const page=await browser.newPage({viewport:{width:1400,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{window.chrome={webview:{postMessage:()=>{},addEventListener:()=>{}}};localStorage.setItem('openboard.v1',JSON.stringify({boards:[{id:'root',title:'Cosmere',cards:[{id:'r',kind:'nested',title:'Roshar',boardId:'roshar',x:100,y:100}]},{id:'roshar',title:'Roshar',cards:[{id:'a',kind:'nested',title:'Alethi',boardId:'alethi',x:100,y:100}]},{id:'alethi',title:'Alethi',cards:[{id:'one',kind:'text',title:'One',body:'Text',x:100,y:100}]}],tabs:[],views:{}}))});
await page.goto(server.url);await page.locator('[data-board="root"]').click();
const active=()=>page.locator('.tab.active .tabName').innerText();
await page.locator('[data-card="r"]').dblclick({position:{x:40,y:40}});assert.equal(await active(),'Roshar');
await page.locator('[data-card="a"]').dblclick({position:{x:40,y:40}});assert.equal(await active(),'Alethi');
// A selected note blocks Backspace navigation.
await page.locator('#canvas').click({position:{x:900,y:700}});
await page.keyboard.press('Control+a');assert.equal(await page.locator('.multiSelected').count(),1);
await page.keyboard.press('Backspace');assert.equal(await active(),'Alethi');assert.equal(await page.locator('[data-card="one"]').count(),1);
await page.keyboard.press('Escape');assert.equal(await page.locator('#canvas [data-card].selected').count(),0);
// Typing in a field keeps Backspace for text.
await page.locator('[data-card="one"]').dispatchEvent('contextmenu',{clientX:400,clientY:300});await page.getByRole('menuitem',{name:'Edit note',exact:true}).click();const rich=page.locator('.richEditor[contenteditable="true"]');await rich.focus();await rich.press('End');await page.keyboard.type('XY');await page.keyboard.press('Backspace');const typed=await rich.innerText();assert.ok(typed.includes('X')&&!typed.includes('XY'),'Backspace deletes text while editing');await page.keyboard.press('Escape');await page.locator('#modalRoot > *').waitFor({state:'detached'});assert.equal(await active(),'Alethi');
await page.keyboard.press('Escape');await page.evaluate(()=>document.activeElement?.blur());
// With nothing selected, Backspace walks back through the boards visited.
await page.keyboard.press('Backspace');assert.equal(await active(),'Roshar');
await page.keyboard.press('Backspace');assert.equal(await active(),'Cosmere');
await page.keyboard.press('Backspace');assert.equal(await active(),'Cosmere');
assert.deepEqual(errors,[]);console.log('PASS: Backspace returns to the previous board only when no note is selected and no field is being edited.')}finally{await browser.close();await server.close()}})().catch(e=>{console.error(e);process.exit(1)});
