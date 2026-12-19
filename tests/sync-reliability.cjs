// Live sync reliability: edit deferrals keep a short retry, unreadable cloud copies are quarantined,
// hidden apps still send unsent edits, and cleanup waits for a complete checkpoint.
let uuid = 0;
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../app/src/main/assets/auto-sync.js'), 'utf8');
const retention = require('../app/src/main/assets/snapshot-retention.js');

function harness({ files = [], download, writeSync, meta: extra = {}, bridge, auto: extraAuto = {} } = {}) {
  let cycle, durable;
  const requests = [], listeners = {}, statuses = [], pruned = [];
  const state = { boards: [] };
  const initial = { version: 1, enabled: true, account: 'a', dataset: 'd', device: 'pc', records: [], seen: [], files: [], published: 'records', publishedRecords: {}, ...extra };
  const auto = { capture: m => structuredClone(m), merge: r => r, projection: () => ({ workspace: state, missing: [], conflicts: [] }), observed: m => m,
    verify: async s => { if (s.bad) throw Error('Unsupported automatic sync snapshot.'); return []; }, ...extraAuto };
  const document = { visibilityState: 'visible', addEventListener(type, fn) { listeners[type] = fn; },
    querySelector(selector) { return selector === '#driveSync' ? { dataset: {}, setAttribute() {} } : selector === '#autoStatus' ? { set textContent(v) { statuses.push(v); } } : null; } };
  const sandbox = { crypto: { randomUUID: () => '00000000-0000-4000-8000-' + String(++uuid).padStart(12, '0') }, window: { addEventListener() {}, ...(bridge ? { ArcanumBackgroundSync: bridge } : {}) }, document, navigator: { onLine: true }, setInterval() { return 1; }, clearInterval() {}, Date, Math, console, SyntaxError,
    SilverlightRetention: retention,
    SilverlightAssets: { clone: structuredClone, intern: x => x, resolveReferences: x => x, fingerprint: JSON.stringify, syncFingerprint: JSON.stringify },
    SilverlightSync: { revision: async () => 'records', workspace: w => w }, SilverlightAuto: auto,
    SilverlightTasks: { run: async (op, { method, values }) => auto[method](...values) },
    SilverlightSyncDiagnostics: { STAGES: {}, create: () => ({ stage() {}, begin() {}, finish() {}, snapshot() { return null; } }) },
    SilverlightLiveScheduler: { create: fn => (cycle = fn, { request(delay) { requests.push(delay); }, cancel() {} }) } };
  const app = { getState: () => state, ready: () => true, canSync: () => true, readSync: async () => structuredClone(initial),
    writeSync: async (w, m) => { if (writeSync) await writeSync(m); durable = structuredClone(m); } };
  const transport = { isManualBusy: () => false, list: async () => files,
    request: async (op, args) => {
      if (op === 'session') return { connected: true, accountId: 'a' };
      if (op === 'download') return download(args.fileId);
      if (op === 'prune') { pruned.push(args.fileId); return { removed: true }; }
      throw Error('Unexpected ' + op);
    } };
  vm.runInNewContext(source, sandbox);
  const api = sandbox.window.installAutoSync(app, transport);
  return { api, run: () => cycle(), requests, listeners, document, statuses, pruned, durable: () => durable };
}

(async () => {
  // 1. A local edit during sync is a deferral: no growing backoff, no error status.
  {
    let fail = 3;
    const h = harness({ writeSync: () => { if (fail-- > 0) throw Error('Workspace changed; retrying sync without replacing edits.'); } });
    await h.api.start(); h.api.changed(['b1']);
    for (let i = 0; i < 3; i++) { h.requests.length = 0; await h.run(); assert.deepEqual(h.requests, [1000], 'deferral retries after 1 s'); }
    assert.ok(h.statuses.some(s => /Waiting for your edits/.test(s)));
    h.requests.length = 0; await h.run(); assert.ok(h.durable()?.lastSynced, 'sync completes once edits settle');
  }
  // 2. Generic failures still back off, with jitter.
  {
    const h = harness({ writeSync: () => { throw Error('Storage failed'); } });
    await h.api.start(); h.api.changed(['b1']); h.requests.length = 0;
    await h.run(); const first = h.requests.at(-1); assert.ok(first >= 2400 && first <= 3600, 'first retry about 3 s, got ' + first);
    await h.run(); const second = h.requests.at(-1); assert.ok(second >= 4800 && second <= 7200, 'second retry about 6 s, got ' + second);
  }
  // 3. An unreadable cloud copy is quarantined after three attempts; other copies still sync.
  {
    const created = new Date().toISOString();
    const files = [{ id: 'bad', createdTime: created, appProperties: { protocol: 'auto-v1', dataset: 'd' } }, { id: 'good', createdTime: created, appProperties: { protocol: 'auto-v1', dataset: 'd' } }];
    let downloads = 0;
    const h = harness({ files, download: id => { downloads++; return { snapshot: id === 'bad' ? { bad: true } : { auto: { coveredFiles: [] } } }; } });
    await h.api.start();
    for (let i = 0; i < 2; i++) { await assert.doesNotReject(h.run()); assert.equal(h.durable()?.lastSynced, undefined, 'still retrying'); }
    await h.run();
    assert.ok(h.durable().files.includes('good') && !h.durable().files.includes('bad'), 'good copy merged, bad copy not marked known');
    assert.ok(h.statuses.some(s => /could not be read/.test(s)), 'quarantine is reported');
    const before = downloads; await h.run(); assert.equal(downloads, before, 'quarantined copy is not downloaded again');
  }
  // 4. Hiding the app with unsent edits still schedules a sync; with nothing pending it stops.
  {
    const h = harness();
    await h.api.start(); await h.run();
    h.document.visibilityState = 'hidden'; h.requests.length = 0; h.listeners.visibilitychange();
    assert.deepEqual(h.requests, [], 'nothing pending: no hidden work');
    h.api.changed(['b1']); h.requests.length = 0; h.listeners.visibilitychange();
    assert.ok(h.requests.includes(0), 'pending edits are flushed while hidden');
  }
  // 5. Cleanup is on by default but only after a complete checkpoint, never after a sparse delta.
  {
    const old = i => new Date(Date.now() - (40 + i) * 86400000).toISOString();
    const files = [{ id: 'cp', createdTime: new Date().toISOString(), appProperties: { protocol: 'auto-v1', dataset: 'd', device: 'pc', revision: 'rcp' } },
      ...Array.from({ length: 12 }, (_, i) => ({ id: 'o' + i, createdTime: old(i), appProperties: { protocol: 'auto-v1', dataset: 'd', device: 'pc', revision: 'r' + i } }))];
    const ids = files.map(f => f.id);
    let h = harness({ files, meta: { files: ids, publishedFile: 'cp', publishedRevision: 'rcp', incrementalHistory: true, publishedCheckpoint: false } });
    await h.api.start(); h.api.changed(['b1']); await h.run();
    assert.equal(h.pruned.length, 0, 'no cleanup after a sparse upload');
    h = harness({ files, meta: { files: ids, publishedFile: 'cp', publishedRevision: 'rcp', incrementalHistory: true, publishedCheckpoint: true } });
    await h.api.start(); h.api.changed(['b1']); await h.run();
    assert.equal(h.pruned.length, 3, 'cleanup keeps the 10 newest and removes older covered copies');
    h = harness({ files, meta: { files: ids, publishedFile: 'cp', publishedRevision: 'rcp', incrementalHistory: true, publishedCheckpoint: true, cleanupEnabled: false } });
    await h.api.start(); h.api.changed(['b1']); await h.run();
    assert.equal(h.pruned.length, 0, 'an explicit opt-out is respected');
  }
  // 6. Android: unsent work arms native background sync, which starts in onPause and is adopted by the page.
  {
    const sent = [], bridge = { postMessage: m => sent.push(JSON.parse(m)) };
    const h = harness({ bridge });
    await h.api.start(); await h.run();
    assert.equal(sent.filter(m => m.op === 'arm').at(-1)?.pending, false, 'disarmed once clean');
    h.api.changed(['b1']);
    const armedMsg = sent.at(-1); assert.equal(armedMsg.op, 'arm'); assert.equal(armedMsg.pending, true);
    h.document.visibilityState = 'hidden';
    bridge.onmessage({ data: JSON.stringify({ id: armedMsg.id, status: 'started' }) });
    h.requests.length = 0; await h.run();
    assert.ok(h.durable()?.lastSynced, 'hidden sync ran under the native session');
    assert.ok(sent.some(m => m.op === 'finish' && m.id === armedMsg.id), 'native session finished when nothing is pending');
  }
  // 7. A device catching up merges and saves about one workspace's worth of cloud copies per cycle, newest first, and uploads only once caught up.
  {
    const rec = (id, clock) => ({ id, versions: [{ clock, board: { id, title: id, cards: [] } }] });
    const copies = { f3: [rec('b1', [['pc', 3]]), rec('b2', [['pc', 3]])], f2: [rec('b1', [['pc', 2], ['tablet', 1]]), rec('b2', [['pc', 2]])], f1: [rec('b1', [['pc', 1]])] };
    const files = [{ id: 'f1', createdTime: '2026-01-01T00:00:00Z' }, { id: 'f2', createdTime: '2026-01-02T00:00:00Z' }, { id: 'f3', createdTime: '2026-01-03T00:00:00Z' }].map(f => ({ ...f, appProperties: { protocol: 'auto-v1', dataset: 'd' } }));
    const order = [], dominates = (a, b) => b.every(([d, n]) => (a.find(x => x[0] === d)?.[1] || 0) >= n);
    const h = harness({ files, meta: { records: [rec('b1', [['pc', 1]]), rec('b2', [['pc', 1]])] },
      download: id => { order.push(id); return { snapshot: { auto: { coveredFiles: [] }, id } }; },
      auto: { verify: async s => structuredClone(copies[s.id]), clockJoin: c => c, dominates, observedSeen: m => m.seen } });
    await h.api.start();
    await h.run();
    assert.deepEqual(order, ['f3'], 'first step stops after one full copy');
    assert.deepEqual(h.durable().files, ['f3'], 'progress is saved after the step');
    assert.equal(h.requests.at(-1), 300, 'the next step starts right away');
    await h.run();
    assert.deepEqual(order, ['f3', 'f2'], 'the next step continues with the remaining copies');
    await h.run();
    assert.deepEqual(order, ['f3', 'f2', 'f1']);
    assert.deepEqual([...h.durable().files].sort(), ['f1', 'f2', 'f3'], 'every copy is merged in the end');
  }
  console.log('PASS: catching up in saved steps, newest copy first.');
  console.log('PASS: edit deferrals retry promptly, failures back off with jitter, unreadable copies are quarantined, hidden apps flush unsent edits, Android arms background sync before leaving the foreground, cleanup waits for a complete checkpoint.');
})().catch(e => { console.error(e); process.exit(1); });
