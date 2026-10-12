// Actual Build 08A -> Build 08B compatibility proof, entirely offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOfflineSourceReview} from '../shared/offlineSourceReview.js';
import {prepareManualEvidenceTemplate,assessManualEvidenceDossier}
 from '../shared/manualEvidenceDossier.js';

const asOf='2026-10-12T20:25:59Z';
const research={
 market:'Automotive',region:'USA',
 question:'Where are emerging automotive growth opportunities?',
 lookbackDays:30,maxSources:5,signalTypes:['demand','technology','risk'],
};
test('real 08A empty Bing review queue interoperates with 08B dossier, stays blocked',()=>{
 const queue=buildOfflineSourceReview({research,asOf,cards:[],provider:'bing'});
 const template=prepareManualEvidenceTemplate(queue);
 const assessed=assessManualEvidenceDossier(queue,template);
 assert.deepEqual(template.observations,[]);
 assert.equal(assessed.summary.totalQueuedSources,0);
 assert.equal(assessed.analystAutoRunAllowed,false);
 assert.equal(assessed.marketDirectionEstablished,false);
 assert.ok(assessed.blockers.includes('no_discovered_links'));
});
test('real 08A nonempty index source yields only pending 08B observations',()=>{
 const queue=buildOfflineSourceReview({
  research,asOf,provider:'bing',
  cards:[{
   sourceId:'source_discovery_abc987654321',
   publisher:'News Research Publisher',
   url:'https://publisher.example.net/auto/story',
   title:'An unverified original index headline',
   publishedAt:null,capturedAt:asOf,
   signalType:'technology',polarity:'context_only',note:null,
  }],
 });
 const template=prepareManualEvidenceTemplate(queue);
 const assessed=assessManualEvidenceDossier(queue,template);
 assert.equal(template.observations.length,1);
 assert.equal(template.observations[0].claimSummary,null);
 assert.equal(template.observations[0].originalArticleInspected,false);
 assert.equal(assessed.summary.totalQueuedSources,1);
 assert.equal(assessed.summary.completeHumanAttestations,0);
 assert.equal(assessed.status,'NOT_READY_FOR_AUTOMATED_ANALYSIS');
 assert.equal(assessed.publicationEligible,false);
});
