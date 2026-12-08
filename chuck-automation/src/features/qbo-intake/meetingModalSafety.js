// Slack option labels (75) and values (150) have stricter limits than
// ordinary plain-text blocks. Preserve ID identity; never truncate the value.
export function slackOptionLabel(value){
 const s=String(value??'').trim()||'Not recorded';
 if(s.length<=75)return {type:'plain_text',text:s};
 let text='';
 for(const ch of s){if(text.length+ch.length>74)break;text+=ch;}
 return {type:'plain_text',text:text+'…'};
}
export function safeSlackOptions(options){
 const seen=new Set(),result=[];
 for(const o of options){
  const value=String(o?.value??'').trim();
  if(!value||value.length>150||seen.has(value))continue;
  seen.add(value);
  result.push({value,text:slackOptionLabel(o?.text?.text)});
  if(result.length===100)break;
 }
 return result;
}
export function modalFailureView(callback,token,title,message){
 return {type:'modal',callback_id:callback,private_metadata:token,title:{type:'plain_text',text:title.slice(0,24)},close:{type:'plain_text',text:'Close'},blocks:[{type:'section',text:{type:'plain_text',text:message.slice(0,1500)}}]};
}
export function modalTiming(workflow,stage,started){
 console.info(JSON.stringify({event:'meeting_modal_timing',workflow,stage,elapsed_ms:Math.max(0,Date.now()-started)}));
}
