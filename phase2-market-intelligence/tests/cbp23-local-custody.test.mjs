import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
 mkdtempSync,writeFileSync,readFileSync,rmSync,symlinkSync,unlinkSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 crc32,CBP23_FULL_STATE_FIELDS,CBP23_ZIP_MAX_BYTES,CBP23_CANONICAL_URL,
} from '../shared/cbp23ZipOffline.js';
import {LOCAL_SHA256} from '../shared/cbp23SourceProvenance.js';
import {createCbp23ReleaseReceiptDraft} from '../shared/cbp23ReleaseVerification.js';
import {
 CBP23_CUSTODY_MODE,CBP23_CUSTODY_STATUS,
 inspectOfflineCbp23Custody,renderOfflineCbp23Custody,
} from '../shared/cbp23LocalCustody.js';

const ASOF='2026-10-15T13:00:00Z';
const CLI=fileURLToPath(new URL('../scripts/check-cbp23-local-custody.mjs',import.meta.url));
const COLUMNS=CBP23_FULL_STATE_FIELDS;
function row({state='39',naics='336412',lfo='-',employment='5600',
 noise='G',est='45'}={}){
 const v=Array(COLUMNS.length).fill('0');
 for(const [field,entry] of Object.entries({
  FIPSTATE:state,NAICS:naics,LFO:lfo,EMP_NF:noise,
  EMP:employment,QP1_NF:noise,QP1:'80000',
  AP_NF:noise,AP:'350000',EST:est,
 }))v[COLUMNS.indexOf(field)]=entry;
 return v.join(',');
}
function csv({employment='5600',extra=[]}={}){
 const records=[
  row({employment}),
  row({state:'09',employment:'0',noise:'N',est:'10'}),
  row({naics:'333242',employment:'18000',est:'84'}),
  ...Array.from({length:12},(_,i)=>row({
   state:String(10+i).padStart(2,'0'),naics:'336413',
  })),
  ...extra,
 ];
 return COLUMNS.map(x=>x.toLowerCase()).join(',')+'\r\n'+records.join('\r\n')+'\r\n';
}
function archive(source=csv(),name='cbp23st.txt'){
 const data=Buffer.from(source,'utf8'),n=Buffer.from(name,'utf8');
 const checksum=(crc32(data)^0xffffffff)>>>0;
 const local=Buffer.alloc(30+n.length);
 local.writeUInt32LE(0x04034b50,0);
 local.writeUInt16LE(20,4);
 local.writeUInt16LE(0,6);local.writeUInt16LE(0,8);
 local.writeUInt32LE(checksum,14);
 local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);
 local.writeUInt16LE(n.length,26);n.copy(local,30);
 const central=Buffer.alloc(46+n.length);
 central.writeUInt32LE(0x02014b50,0);
 central.writeUInt16LE((3<<8)|20,4);
 central.writeUInt16LE(20,6);
 central.writeUInt16LE(0,8);central.writeUInt16LE(0,10);
 central.writeUInt32LE(checksum,16);
 central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);
 central.writeUInt16LE(n.length,28);
 central.writeUInt32LE((0x81a4<<16)>>>0,38);
 central.writeUInt32LE(0,42);
 n.copy(central,46);
 const end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);
 end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
 end.writeUInt32LE(central.length,12);
 end.writeUInt32LE(local.length+data.length,16);
 return Buffer.concat([local,data,central,end]);
}
const opts=(buf=archive(),receipt=null)=>({
 archiveBytes:buf,codes:['336412','333242'],states:[],
 asOf:ASOF,receipt,
});
const digest=b=>createHash('sha256').update(b).digest('hex');
function claimedReceipt(bytes){
 return {...createCbp23ReleaseReceiptDraft(),
  observationState:'operator_reported',observedFinalUrl:CBP23_CANONICAL_URL,
  observedAt:'2026-10-15T12:00:00Z',httpStatus:200,
  archiveByteCount:bytes.length,archiveSha256:digest(bytes),
  httpEtag:'"fictional-untrusted-etag"',httpLastModified:null,
  supportingReferenceUrl:'https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html',
  notes:'Fictional operator-supplied transport observations are never trusted as publisher evidence.',
 };
}
test('10Z computes actual local ZIP, full CSV, projection digests and CRC while denying publisher trust',async()=>{
 const bytes=archive(),p=await inspectOfflineCbp23Custody(opts(bytes));
 assert.equal(p.mode,CBP23_CUSTODY_MODE);
 assert.equal(p.status,CBP23_CUSTODY_STATUS);
 assert.equal(p.archive.locallyComputedZipSha256,digest(bytes));
 assert.equal(p.archive.exactCandidateUrl,CBP23_CANONICAL_URL);
 assert.equal(p.archive.accepted10ILocalSha256,LOCAL_SHA256);
 assert.equal(p.archive.matches10ILocalCopy,false);
 assert.equal(p.archive.localArchiveBytes,bytes.length);
 assert.equal(p.archive.archiveMemberCrcVerified,true);
 assert.equal(p.archive.strictOriginalCsvLayoutVerified,true);
 assert.equal(p.archive.scannedCsvRows,15);
 assert.equal(p.archive.matchedTotalsRows,3);
 assert.equal(p.dataInterpretation.suppressedSelectedRows,1);
 assert.equal(p.claimedReceipt.status,'NOT_COLLECTED');
 assert.equal(p.claimedReceipt.hashEqualsActualLocalBytes,null);
 assert.equal(p.blockers.includes('no_operator_reported_http_receipt'),true);
 for(const field of [
  'publisherBytesAuthenticated','releaseVersionAuthenticated',
  'sourceRightsApproved','sourceCollectionEnabled','publicationEligible',
  'currentMarketGrowthEstablished','analystAutoRunAllowed',
  'trustedSourceApproval','productionReady',
 ])assert.equal(p[field],false,field);
 for(const field of ['networkRequests','automatedPublisherRequests',
  'd1Writes','cloudflareWrites','modelCalls'])assert.equal(p[field],0,field);
 assert.match(renderOfflineCbp23Custody(p),/NOT PUBLISHER AUTHENTICATED/);
 assert.match(renderOfflineCbp23Custody(p),/NO live Census download/);
});
test('matching operator-entered HTTP receipt agrees only with local bytes, never publisher authenticity',async()=>{
 const bytes=archive(),p=await inspectOfflineCbp23Custody(opts(bytes,claimedReceipt(bytes)));
 assert.equal(p.claimedReceipt.status,'OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED');
 assert.equal(p.claimedReceipt.hashEqualsActualLocalBytes,true);
 assert.equal(p.claimedReceipt.sizeEqualsActualLocalBytes,true);
 assert.equal(p.archive.matches10ILocalCopy,false);
 assert.ok(p.blockers.includes('operator_receipt_agreement_is_only_local_text_comparison'));
 assert.equal(p.publisherBytesAuthenticated,false);
 assert.equal(p.sourceRightsApproved,false);
 assert.equal(p.publicationEligible,false);
});
test('reported hash and size conflicts are independently visible and remain unverified',async()=>{
 const bytes=archive(),reported=claimedReceipt(bytes);
 reported.archiveSha256='0'.repeat(64);
 reported.archiveByteCount+=37;
 const p=await inspectOfflineCbp23Custody(opts(bytes,reported));
 assert.equal(p.claimedReceipt.hashEqualsActualLocalBytes,false);
 assert.equal(p.claimedReceipt.sizeEqualsActualLocalBytes,false);
 assert.ok(p.blockers.includes('operator_reported_digest_differs_from_actual_local_bytes'));
 assert.ok(p.blockers.includes('operator_reported_size_differs_from_actual_local_bytes'));
 assert.equal(p.networkRequests,0);
});
test('two distinct intact local archive copies have distinct computed hashes without asserting revisions',async()=>{
 const before=await inspectOfflineCbp23Custody(opts(archive(csv())));
 const after=await inspectOfflineCbp23Custody(opts(archive(csv({employment:'5700'}))));
 assert.notEqual(before.archive.locallyComputedZipSha256,
  after.archive.locallyComputedZipSha256);
 assert.notEqual(before.archive.locallyComputedFullCsvSha256,
  after.archive.locallyComputedFullCsvSha256);
 for(const packet of [before,after]){
  assert.equal(packet.archive.officialReleaseRevisionAuthenticated,false);
  assert.equal(packet.releaseVersionAuthenticated,false);
  assert.equal(packet.archive.matches10ILocalCopy,false);
  assert.equal(packet.publicationEligible,false);
 }
});
test('malformed ZIPs, oversized ZIPs, wrong member names and duplicate totals fail closed',async()=>{
 const bytes=archive();
 const badCrc=Buffer.from(bytes);
 badCrc.writeUInt32LE(0,badCrc.readUInt32LE(badCrc.length-6)+16);
 const broken=Buffer.from(bytes);broken[broken.indexOf('336412')+2]^=1;
 for(const bad of [
  badCrc,broken,Buffer.alloc(CBP23_ZIP_MAX_BYTES+1),
  archive(csv(),'../cbp23st.txt'),
  archive(csv({extra:[row()]})),
  archive('garbage'),
 ]){
  await assert.rejects(()=>inspectOfflineCbp23Custody(opts(bad)),TypeError);
 }
});
test('forged receipt fields, collection permissions and malformed NAICS filters are rejected',async()=>{
 const bytes=archive(),receipt=claimedReceipt(bytes);
 const cases=[
  {...opts(bytes),sourceAuthenticated:true},
  opts(bytes,{...receipt,sourceIdentityVerified:true}),
  opts(bytes,{...receipt,observationState:'publisher_verified'}),
  opts(bytes,{...receipt,requestUrl:'https://lookalike.example.org/file.zip'}),
  {...opts(bytes),codes:['336412','336412']},
  {...opts(bytes),codes:['336412','33****']},
  {...opts(bytes),states:['00']},
  {...opts(bytes),asOf:'2026-02-30T00:00:00Z'},
 ];
 for(const item of cases)
  await assert.rejects(()=>inspectOfflineCbp23Custody(item),TypeError);
 const good=await inspectOfflineCbp23Custody(opts(bytes));
 for(const fake of [
  {...good,publicationEligible:true},
  {...good,sourceCollectionEnabled:true},
  {...good,cloudflareWrites:1},
  {...good,archive:{...good.archive,publisherOriginIndependentlyAttested:true}},
  {...good,claimedReceipt:{...good.claimedReceipt,
   independentTransportAuthentication:true}},
 ]){
  assert.throws(()=>renderOfflineCbp23Custody(fake),TypeError);
 }
});
test('local CLI verifies fictional ZIP and operator receipt without output files or network flags',t=>{
 const folder=mkdtempSync(join(tmpdir(),'chmi-cbp-custody-'));
 try{
  const bytes=archive();
  writeFileSync(join(folder,'cbp23st.zip'),bytes);
  writeFileSync(join(folder,'fictional.cbp-release-receipt.json'),
   JSON.stringify(claimedReceipt(bytes)));
  const base=['--zip-file','cbp23st.zip','--codes','336412,333242',
   '--states','09,39','--as-of',ASOF,
   '--receipt-file','fictional.cbp-release-receipt.json'];
  const good=spawnSync(process.execPath,[CLI,...base],{cwd:folder,encoding:'utf8'});
  assert.equal(good.status,0,good.stderr);
  assert.match(good.stdout,/local ZIP custody/);
  assert.match(good.stdout,/Source identity\/rights\/release authenticated:\*\* NO/);
  assert.match(good.stdout,/Reported hash matches actual local bytes:\*\* YES/);
  for(const args of [
   [...base,'--live','yes'],[...base,'--output','report.txt'],
   [...base,'--zip-file','../cbp23st.zip'],
   [...base,'--receipt-file','https://example.org/fake.cbp-release-receipt.json'],
   [...base,'--codes','*'],
   [...base,'--states','00'],
   [...base,'--as-of','2026-13-15T13:00:00Z'],
  ]){
   const result=spawnSync(process.execPath,[CLI,...args],{cwd:folder,encoding:'utf8'});
   assert.notEqual(result.status,0,args.join(' '));
  }
  const fake=claimedReceipt(bytes);fake.archiveSha256='f'.repeat(64);
  writeFileSync(join(folder,'mismatch.cbp-release-receipt.json'),JSON.stringify(fake));
  const mismatch=spawnSync(process.execPath,
   [CLI,...base.slice(0,-1),'mismatch.cbp-release-receipt.json'],
   {cwd:folder,encoding:'utf8'});
  assert.equal(mismatch.status,0,mismatch.stderr);
  assert.match(mismatch.stdout,/Reported hash matches actual local bytes:\*\* NO/);
  // Converting the only supported basename into a symlink must fail.
  writeFileSync(join(folder,'other.zip'),bytes);
  unlinkSync(join(folder,'cbp23st.zip'));
  try{symlinkSync('other.zip',join(folder,'cbp23st.zip'));}
  catch(e){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.diagnostic('Platform blocks symlink creation; Linux CI covers it');return;
   }throw e;
  }
  const linked=spawnSync(process.execPath,[CLI,...base],{cwd:folder,encoding:'utf8'});
  assert.notEqual(linked.status,0);
 }finally{rmSync(folder,{force:true,recursive:true});}
});
test('new custody implementation contains no transport/Cloudflare/API/AI path',()=>{
 for(const file of [
  '../shared/cbp23LocalCustody.js',
  '../scripts/check-cbp23-local-custody.mjs',
 ]){
  const code=readFileSync(new URL(file,import.meta.url),'utf8');
  assert.doesNotMatch(code,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
  assert.doesNotMatch(code,/\blocalStorage\b|\bsessionStorage\b/);
 }
});
