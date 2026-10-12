#!/usr/bin/env node
// Read only. No requests, local file writes or quota reservations.
import {inspectLocalBingNewsBudget} from './local-bing-news-budget.mjs';
try{
 if(process.argv.length!==2)throw new TypeError('No command arguments accepted');
 const now=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
 const b=inspectLocalBingNewsBudget(undefined,{nowUtc:now});
 process.stdout.write('# Chuck Bing News RSS request status — READ ONLY\n\n'+
  'UTC day: '+b.dayUtc+'\nLedger exists: '+(b.ledgerPresent?'yes':'no')+
  '\nToday reserved: '+b.usedToday+'/'+b.dailyLimit+
  '\nRemaining: '+b.remainingToday+
  '\nZero HTTP requests or file modifications.\n');
}catch{
 console.error('Unable to inspect local Bing News RSS request ledger.');
 process.exitCode=1;
}
