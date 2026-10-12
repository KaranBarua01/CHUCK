import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const discover=fileURLToPath(new URL('../scripts/discover-bing-news.mjs',import.meta.url));
const replay=fileURLToPath(new URL('../scripts/replay-bing-rss.mjs',import.meta.url));
const capture='2026-10-12T18:55:33Z';
const args=['--market','Automotive','--region','USA',
 '--question','Where are emerging automotive growth opportunities?',
 '--signals','demand,technology,risk','--lookback-days','30'];
const xmlText='<?xml version="1.0" encoding="UTF-8"?>'+
 '<rss version="2.0"><channel><title>Market news index</title>'+
 '<item><title>Current electronics investments</title>'+
 '<link>https://news.example.net/recent</link>'+
 '<pubDate>Mon, 12 Oct 2026 14:00:00 GMT</pubDate></item>'+
 '<item><title>Old vehicle supplier investment</title>'+
 '<link>https://news.example.net/old</link>'+
 '<pubDate>Mon, 01 Jun 2026 12:00:00 GMT</pubDate></item>'+
 '<item><title>Unusually future dated news</title>'+
 '<link>https://news.example.net/future</link>'+
 '<pubDate>Tue, 13 Oct 2026 20:00:00 GMT</pubDate></item>'+
 '</channel></rss>';

test('local replay accepts bounded stored feed and distinguishes date bands without a request',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-replay-'));
 try{
  const filename='captured.bing-feed.xml';
  writeFileSync(join(dir,filename),xmlText);
  const response=spawnSync(process.execPath,[replay,
   '--feed-file',filename,'--as-of',capture,...args
  ],{cwd:dir,encoding:'utf8'});
  assert.equal(response.status,0,response.stderr);
  assert.match(response.stdout,/OFFLINE Bing RSS Replay/);
  assert.match(response.stdout,/Feed records:\*\* 3; accepted: 1; rejected: 2/);
  assert.match(response.stdout,/before lookback: 1/);
  assert.match(response.stdout,/after capture: 1/);
  assert.match(response.stdout,/outside_time_window: 2/);
  assert.match(response.stdout,/news\.example\.net\/recent/);
  assert.doesNotMatch(response.stdout,/news\.example\.net\/old/);
  assert.doesNotMatch(response.stdout,/news\.example\.net\/future/);
  assert.match(response.stdout,/Network requests: 0; local file writes: 0/);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(readFileSync(join(dir,filename),'utf8'),xmlText);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('offline replay refuses missing capture times, oversized, malformed or unsafe inputs',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-replay-fail-'));
 try{
  writeFileSync(join(dir,'bad.bing-feed.xml'),'not RSS');
  const noAsOf=spawnSync(process.execPath,[replay,'--feed-file','bad.bing-feed.xml',
   ...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(noAsOf.status,0);
  assert.match(noAsOf.stderr,/Original --as-of capture UTC is required/);
  const invalid=spawnSync(process.execPath,[replay,'--feed-file','bad.bing-feed.xml',
   '--as-of',capture,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(invalid.status,0);
  assert.match(invalid.stderr,/RSS|not_rss_root/);
  const noFile=spawnSync(process.execPath,[replay,'--feed-file','missing.bing-feed.xml',
   '--as-of',capture,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(noFile.status,0);
  writeFileSync(join(dir,'huge.bing-feed.xml'),'x'.repeat(65537));
  const oversized=spawnSync(process.execPath,[replay,'--feed-file','huge.bing-feed.xml',
   '--as-of',capture,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(oversized.status,0);
  assert.match(oversized.stderr,/Unsafe or oversized/);
  const badName=spawnSync(process.execPath,[replay,'--feed-file','../secret.txt',
   '--as-of',capture,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(badName.status,0);
  assert.match(badName.stderr,/local \*\.bing-feed\.xml filename/);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('a snapshot in preview mode is refused with no network or local budget spend',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-feed-preview-'));
 try{
  const run=spawnSync(process.execPath,[discover,...args,
   '--save-feed-file','news.bing-feed.xml'],{cwd:dir,encoding:'utf8'});
  assert.notEqual(run.status,0);
  assert.match(run.stderr,/Cannot save files without executing discovery/);
  assert.equal(existsSync(join(dir,'news.bing-feed.xml')),false);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('existing opted-in local feed snapshot fails before another provider request',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-feed-existing-'));
 try{
  const file='news.bing-feed.xml';
  writeFileSync(join(dir,file),'existing local snapshot');
  const run=spawnSync(process.execPath,[discover,...args,
   '--save-feed-file',file,
   '--confirm-live-search','I_APPROVE_ONE_BING_NEWS_RSS_SEARCH'
  ],{cwd:dir,encoding:'utf8'});
  assert.notEqual(run.status,0);
  assert.match(run.stderr,/Failure stage: local_feed_preflight/);
  assert.match(run.stderr,/already exists/);
  assert.equal(readFileSync(join(dir,file),'utf8'),'existing local snapshot');
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('offline replay does not call deployed Workers or model APIs',()=>{
 const code=readFileSync(new URL('../scripts/replay-bing-rss.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|api\.openai\.com|wrangler\s+deploy/);
});
