import {allowedKeys,escapeSlack,failure,prefix} from '../http.js';
const invalid=()=>{throw failure(400,'invalid_blocks');};
function textObject(value,limit=3000,plainOnly=false){
  if(!allowedKeys(value,['type','text'])||!['plain_text','mrkdwn'].includes(value.type)||
    (plainOnly&&value.type!=='plain_text')||typeof value.text!=='string'||!value.text.trim()||value.text.length>limit)invalid();
  const text=value.type==='mrkdwn'?escapeSlack(value.text):value.text;
  if(text.length>limit)invalid();
  return {type:value.type,text,...(value.type==='mrkdwn'?{verbatim:true}:{})};
}
// V1 deliberately accepts display-only Block Kit elements. Interactive actions
// require a separately authenticated callback router, not arbitrary forwarding.
export function normalizeBlocks(input,project){
  if(!Array.isArray(input)||!input.length||input.length>19)invalid();
  const result=input.map(block=>{
    if(!block||typeof block!=='object'||Array.isArray(block))invalid();
    if(block.type==='header'&&allowedKeys(block,['type','text']))
      return {type:'header',text:textObject(block.text,150,true)};
    if(block.type==='divider'&&allowedKeys(block,['type']))return {type:'divider'};
    if(block.type==='section'&&allowedKeys(block,['type','text','fields'])){
      if(!block.text&&!block.fields)invalid();
      const item={type:'section'};
      if(block.text)item.text=textObject(block.text);
      if(block.fields){
        if(!Array.isArray(block.fields)||!block.fields.length||block.fields.length>10)invalid();
        item.fields=block.fields.map(f=>textObject(f,2000));
      }
      return item;
    }
    if(block.type==='context'&&allowedKeys(block,['type','elements'])){
      if(!Array.isArray(block.elements)||!block.elements.length||block.elements.length>10)invalid();
      return {type:'context',elements:block.elements.map(f=>textObject(f,2000))};
    }
    invalid();
  });
  return [{type:'context',elements:[{type:'plain_text',text:prefix(project).trim()}]},...result];
}
