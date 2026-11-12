// QBO intake identities. New submissions use A1, A2, A3... as the only
// user-facing ID. Historical CHQ-* rows remain fully readable and auditable.
// Not the same as the legacy Microsoft Forms/QFR numeric Response ID series.
export const isASeriesRid=value=>/^A[1-9][0-9]{0,14}$/.test(String(value||''));
export const isQboIntakeRid=value=>isASeriesRid(value)||
  /^CHQ-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value||''));
export const qboIdLabel=value=>isASeriesRid(value)?'Response ID':'CHUCK ID';

// D1 batch transactions serially update the counter and insert the QBO.
// The insert references the newly allocated counter within THE SAME D1 batch,
// so a failed insert or duplicate Slack submission rolls the counter back.
export const QBO_RID_COUNTER_SQL="UPDATE qbo_rid_sequence "+
  "SET next_number=next_number+1,updated_at=? "+
  "WHERE series='A' AND next_number<9007199254740990";
export const qboRidExpression=()=>
  "(SELECT 'A'||CAST(next_number-1 AS TEXT) FROM qbo_rid_sequence WHERE series='A')";
