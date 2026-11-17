/** Private, aggregate-only Championship season/race health.
 * No named employee, member-ID, source response ID, client or QBO details.
 * Separate feature flag and private service token; never accepts role input.
 */
import {readChampionshipSeasonBoard} from './raceBoard.js';
import {championshipSeasonSourceCoverage} from './seasonLifecycle.js';

const json=(value,status=200)=>Response.json(value,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer'
}});
function same(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
export async function serveChampionshipSeasonHealth(request,env){
 if(env?.CHUCK_CHAMPIONSHIP_SEASON_HEALTH_ENABLED!=='true'||
    !same(request.headers.get('x-chuck-insights-token'),env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return json({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
 let body;
 try{
  const raw=await request.text();
  if(raw.length>160)throw Error('Oversized body');
  body=JSON.parse(raw);
  if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).length!==1||typeof body.seasonMonth!=='string'||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.seasonMonth))
   throw Error('Invalid request');
 }catch{return json({ok:false,error:'Invalid request'},400)}
 const [board,coverage]=await Promise.all([
  readChampionshipSeasonBoard(env,{seasonMonth:body.seasonMonth}),
  championshipSeasonSourceCoverage(env,{seasonMonth:body.seasonMonth})
 ]);
 if(!board.ok||!coverage.ok)return json({ok:false,error:'Season unavailable'},503);
 return json({ok:true,readOnly:true,seasonMonth:board.seasonMonth,
  seasonState:board.state,provisional:board.provisional,
  ledgerConsistent:board.ledger.consistent,
  verifiedActiveAwards:board.ledger.activeAwards,
  driverProductionPoints:board.ledger.driver.points,
  constructorProductionPoints:board.ledger.constructor.points,
  driverParticipants:board.drivers.length,
  constructorParticipants:board.constructors.length,
  jointFirstDrivers:board.driverWinners,
  jointFirstConstructors:board.constructorWinners,
  raceCount:board.races.length,
  candidateSources:coverage.total,
  unaccountedSources:coverage.pending,
  reviewedExclusions:coverage.reviewedExclusions,
  unprojectedApprovedProductionSubmissions:coverage.approvedStageOnly,
  sourceAsOfUtc:board.generatedAtUtc});
}
