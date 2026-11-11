/** Local-only CHUCK audit preview entrypoint, never a production route. */
import {servePrivateQboAudit} from './features/management/qboAudit.js';

export default {
 async fetch(request,env){
  if(new URL(request.url).pathname!=='/qbo-audit')
    return Response.json({ok:false,error:'Not found'},{status:404,headers:{'Cache-Control':'no-store'}});
  return servePrivateQboAudit(request,env);
 }
};
