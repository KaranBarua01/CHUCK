// A trusted signed Slack modal may supply BOTH an external link and an
// uploaded file. Never treat an arbitrary external URL as downloadable audio.
const clean=v=>String(v??'').trim();
export const isSlackRecordingFileId=v=>/^F[A-Z0-9]{6,127}$/.test(clean(v));
export function recordingLink(v){
 const raw=clean(v);
 try{
  const u=new URL(raw);
  return ['http:','https:'].includes(u.protocol)&&!/[<>|]/.test(raw)?raw:null;
 }catch{return null}
}
export function intakeRecordingReferences(values){
 const fileId=clean(values?.call_recording_file_id),url=clean(values?.call_recording_url);
 if(fileId&&!isSlackRecordingFileId(fileId))throw Error('Invalid Slack recording file reference');
 if(url&&!recordingLink(url))throw Error('Invalid recording URL');
 return {
  // Preserve old QFR/LYNX callers which expect the original column.
  // Crucially, the uploaded file reference now has independent storage.
  call_recording:url||fileId||null,
  call_recording_file_id:fileId||null
 };
}
export function readRecordingReferences(row){
 const original=clean(row.call_recording_url);
 const explicit=clean(row.call_recording_file_id);
 return {...row,
  call_recording_url:recordingLink(original),
  // A legacy direct-intake record may contain only a Slack ID in the
  // original column. Recover that exact reference, never infer an ID from
  // a URL, and never replace a supplied explicit source reference.
  call_recording_file_id:isSlackRecordingFileId(explicit)?explicit:
   !explicit&&isSlackRecordingFileId(original)?original:null
 };
}
