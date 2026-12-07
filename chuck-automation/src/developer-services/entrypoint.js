import {WorkerEntrypoint} from 'cloudflare:workers';
import {handleDeveloperMessaging} from './router.js';

// Only this entrypoint is exposed to developer service bindings.
// The public/default CHUCK fetch, events, and scheduled handlers remain unchanged.
export class DeveloperServices extends WorkerEntrypoint {
  async fetch(request) {
    return handleDeveloperMessaging(request,this.env);
  }
}
