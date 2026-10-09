import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../dashboard/index.html',import.meta.url),'utf8');
const snapshot=JSON.parse(readFileSync(new URL('../dashboard/status.json',import.meta.url),'utf8'));
const match=html.match(/const FALLBACK = (\{[\s\S]*?\});\s*let state=/);
if(!match)throw Error('The offline status snapshot was not embedded correctly');
const embedded=JSON.parse(match[1]);

test('read-only HTML uses the exact same verified data as its hosted status file',()=>{
  assert.deepEqual(embedded,snapshot);
  assert.equal(snapshot.schemaVersion,1);
  assert.equal(snapshot.mode,'verified_snapshot');
  assert.equal(snapshot.metrics.latestTestsPassed,86);
  assert.equal(snapshot.metrics.latestTestsFailed,0);
  assert.equal(snapshot.metrics.researchJobs,1);
  assert.equal(snapshot.metrics.jobsCancelled,1);
  assert.equal(snapshot.metrics.sourcesApproved,0);
  assert.equal(snapshot.metrics.evidenceItems,0);
  assert.equal(snapshot.metrics.documents,0);
  assert.equal(snapshot.events.length,5);
  assert.ok(snapshot.systems.some(s=>s.id==='collector'&&s.state==='inactive'));
  assert.ok(snapshot.systems.some(s=>s.id==='analyst'&&s.state==='inactive'));
});

test('page labels its values as historical snapshots, never current Cloudflare/billing telemetry',()=>{
  assert.match(html,/Verified snapshot, not live/);
  assert.match(html,/not real-time totals/i);
  assert.match(html,/not live Cloudflare monitoring/);
  assert.match(html,/Actual month-to-date spend/);
  assert.match(html,/Unknown/);
  assert.match(html,/budget target/i);
  assert.equal(snapshot.safety.monthlySpend,'not_connected');
  assert.equal(snapshot.safety.liveMetrics,'not_connected');
  assert.equal(snapshot.safety.newResearch,'off');
  assert.equal(snapshot.safety.crawling,'off');
  assert.equal(snapshot.safety.aiInference,'off');
});

test('zero-bundle page never reads or stores API tokens, calls private routes or changes D1',()=>{
  assert.doesNotMatch(html,/\bMI_API_TOKEN\b|\bCLOUDFLARE_API_TOKEN\b|secret[_-]?key/i);
  assert.doesNotMatch(html,/\blocalStorage\b|\bsessionStorage\b|\bdocument\.cookie\b/);
  assert.doesNotMatch(html,/\binnerHTML\b|\bexecCommand\b|\beval\(/);
  assert.doesNotMatch(html,/\bfetch\(\s*['"]https?:/);
  assert.doesNotMatch(html,/\/v1\/(research|system)\/|\/api\/create|\/cancel\W*['"]/);
  assert.match(html,/fetch\("\.\/status\.json\?now="/);
  assert.match(html,/credentials:"omit"/);
  assert.match(html,/document\.createElement/);
  assert.match(html,/Content-Security-Policy/);
  assert.match(html,/default-src 'none'/);
  assert.match(html,/connect-src 'self'/);
});

test('the dashboard contains useful functional read-only navigation and filters',()=>{
  for(const id of ['overview','activity','sources','systems','events','search','refresh']){
    assert.match(html,new RegExp('id="'+id+'"'));
  }
  for(const filter of ['all','build','database','security']){
    assert.match(html,new RegExp('data-filter="'+filter+'"'));
  }
  assert.match(html,/addEventListener\("click"/);
  assert.match(html,/addEventListener\("input"/);
  assert.match(html,/location\.protocol==="file:"/);
  assert.match(html,/setInterval\(\(\)=>refresh\(true\),60000\)/);
});

test('site snapshot includes only bounded text and GitHub-verifiable timeline links',()=>{
  const ids=new Set();
  for(const e of snapshot.events){
    assert.ok(!ids.has(e.id));ids.add(e.id);
    assert.ok(['build','database','security','release'].includes(e.type));
    assert.ok(typeof e.title==='string'&&e.title.length<=120);
    assert.ok(typeof e.detail==='string'&&e.detail.length<=400);
    const url=new URL(e.url);
    assert.equal(url.protocol,'https:');
    assert.equal(url.hostname,'github.com');
    assert.ok(url.pathname.startsWith('/KaranBarua01/CHUCK/'));
    assert.ok(['passed','verified'].includes(e.status));
  }
  const raw=JSON.stringify(snapshot);
  assert.doesNotMatch(raw,/job_[0-9a-f-]{36}|sk-proj-|Bearer\s|MI_API_TOKEN/);
  assert.equal(snapshot.recordedAt,'2026-10-09T16:47:05Z');
});

test('phase one freeze and the live Worker code are not edited to serve the static page',()=>{
  const worker=readFileSync(new URL('../chph2-mi-api/src/index.js',import.meta.url),'utf8');
  assert.doesNotMatch(worker,/dashboard\/index|\/control-room/);
  const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
  assert.equal(collector.includes('status: 404'),true);
});
