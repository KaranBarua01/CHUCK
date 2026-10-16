#!/usr/bin/env node
// BUILD_12A: print one FICTIONAL in-memory Census API JSON replay.
// This does NOT fetch, register secrets, read files or contact Cloudflare.
import {inspectOhioMachineShopsMock,renderOhioMachineShopsMock}
 from '../shared/cbp23ApiMockCapture.js';

const args=process.argv.slice(2);
if(args.length!==0){
 console.error('BUILD_12A fictional mock accepts no flags, live requests, keys or URLs.');
 process.exitCode=1;
}else{
 const header=['NAME','NAICS2017','ESTAB','EMP','PAYANN',
  'LFO','EMPSZES','state','ESTAB_F','EMP_F','PAYANN_F','YEAR','NAICS2017_LABEL'];
 // These values are invented test fixtures, NOT government statistics.
 const row=['Ohio','332710','0','N','21000','001','001','39',
  '','','D','2023','Machine Shops'];
 const bytes=Buffer.from(JSON.stringify([header,row]),'utf8');
 const midpoint=Math.ceil(bytes.length/2);
 const report=inspectOhioMachineShopsMock({
  asOf:'2026-10-16T12:00:00Z',
  response:{
   status:200,contentType:'application/json',
   contentLength:String(bytes.length),
   redirectCount:0,attemptCount:1,completedAtMs:30,
   frames:[{atMs:10,bytes:bytes.subarray(0,midpoint)},
    {atMs:20,bytes:bytes.subarray(midpoint)}],
  },
 });
 process.stdout.write(renderOhioMachineShopsMock(report)+'\n');
}
