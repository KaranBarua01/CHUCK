import {R2Mock} from './workspace-r2.mjs';
export const company={visibility:'company_internal'};
export const privateScope={visibility:'client_private',clientId:'bremer'};
export function actor(letter='a',permissions=['read','source.submit','source.review','source.revoke'],scopeKey='company_internal'){
 return {userId:'U_'+letter.repeat(32),grants:[{scopeKey,permissions}]};
}
export function setup(){return {CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-test-signing-key-'.repeat(3),MI_EXTERNAL_PUBLISHERS_JSON:JSON.stringify(['news.example','wire.example'])};}
export function submission(key='source-first'){
 return {scope:company,idempotencyKey:key,expectedRevision:0,consent:true,draft:{url:'https://news.example/story',publisher:'Fictional News',publishedAt:'2020-01-01T00:00:00Z',collectedAt:'2020-01-02T00:00:00Z',eventAt:null,originUrl:'https://news.example/original',syndicatedFrom:null,reuseStatus:'permitted',rightsNote:'Fictional excerpt permission',retention:'excerpt',excerpt:'Fictional Company proposes a new factory.',observations:[{observationId:'observation_1',claim:'A factory is proposed',assertionKind:'reported',modality:'proposed',polarity:'positive',startOffset:0,endOffset:39}]}};
}
export const review=(receipt,decision='approved',key='review-first')=>({scope:company,sourceId:receipt.sourceId,expectedRevision:receipt.revision,idempotencyKey:key,decision,reason:'Fictional human review'});
