#!/usr/bin/env node
// Build 09B: compare exactly two saved Bing RSS snapshots without HTTP or writes.
import {lstatSync,readFileSync} from 'node:fs';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {BING_NEWS_LIMITS} from '../shared/bingNewsDiscovery.js';
import {
 compareOfflineBingSnapshots,renderOfflineBingComparison,
} from '../shared/offlineBingSnapshotComparison.js';

const FILE=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.bing-feed\.xml$/;
const SPECIAL=new Map([
 ['--baseline-feed-file','baselineFile'],
 ['--baseline-as-of','baselineAsOf'],
 ['--focused-feed-file','focusedFile'],
 ['--focused-as-of','focusedAsOf'],
 ['--focused-lens','focusedLens'],
]);
const usage=[
 'Usage: npm run research:compare-bing --',
 '  --market "Automotive" --region "USA"',
 '  --question "Where are emerging automotive growth opportunities?"',
 '  --signals demand,technology,risk --lookback-days 30',
 '  --baseline-feed-file automotive-oct13.bing-feed.xml',
 '  --baseline-as-of "2026-10-13T08:44:08Z"',
 '  --focused-feed-file automotive-tech-oct13.bing-feed.xml',
 '  --focused-as-of "2026-10-13T09:55:43Z"',
 '  --focused-lens technology',
 'READ ONLY: two local XML files; no requests, budget changes, file writes or model calls.',
].join('\n');
function extract(argv){
 const picked={},ordinary=[];
 for(let i=0;i<argv.length;i++){
  const key=SPECIAL.get(argv[i]);
  if(key!==undefined){
   const value=argv[++i];
   if(typeof value!=='string'||!value||value.startsWith('--')||
    Object.hasOwn(picked,key))
    throw new TypeError('Repeated or missing comparison option');
   picked[key]=value;
  }else ordinary.push(argv[i]);
 }
 if([...SPECIAL.values()].some(key=>!Object.hasOwn(picked,key)))
  throw new TypeError('Two snapshots, their capture times and a lens are required');
 if(ordinary.includes('--as-of'))
  throw new TypeError('Use the separate --baseline-as-of and --focused-as-of flags');
 const parsed=parseDynamicResearchArgs(ordinary);
 if(parsed.cardsFile!==null||parsed.memoryFile!==null)
  throw new TypeError('Comparison cannot use or write card files or term memory');
 if(picked.baselineFile===picked.focusedFile)
  throw new TypeError('Use two different saved local snapshots');
 return {...picked,research:parsed.research};
}
function localBytes(filename){
 if(!FILE.test(filename))throw new TypeError('Expected a local *.bing-feed.xml filename');
 const stat=lstatSync(filename);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||
  stat.size>BING_NEWS_LIMITS.maxFeedBytes)
  throw new TypeError('Local snapshot is not a bounded regular XML file');
 return readFileSync(filename);
}
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const args=extract(process.argv.slice(2));
  const baselineBytes=localBytes(args.baselineFile);
  const focusedBytes=localBytes(args.focusedFile);
  const result=compareOfflineBingSnapshots({
   research:args.research,
   baseline:{bytes:baselineBytes,asOf:args.baselineAsOf,searchLens:null},
   focused:{bytes:focusedBytes,asOf:args.focusedAsOf,searchLens:args.focusedLens},
  });
  process.stdout.write(renderOfflineBingComparison(result));
 }
}catch(error){
 console.error('Offline Bing comparison stopped: '+
  (error instanceof TypeError?error.message:'Cannot access the specified local RSS snapshots'));
 console.error('No provider requests, quota reservations or remote operations were attempted.');
 console.error(usage);
 process.exitCode=1;
}
