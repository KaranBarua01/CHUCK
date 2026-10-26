/** Trusted-server actor capabilities. No scope or permission implies another. */
const permissions=new Set(['read','case.write','case.review','source.submit','source.review','source.revoke']);
export function scopeKey(scope){
 if(!scope||typeof scope!=='object'||Array.isArray(scope))throw Error('INVALID_SCOPE');
 const keys=Object.keys(scope).sort().join(',');
 if(keys==='visibility'&&scope.visibility==='company_internal')return 'company_internal';
 if(keys==='clientId,visibility'&&scope.visibility==='client_private'&&scope.clientId==='bremer')return 'client_private:bremer';
 throw Error('INVALID_SCOPE');
}
export function requireGrant(actor,scope,permission){
 const scopeId=scopeKey(scope);
 if(!actor||!/^U_[a-f0-9]{32}$/.test(actor.userId)||!Array.isArray(actor.grants)||actor.grants.length>2||!permissions.has(permission)||
  actor.grants.some(g=>!g||Object.keys(g).some(k=>!['scopeKey','permissions'].includes(k))||!['company_internal','client_private:bremer'].includes(g.scopeKey)||!Array.isArray(g.permissions)||g.permissions.some(p=>!permissions.has(p))))throw Error('INVALID_ACTOR');
 if(!actor.grants.some(g=>g.scopeKey===scopeId&&g.permissions.includes(permission)))throw Error('SCOPE_PERMISSION_DENIED');
 return actor.userId;
}
