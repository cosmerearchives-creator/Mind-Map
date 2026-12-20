const {chromium}=require('playwright'),assert=require('node:assert/strict');
// Person view: one person in the middle, relatives around them, one-step adds, search, siblings and phone layout.
(async()=>{const server=await require('./serve-assets.cjs')(),browser=await chromium.launch({headless:true,channel:process.env.SILVERLIGHT_BROWSER_CHANNEL||'msedge'});try{
for(const [width,height,label] of [[1400,1000,'desktop'],[390,844,'phone']]){
const page=await browser.newPage({viewport:{width,height},hasTouch:label==='phone'}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
await page.addInitScript(()=>{if(localStorage.seed)return;localStorage.seed='1';const P=(id,name,dates='')=>({id,name,body:'silverlight-rich-v1:<p>Notes for '+name+'</p>',dates}),R=(i,from,to,type='biological')=>({id:'r'+i,from,to,type,label:''});localStorage.setItem('openboard.v1',JSON.stringify({boards:[{id:'tree',title:'Family',cards:[{id:'family',kind:'familyTree',title:'Family',x:40,y:40,width:480,height:300,familyTree:{version:1,people:[P('k','Kaladin','b. 1155'),P('l','Lirin'),P('h','Hesina'),P('t','Tien'),P('s','Syl'),P('o','Oroden')],relationships:[R(1,'l','k'),R(2,'h','k'),R(3,'l','t'),R(4,'h','t'),R(5,'l','h','partner'),R(6,'l','o')]}}],connections:[]}],tabs:['tree'],views:{}}))});
const tree=async()=>{await page.waitForTimeout(450);return (await require('./read-workspace.cjs')(page)).boards[0].cards[0].familyTree};
await page.goto(server.url);await page.locator('[data-board="tree"]').click();await page.locator('[data-clean-person="k"]').click();
assert.match(await page.locator('.ftSelf').innerText(),/Kaladin/);assert.match(await page.locator('.ftParents').innerText(),/Lirin[\s\S]*Hesina/);
assert.match(await page.locator('.ftSiblings').innerText(),/Tien[\s\S]*Same parents/);assert.match(await page.locator('.ftSiblings').innerText(),/Oroden[\s\S]*Half sibling/);
assert.match(await page.locator('.familyProfile').innerText(),/Notes for Kaladin/);
if(label==='phone'){const self=await page.locator('.ftSelf').boundingBox(),parent=await page.locator('.ftParents .ftCard').first().boundingBox();assert.ok(self.width>250&&parent.width>250,'cards fill the phone width');assert.ok(self.x>=0&&self.x+self.width<=width,'no sideways scrolling')}
// One-step add of a new child, shared with the only partner.
await page.locator('.ftPartners [data-ft-add="partner"]').click();await page.locator('[data-ft-pick="s"]').click();assert.match(await page.locator('#familyStatus').innerText(),/Added Syl as Kaladin’s partner/);
await page.locator('.ftChildren [data-ft-add="child"]').click();assert.equal(await page.locator('[data-ft-coparent="s"]').isChecked(),true);
if(label==='phone'){const sheet=await page.locator('.ftSheet').boundingBox();assert.ok(sheet.y+sheet.height>=height-2,'add sheet docks to the bottom on phones')}
await page.locator('#ftName').fill('Gavinor');await page.locator('#ftName').press('Enter');
let t=await tree();const g=t.people.find(p=>p.name==='Gavinor');assert.ok(g);assert.deepEqual(t.relationships.filter(r=>r.to===g.id).map(r=>r.from).sort(),['k','s']);
// Duplicates explain themselves; picking someone links them.
await page.locator('.ftParents [data-ft-add="parent"]').click();assert.equal(await page.locator('#ftMatches [data-ft-pick="l"]').count(),0,'existing parents are not offered again');await page.locator('#ftCancel').click();
// Cycle safety still applies.
await page.locator('.ftChildren [data-ft-add="child"]').click();await page.locator('#ftName').fill('Lir');await page.locator('[data-ft-pick="l"]').click();assert.match(await page.locator('#ftStatus').innerText(),/cycle/);await page.locator('#ftCancel').click();
// Search jumps to anyone; the sibling of a parentless person gets an Unknown parent placeholder.
await page.locator('#familySearch').fill('sy');await page.locator('#familySearch').press('Enter');assert.match(await page.locator('.ftSelf').innerText(),/Syl/);
await page.locator('.ftSiblings [data-ft-add="sibling"]').click();await page.locator('#ftName').fill('Sja-anat');await page.locator('#ftSave').click();
t=await tree();const unknown=t.people.find(p=>p.placeholder);assert.equal(unknown?.name,'Unknown parent');const sja=t.people.find(p=>p.name==='Sja-anat');assert.ok(t.relationships.some(r=>r.from===unknown.id&&r.to==='s')&&t.relationships.some(r=>r.from===unknown.id&&r.to===sja.id));
assert.match(await page.locator('.ftSiblings').innerText(),/Sja-anat/);
// Recent trail, profile links and relationship editing.
await page.locator('.ftRecent [data-ft-person="k"]').click();assert.match(await page.locator('.ftSelf').innerText(),/Kaladin/);
await page.locator('.familyProfile [data-ft-relation="r1"]').click();assert.equal(await page.locator('#relationType').inputValue(),'biological');await page.locator('#relationType').selectOption('adoptive');await page.locator('#relationSave').click();
assert.match(await page.locator('.ftParents').innerText(),/Adoptive/,'relationship edits return to the same person');
await page.locator('#familyPersonDetails').click();assert.equal(await page.locator('#personName').inputValue(),'Kaladin');await page.locator('#personCancel').click();
// Whole tree still works and selecting a person returns to Person view.
await page.locator('#familyOverview').click();assert.equal(await page.locator('[data-person]').count(),9);await page.locator('[data-person="t"]').click();assert.match(await page.locator('.ftSelf').innerText(),/Tien/);
// A new person from the toolbar becomes the focus.
await page.locator('#familyAdd').click();await page.locator('#personName').fill('Hoid');await page.locator('#personSave').click();assert.match(await page.locator('.ftSelf').innerText(),/Hoid/);
await page.waitForTimeout(400);await page.reload();await page.locator('[data-family-expand]').click();assert.equal(await page.locator('.familyStage').count(),1);assert.equal((await tree()).people.length,10);
assert.deepEqual(errors,[]);await page.close()}
console.log('PASS: Person view focus, one-step relative adds with shared partners, derived full/half siblings, Unknown parent placeholders, search, recent trail, profile relationship edits, whole-tree overview and phone layout.');
}finally{await browser.close();await server.close()}})().catch(e=>{console.error(e);process.exit(1)});
