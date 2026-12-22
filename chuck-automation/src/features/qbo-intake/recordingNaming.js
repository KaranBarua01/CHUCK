// A stable, searchable filename for Slack copies of CHUCK meeting recordings.
// The SDR's original Slack upload cannot be renamed in-place by the bot.
// Supplementary recordings sent after "Decision Pending" are numbered
// QBO_<ResponseID>_1, _2, ... so the original QBO_<ResponseID> is never reused.
const allowedExtensions=new Set(['mp3','wav','m4a','mp4','ogg']);
export function qboRecordingFilename(responseId,originalName='',sequence=0){
  const safeId=String(responseId||'').trim().replace(/[^A-Za-z0-9_-]/g,'_').slice(0,100);
  if(!safeId)throw new Error('Cannot name a QBO recording without a response ID');
  const n=Number(sequence||0);
  if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid QBO recording sequence');
  const name=String(originalName||'').split('/').pop().split('\\').pop();
  const extension=(name.match(/\.([a-z0-9]{2,5})$/i)||[])[1]?.toLowerCase();
  return 'QBO_'+safeId+(n?'_'+n:'')+(allowedExtensions.has(extension)?'.'+extension:'');
}
