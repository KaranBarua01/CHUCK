#!/usr/bin/env node
// CHUCK industry sectors are operator hypotheses, never verified trend data.
import {lstatSync,readFileSync} from 'node:fs';
import {previewNaicsHypotheses,renderNaicsHypotheses} from '../shared/naicsHypothesisPreview.js';

const FILE=new URL('../config/industrial-naics-hypotheses.v1.json',import.meta.url);
const USAGE='Usage: npm run research:naics-targets -- [--vintage 2022|2017]';
try{
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help')process.stdout.write(USAGE+'\n');
 else{
  if(args.length!==0&&!(args.length===2&&args[0]==='--vintage'))
   throw new TypeError('Only --vintage is supported');
  const s=lstatSync(FILE);
  if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>16384)
   throw new TypeError('Unsafe bundled NAICS map');
  const catalog=JSON.parse(readFileSync(FILE,'utf8'));
  const packet=previewNaicsHypotheses(catalog,{
   referenceVintage:args.length?args[1]:'2022',
  });
  process.stdout.write(renderNaicsHypotheses(packet));
 }
}catch(e){
 console.error('Offline NAICS targets preview stopped: '+
  (e instanceof TypeError||e instanceof SyntaxError?e.message:'Cannot read local map'));
 console.error('No data API, publisher or Cloudflare request attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
