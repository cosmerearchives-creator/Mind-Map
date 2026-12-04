const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const serve = require('./serve-assets.cjs');

function seedWorkspace() {
  window.auditTransactions = 0;
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    window.auditTransactions++;
    return transaction.apply(this, args);
  };
  if (localStorage.getItem('auditSeed')) return;
  const boards = Array.from({length:250}, (_, i) => ({
    id:'b'+i, title:'Board '+i, stickyLayoutVersion:1, connections:[],
    cards:Array.from({length:18}, (_, k) => ({
      id:'s'+k, kind:'text', body:'Synthetic note '+k, x:40+k*200, y:40, width:195, height:100
    }))
  }));
  localStorage.setItem('openboard.v1', JSON.stringify({boards,tabs:[],views:{}}));
  localStorage.setItem('auditSeed', '1');
}

async function profile(browser, url, rate) {
  const viewport = rate===1 ? {width:1400,height:1000} : {width:390,height:844};
  const page = await browser.newPage({viewport,hasTouch:rate!==1});
  try {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', {rate});
    await page.addInitScript(seedWorkspace);
    await page.goto(url);
    await page.waitForFunction(() => SilverlightAssetStore.stats.boardsWritten===250);
    const samples = [];
    for (let i=0; i<5; i++) {
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll('.boardTile').length===250 && !document.querySelector('.app').inert);
      const sample = await page.evaluate(() => {
        const readyMs = Math.round(performance.now()), transactions = window.auditTransactions;
        let summaryCalls = 0;
        const original = SilverlightAssets.boardInfo;
        SilverlightAssets.boardInfo = (...args) => { summaryCalls++; return original(...args); };
        try {
          const search = document.querySelector('#search');
          search.value = 'Board 2';
          search.dispatchEvent(new InputEvent('input'));
        } finally { SilverlightAssets.boardInfo = original; }
        return {readyMs,transactions,summaryCalls};
      });
      assert.equal(await page.locator('.boardTile').count(), 61);
      assert.ok(sample.transactions < 20, 'Restoring 250 Boards should use a bounded number of transactions');
      assert.ok(sample.summaryCalls <= 250, 'Search should read each Board summary at most once');
      samples.push(sample);
    }
    console.log(JSON.stringify({rate,viewport,samples}));
  } finally { await page.close(); }
}

(async () => {
  const server = await serve();
  let browser;
  try {
    browser = await chromium.launch({channel:'msedge',headless:true});
    for (const rate of [1,4]) await profile(browser, server.url, rate);
  } finally { await browser?.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
