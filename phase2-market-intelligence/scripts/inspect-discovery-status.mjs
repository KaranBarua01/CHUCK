#!/usr/bin/env node
// READ ONLY: inspect local GDELT allowance. No fetch, reservations or writes.
import {inspectLocalPublicSearchBudget}
 from './local-gdelt-budget.mjs';

try{
 if(process.argv.length!==2)
  throw new TypeError('This read-only command requires no arguments');
 const now=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
 const status=inspectLocalPublicSearchBudget(undefined,{nowUtc:now});
 process.stdout.write('# Chuck local GDELT discovery status — READ ONLY\n\n'+
  'UTC day: '+status.dayUtc+'\n'+
  'Budget file exists: '+(status.ledgerPresent?'yes':'no')+'\n'+
  'Last recorded day: '+(status.lastLedgerDay??'not recorded')+'\n'+
  'Last recorded requests: '+(status.lastLedgerUsed??'not recorded')+'\n'+
  'Today allowance reserved: '+status.usedToday+'/'+status.dailyLimit+'\n'+
  'Today allowance remaining: '+status.remainingToday+'\n'+
  'This inspection sent 0 network requests and changed 0 files.\n'+
  'The ledger does not prove whether GDELT received a request; it only records local reservations.\n');
}catch(error){
 console.error('Local discovery status unavailable: '+
  (error instanceof TypeError?'Invalid or unreadable local budget ledger.':
    'Local file access failed.'));
 process.exitCode=1;
}
