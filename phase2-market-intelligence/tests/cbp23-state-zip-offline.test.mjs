import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {
 mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,symlinkSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

import {
 CBP23_FULL_STATE_FIELDS,CBP23_ZIP_MAX_BYTES,CBP23_CSV_MAX_BYTES,
 CBP23_CANONICAL_URL,inspectCbp23Zip,projectCbp23Zip,
} from '../shared/cbp23ZipOffline.js';
import {
 parseOfflineIndustryStatistics,renderOfflineIndustryStatistics,
} from '../shared/offlineIndustryStatistics.js';

const CLI=fileURLToPath(new URL('../scripts/project-cbp23-state-zip.mjs',import.meta.url));
const AS_OF='2026-10-14T00:00:00Z';
const FIELDS=CBP23_FULL_STATE_FIELDS;
function independentCrc(buffer){
 let c=0xffffffff;
 for(const b of buffer){
  c^=b;
  for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;
 }
 return (c^0xffffffff)>>>0;
}
function row({state='39',naics='336412',lfo='-',emp='5600',
 empFlag='G',q1='80000',qFlag='H',ap='350000',
 apFlag='J',est='45'}={}){
 const v=Array(FIELDS.length).fill('0');
 for(const [key,val] of Object.entries({
  FIPSTATE:state,NAICS:naics,LFO:lfo,EMP_NF:empFlag,
  EMP:emp,QP1_NF:qFlag,QP1:q1,AP_NF:apFlag,AP:ap,EST:est,
 }))v[FIELDS.indexOf(key)]=val;
 return v.join(',');
}
function csv({header=FIELDS.map(x=>x.toLowerCase()),rows=null,endLine=true}={}){
 const lines=rows||[
  row(),row({state:'09',emp:'0',empFlag:'N',q1:'0',
   qFlag:'N',ap:'0',apFlag:'N',est:'10'}),
  row({naics:'333242',emp:'18000',est:'84',ap:'400000'}),
  row({lfo:'C',est:'3'}),
  row({naics:'336413'}),
 ];
 return header.join(',')+'\r\n'+lines.join('\r\n')+(endLine?'\r\n':'');
}
function zip(source=csv(),{
 member='cbp23st.txt',method=8,descriptor=false,
 unixMode=0x81a4,extra=Buffer.alloc(0),
 centralExtra=Buffer.alloc(0),
}={}){
 const raw=Buffer.from(source,'utf8'),name=Buffer.from(member,'utf8');
 const deflated=method===8?deflateRawSync(raw):raw;
 const crc=independentCrc(raw),flag=descriptor?8:0;
 const local=Buffer.alloc(30+name.length+extra.length);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);
 local.writeUInt16LE(flag,6);local.writeUInt16LE(method,8);
 local.writeUInt32LE(descriptor?0:crc,14);
 local.writeUInt32LE(descriptor?0:deflated.length,18);
 local.writeUInt32LE(descriptor?0:raw.length,22);
 local.writeUInt16LE(name.length,26);local.writeUInt16LE(extra.length,28);
 name.copy(local,30);extra.copy(local,30+name.length);
 const dataDescriptor=descriptor?Buffer.alloc(16):Buffer.alloc(0);
 if(descriptor){
  dataDescriptor.writeUInt32LE(0x08074b50,0);
  dataDescriptor.writeUInt32LE(crc,4);
  dataDescriptor.writeUInt32LE(deflated.length,8);
  dataDescriptor.writeUInt32LE(raw.length,12);
 }
 const central=Buffer.alloc(46+name.length+centralExtra.length);
 central.writeUInt32LE(0x02014b50,0);
 central.writeUInt16LE((3<<8)|20,4);
 central.writeUInt16LE(20,6);
 central.writeUInt16LE(flag,8);central.writeUInt16LE(method,10);
 central.writeUInt32LE(crc,16);
 central.writeUInt32LE(deflated.length,20);
 central.writeUInt32LE(raw.length,24);
 central.writeUInt16LE(name.length,28);
 central.writeUInt16LE(centralExtra.length,30);
 central.writeUInt16LE(0,32);
 central.writeUInt16LE(0,34);
 central.writeUInt32LE((unixMode<<16)>>>0,38);
 central.writeUInt32LE(0,42);
 name.copy(central,46);centralExtra.copy(central,46+name.length);
 const cdStart=local.length+deflated.length+dataDescriptor.length;
 const eocd=Buffer.alloc(22);
 eocd.writeUInt32LE(0x06054b50,0);
 eocd.writeUInt16LE(1,8);
 eocd.writeUInt16LE(1,10);
 eocd.writeUInt32LE(central.length,12);
 eocd.writeUInt32LE(cdStart,16);
 return Buffer.concat([local,deflated,dataDescriptor,central,eocd]);
}
function opts(x={}){
 return {codes:['336412','333242'],states:[],asOf:AS_OF,...x};
}
async function normalize(buf,options=opts()){
 const packet=await projectCbp23Zip(buf,options);
 const stats=parseOfflineIndustryStatistics(packet.projectedCsvBytes,{
  dataset:'cbp_state_2023',referenceYear:2023,naicsVintage:'2017',
  naicsCodes:options.codes,asOf:options.asOf,
 });
 return {packet,stats};
}

test('exact Census 2020-2023 state layout includes 73 columns and special names',()=>{
 assert.equal(FIELDS.length,73);
 assert.deepEqual(FIELDS.slice(0,10),[
  'FIPSTATE','NAICS','LFO','EMP_NF','EMP','QP1_NF',
  'QP1','AP_NF','AP','EST',
 ]);
 assert.ok(FIELDS.includes('E<5NF'));
 assert.ok(FIELDS.includes('N<5'));
 assert.equal(new Set(FIELDS).size,73);
 assert.equal(CBP23_CANONICAL_URL,
  'https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip');
});

test('deflated ZIP produces 10H-compatible projection with correct units and suppression',async()=>{
 const bytes=zip();
 const meta=inspectCbp23Zip(bytes);
 assert.equal(meta.entryName,'cbp23st.txt');
 assert.equal(meta.compression,'deflate');
 assert.equal(meta.singleRegularMember,true);
 const {packet,stats}=await normalize(bytes);
 assert.equal(packet.mode,'chmi-cbp23-state-offline-projection-v1');
 assert.equal(packet.csvDataRowsInspected,5);
 assert.equal(packet.matchingAllLfoRows,3);
 assert.equal(packet.recordLayoutMatchesPublishedDictionary,true);
 assert.equal(packet.ZIP.expandedBytes,Buffer.byteLength(csv()));
 assert.equal(packet.projectedCsvBytes.toString('utf8').split('\n')[0],
  'fipstate,naics,lfo,emp_nf,emp,qp1_nf,qp1,ap_nf,ap,est');
 assert.equal(stats.rawCsvDataRows,3);
 assert.equal(stats.matchedRecordCount,3);
 assert.equal(stats.naicsVintage,'2017');
 const suppressed=stats.rows.find(r=>r.stateFips==='09');
 assert.equal(suppressed.establishments,'10');
 assert.equal(suppressed.employment,null);
 assert.equal(suppressed.annualPayrollThousandUsd,null);
 const ohio=stats.rows.find(r=>r.stateFips==='39'&&r.naics==='336412');
 assert.equal(ohio.annualPayrollThousandUsd,'350000');
 assert.match(renderOfflineIndustryStatistics(stats),/thousands of USD/);
 for(const k of ['publisherBytesAuthenticated','releaseVersionVerified',
  'publishedReuseApproved','collectionEnabled','productionReady'])
  assert.equal(packet[k],false,k);
 for(const k of ['networkRequests','cloudflareWrites','modelCalls','liveRequestsApproved'])
  assert.equal(packet[k],0,k);
 assert.equal(stats.trustedSourceApproval,false);
 assert.equal(stats.productionReady,false);
 assert.equal(packet.fullCsvCRC32,independentCrc(Buffer.from(csv())));
 assert.equal(packet.projectedCsvSha256.length,64);
 assert.equal(packet.fullCsvSha256.length,64);
 assert.equal(packet.ZIP.localZipSha256.length,64);
});

test('stored ZIP and signed data descriptors are accepted with verified CRC',async()=>{
 for(const method of [0,8]){
  for(const descriptor of [false,true]){
   const z=zip(csv({endLine:false}),{method,descriptor,member:'cbp23st.csv'});
   const {packet,stats}=await normalize(z);
   assert.equal(stats.matchedRecordCount,3);
   assert.equal(packet.ZIP.entryName,'cbp23st.csv');
   assert.equal(packet.fullCsvCRC32,independentCrc(Buffer.from(csv({endLine:false}))));
  }
 }
});

test('state and industry filters act on the whole official-format row',async()=>{
 const {packet,stats}=await normalize(zip(),opts({states:['09'],codes:['336412']}));
 assert.equal(packet.csvDataRowsInspected,5);
 assert.equal(packet.matchingAllLfoRows,1);
 assert.equal(stats.rows[0].stateFips,'09');
 assert.equal(stats.rows[0].suppressionApplied,true);
 assert.deepEqual(packet.selectedStates,['09']);
 for(const changed of [
  opts({codes:[]}),opts({codes:['336412','336412']}),
  opts({codes:['3364*2']}),opts({codes:['336412'],states:['00']}),
  opts({codes:['336412'],states:['09','09']}),
  opts({asOf:'2026-02-30T00:00:00Z'}),
  opts({asOf:'2026-10-14T00:00:00+00:00'}),
 ])await assert.rejects(()=>projectCbp23Zip(zip(),changed),TypeError);
 await assert.rejects(()=>projectCbp23Zip(zip(),opts({codes:['999999']})),TypeError);
});


test('actual Census-style 113/// aggregate at state 01 is valid but never selected',async()=>{
 const source=csv({rows:[
  row({state:'01',naics:'113///',lfo:'-'}),
  row({state:'01',naics:'1133//',lfo:'-'}),
  row({state:'01',naics:'11////',lfo:'-'}),
  row({state:'01',naics:'31-33',lfo:'-'}),
  row({state:'39',naics:'336412'}),
  row({state:'09',naics:'336412',emp:'0',empFlag:'N',
   q1:'0',qFlag:'N',ap:'0',apFlag:'N',est:'10'}),
  row({state:'39',naics:'333242',emp:'18000',est:'84',ap:'400000'}),
 ]});
 const {packet,stats}=await normalize(zip(source),opts({states:['09','39']}));
 assert.equal(packet.csvDataRowsInspected,7);
 assert.equal(packet.matchingAllLfoRows,3);
 assert.equal(stats.matchedRecordCount,3);
 assert.ok(stats.rows.every(x=>/^\d{6}$/.test(x.naics)));
 assert.ok(stats.rows.every(x=>x.stateFips==='09'||x.stateFips==='39'));
 assert.equal(stats.rows.find(x=>x.stateFips==='09').employment,null);
 assert.equal(stats.rows.find(x=>x.naics==='336412'&&x.stateFips==='39')
  .annualPayrollThousandUsd,'350000');
 assert.equal(packet.collectionEnabled,false);
 assert.equal(packet.networkRequests,0);
});

test('aggregate slash coding is restricted to properly padded digit prefixes',async()=>{
 const bad=['113//A','113/3/','/113//','1/////','//////',
  '113////','11/4//','113/--','113//.', '113///x'];
 for(const naics of bad){
  const source=csv({rows:[row({state:'01',naics}),row()]});
  await assert.rejects(
   ()=>projectCbp23Zip(zip(source),opts()),
   /CBP ZIP rejected: invalid state, NAICS or legal form in source/,
   naics
  );
 }
 await assert.rejects(
  ()=>projectCbp23Zip(zip(),opts({codes:['113///']})),
  /six-digit NAICS filters required/
 );
});

test('untrusted ZIP paths, multiple entries, encryption, symlinks and ZIP64 fail closed',()=>{
 const good=zip();
 const mutators=[
  zip(csv(),{member:'../cbp23st.txt'}),
  zip(csv(),{member:'folder/cbp23st.txt'}),
  zip(csv(),{member:'cbp23ct.txt'}),
  zip(csv(),{unixMode:0xa1ff}), // POSIX symlink
  zip(csv(),{extra:Buffer.from([1,0,0,0])}),
  zip(csv(),{centralExtra:Buffer.from([1,0,0,0])}),
  (()=>{const z=Buffer.from(good);z.writeUInt16LE(2,z.length-12);return z;})(),
  (()=>{const z=Buffer.from(good);z.writeUInt16LE(1,6);return z;})(),
  (()=>{const z=Buffer.from(good);z.writeUInt16LE(1,z.readUInt32LE(z.length-6)+8);return z;})(),
  (()=>{const z=Buffer.from(good);z.writeUInt32LE(5,z.length-6);return z;})(),
  Buffer.concat([good,Buffer.from('garbage')]),
  Buffer.alloc(CBP23_ZIP_MAX_BYTES+1),
 ];
 for(const candidate of mutators)assert.throws(()=>inspectCbp23Zip(candidate),TypeError);
});

test('integrity detects altered ZIP CRC, sizes, corrupt streams and wrong header',async()=>{
 const original=zip();
 const dir=original.readUInt32LE(original.length-6);
 const corruptCrc=Buffer.from(original);
 corruptCrc.writeUInt32LE(0,dir+16);
 await assert.rejects(()=>projectCbp23Zip(corruptCrc,opts()),TypeError);
 const wrongExpanded=Buffer.from(original);
 wrongExpanded.writeUInt32LE(CBP23_CSV_MAX_BYTES+1,dir+24);
 assert.throws(()=>inspectCbp23Zip(wrongExpanded),TypeError);
 const corrupted=Buffer.from(zip(csv(),{method:0}));
 corrupted[corrupted.indexOf(Buffer.from('336412'))]^=1;
 await assert.rejects(()=>projectCbp23Zip(corrupted,opts()),TypeError);
 const swapped=[...FIELDS];[swapped[2],swapped[3]]=[swapped[3],swapped[2]];
 await assert.rejects(()=>projectCbp23Zip(zip(csv({header:swapped})),opts()),TypeError);
 await assert.rejects(()=>projectCbp23Zip(zip(csv({header:FIELDS.slice(0,-1)})),opts()),TypeError);
 const badRows=csv({rows:[row()+',extra',row()]});
 await assert.rejects(()=>projectCbp23Zip(zip(badRows),opts()),TypeError);
});

test('source line limits, malformed fields and duplicate totals never produce an export',async()=>{
 const examples=[
  csv({rows:[row({state:'XX'})]}),
  csv({rows:[row({lfo:'?'}),row()]}),
  csv({rows:[row(),row()]}), // duplicate detected by 10H normalized parser
  csv({rows:[row({emp:'-23'})]}),
  csv({rows:[row().replace('5600','"unclosed')]}),
  csv({rows:[row().replace('5600','"5"oops')]}),
  csv({rows:[row().replace('5600','A'.repeat(9000))]}),
 ];
 for(const bad of examples){
  const z=zip(bad);
  await assert.rejects(async()=>normalize(z),TypeError);
 }
});

test('operator CLI only reads a bounded local ZIP; saves explicit no-clobber CSV',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-cbp23-'));
 try{
  writeFileSync(join(dir,'cbp23st.zip'),zip());
  const args=['--zip-file','cbp23st.zip','--codes','336412,333242',
   '--states','09,39','--as-of',AS_OF];
  const preview=spawnSync(process.execPath,[CLI,...args],{
   cwd:dir,encoding:'utf8'});
  assert.equal(preview.status,0,preview.stderr);
  assert.match(preview.stdout,/Source rows inspected:\*\* 5/);
  assert.match(preview.stdout,/Six-digit all-LFO totals selected:\*\* 3/);
  assert.match(preview.stdout,/CSV CRC32 matched archive:\*\* YES/);
  assert.match(preview.stdout,/thousands of USD/);
  assert.match(preview.stdout,/Source and release authenticated:\*\* NO/);
  assert.equal(existsSync(join(dir,'demo.cbp-state.csv')),false);
  const args2=[...args,'--output','demo.cbp-state.csv'];
  const exported=spawnSync(process.execPath,[CLI,...args2],{
   cwd:dir,encoding:'utf8'});
  assert.equal(exported.status,0,exported.stderr);
  const out=readFileSync(join(dir,'demo.cbp-state.csv'),'utf8');
  assert.equal(out.trim().split('\n').length,4);
  assert.ok(out.includes('fipstate,naics,lfo'));
  const replay=spawnSync(process.execPath,[CLI,...args2],{
   cwd:dir,encoding:'utf8'});
  assert.notEqual(replay.status,0,'must not overwrite a previously generated local CSV');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI refuses path traversal, symlinks, arbitrary URLs and live mode',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-cbp23-negative-'));
 try{
  writeFileSync(join(dir,'cbp23st.zip'),zip());
  const standard=['--zip-file','cbp23st.zip','--codes','336412'];
  for(const bad of [
   [...standard,'--live','yes'],
   ['--zip-file','../cbp23st.zip','--codes','336412'],
   ['--zip-file','https://www2.census.gov/cbp.zip','--codes','336412'],
   [...standard,'--output','../bad.cbp-state.csv'],
   [...standard,'--output','bad.csv'],
   [...standard,'--as-of','2026-02-30T00:00:00Z'],
   [...standard,'--codes','999999'],
  ]){
   const r=spawnSync(process.execPath,[CLI,...bad],{cwd:dir,encoding:'utf8'});
   assert.notEqual(r.status,0,JSON.stringify(bad));
  }
  try{symlinkSync(join(dir,'cbp23st.zip'),join(dir,'alias.zip'),'file');}
  catch(e){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.diagnostic('Windows symlink creation blocked; Linux CI tests symlink rejection');
    return;
   }
   throw e;
  }
  const link=spawnSync(process.execPath,[CLI,'--zip-file','alias.zip',
   '--codes','336412'],{cwd:dir,encoding:'utf8'});
  assert.notEqual(link.status,0,'ZIP symlinks must not be accepted');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('10I code uses no HTTP, shell unzip, Cloudflare, D1 or AI provider',()=>{
 for(const path of ['../shared/cbp23ZipOffline.js',
  '../scripts/project-cbp23-state-zip.mjs']){
  const src=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(src,/\bfetch\s*\(|https\.request\s*\(|execSync\s*\(|spawnSync\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
