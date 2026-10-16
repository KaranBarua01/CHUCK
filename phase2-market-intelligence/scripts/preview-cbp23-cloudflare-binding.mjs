#!/usr/bin/env node
// BUILD_12A: print a nonexecuting Cloudflare Secrets Store binding preview.
import {renderCbp23SecretBindingInstructions}
 from '../shared/cbp23CloudflareSecretBinding.js';

if(process.argv.length!==2){
 console.error('This preview accepts no flags, keys, store identifiers, or deployment options.');
 process.exitCode=1;
}else{
 process.stdout.write(renderCbp23SecretBindingInstructions()+'\n');
}
