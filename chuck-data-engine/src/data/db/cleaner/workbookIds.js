// Keep the existing review nonce/historical import key for queue idempotency.
// A numeric business ID is a permanent reservation, independent of retries.
const formatter=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"2-digit",month:"2-digit",day:"2-digit"});
const MAX_ID=Number.MAX_SAFE_INTEGER;
export function workbookIdsEnabled(env={}) {
 return String(env.CHUCK_CANONICAL_WORKBOOK_IDS_ENABLED||"").toLowerCase()==="true";
}
export function workbookIdBase(clientId,when=new Date()) {
 if(!Number.isSafeInteger(clientId)||clientId<=0)throw Error("Verified positive integer client ID required.");
 const date=new Date(when);
 if(!Number.isFinite(date.getTime())||date.getUTCFullYear()<2000||date.getUTCFullYear()>2099)throw Error("Invalid workbook business date.");
 const p=Object.fromEntries(formatter.formatToParts(date).map(x=>[x.type,x.value]));
 const base=clientId*1e9+Number(p.year+p.month+p.day)*1000;
 if(!Number.isSafeInteger(base)||base+999>MAX_ID)throw Error("Workbook ID exceeds safe integer range.");
 return base;
}
export async function fingerprintWorkbook(headers,rows) {
 if(!rows?.length)return null;
 const bytes=new TextEncoder().encode(JSON.stringify([headers,rows]));
 const digest=await crypto.subtle.digest("SHA-256",bytes);
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
}
// The stable write view decouples in-flight jobs from physical key migrations.
// The opaque workbook_id is the existing import idempotency key, not the business ID.
export async function createWorkbookImport(db,{workbookId,workbookName,workbookOwner,totalRows}) {
 await db.prepare(`
  INSERT INTO v_coe_workbook_id_write (workbook_id,workbook_name,workbook_owner,total_rows)
  VALUES (?,?,?,?)
 `).bind(workbookId,workbookName,workbookOwner,totalRows).run();
}
export async function reserveCanonicalWorkbookId(db,{workbookId,clientId,when=new Date(),fingerprint=null}) {
 const base=workbookIdBase(clientId,when);
 if(fingerprint!==null&&!/^[0-9a-f]{64}$/.test(fingerprint))throw Error("Invalid workbook content fingerprint.");
 // A single serialized SQLite write selects MAX and reserves the next ID.
 // Existing IDs remain unchanged, even if the same queue message retries on another day.
 await db.prepare(`
  UPDATE v_coe_workbook_id_write
  SET canonical_workbook_id=COALESCE(canonical_workbook_id,
    (SELECT CASE WHEN COALESCE(MAX(canonical_workbook_id),?1)<?2
      THEN COALESCE(MAX(canonical_workbook_id),?1)+1 ELSE NULL END
      FROM coe_workbooks WHERE canonical_workbook_id BETWEEN ?1+1 AND ?2)),
    content_fingerprint=COALESCE(content_fingerprint,?3)
  WHERE workbook_id=?4 AND (?3 IS NULL OR content_fingerprint IS NULL OR content_fingerprint=?3)
    AND EXISTS(SELECT 1 FROM coe_workbook_identity_links l
      WHERE l.workbook_id=v_coe_workbook_id_write.workbook_id AND l.client_id=?5 AND l.client_resolution='MATCHED_ACCOUNT_KEY')
 `).bind(base,base+999,fingerprint,workbookId,clientId).run();
 const saved=await db.prepare(`
   SELECT w.canonical_workbook_id,w.content_fingerprint,l.client_id
   FROM coe_workbooks w JOIN coe_workbook_identity_links l USING(workbook_id)
   WHERE w.workbook_id=?
 `).bind(workbookId).first();
 const id=saved?.canonical_workbook_id;
 if(!Number.isSafeInteger(id)||Math.floor(id/1e9)!==clientId||Number(saved.client_id)!==clientId)
  throw Error("Workbook ID allocation failed: invalid identity or all 999 daily IDs are reserved.");
 if(fingerprint!==null&&saved.content_fingerprint!==fingerprint)
  throw Error("Workbook content changed during a retry. Start a new Cleaner session.");
 return id;
}
export async function findPossibleDuplicateWorkbook(db,job) {
 if(!job?.content_fingerprint||!Number.isSafeInteger(job.canonical_workbook_id))return null;
 const clientId=Math.floor(job.canonical_workbook_id/1e9),lo=clientId*1e9,hi=lo+999999999;
 const found=await db.prepare(`
  SELECT canonical_workbook_id FROM coe_workbooks
   WHERE content_fingerprint=? AND workbook_id<>? AND canonical_workbook_id BETWEEN ? AND ?
     AND status='COMPLETED' ORDER BY canonical_workbook_id LIMIT 1
 `).bind(job.content_fingerprint,job.workbook_id,lo,hi).first();
 return found?.canonical_workbook_id??null;
}
