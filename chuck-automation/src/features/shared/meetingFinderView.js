// Pure Slack Block Kit modal builder; no network, database, or AI.
const plain = text => ({type:'plain_text',text:String(text).slice(0,150)});
const option = (label,value) => ({text:plain(label),value:String(value).slice(0,150)});
const unique = values => [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b));
const MAX_OPTIONS = 100;
function meetingTimeLabel(row){const match=String(row.meeting_datetime_ct||'').match(/T(\d{2}):(\d{2})/);if(match){const h=Number(match[1]);return `${h%12||12}:${match[2]} ${h>=12?'PM':'AM'} CT`;}return String(row.meeting_time||'Time NA');}
export const FINDER_CLIENT='chuck_meeting_finder_client',FINDER_PROSPECT='chuck_meeting_finder_prospect',FINDER_RECORD='chuck_meeting_finder_record',FINDER_SUBMIT='chuck_meeting_finder_submit';
export function buildFinderView(rows, token, client = '', prospect = '', selectedId = '') {
  const clients = unique(rows.map(row=>String(row.account||'').trim())).slice(0,MAX_OPTIONS);
  const selectedClient = clients.includes(client) ? client : '';
  const companies = unique(rows.filter(row=>row.account===selectedClient).map(row=>String(row.company_name||'').trim())).slice(0,MAX_OPTIONS);
  const selectedProspect = companies.includes(prospect) ? prospect : '';
  const candidates = rows.filter(row=>row.account===selectedClient && row.company_name===selectedProspect).slice(0,MAX_OPTIONS);
  const select = (id,label,options,selected) => ({type:'input',block_id:id,optional:true,dispatch_action:true,label:plain(label),element:{type:'static_select',action_id:id,placeholder:plain('Choose '+label.toLowerCase()),options:options.map(x=>option(x,x)),...(selected?{initial_option:option(selected,selected)}:{})}});
  const blocks = clients.length ? [select(FINDER_CLIENT,'Client',clients,selectedClient)] : [];
  if (selectedClient && companies.length) blocks.push(select(FINDER_PROSPECT,'Prospect company',companies,selectedProspect));
  if (selectedProspect && candidates.length) blocks.push({type:'input',block_id:FINDER_RECORD,optional:true,label:plain('Meeting (time / contact / Response ID)'),element:{type:'static_select',action_id:FINDER_RECORD,placeholder:plain('Choose exact meeting'),options:candidates.map(row=>option(`${meetingTimeLabel(row)} · ${row.prospect_name||'Contact NA'} · ID ${row.id}`,row.id)),...(candidates.some(row=>String(row.id)===String(selectedId))?{initial_option:option(`${meetingTimeLabel(candidates.find(row=>String(row.id)===String(selectedId)))} · ${candidates.find(row=>String(row.id)===String(selectedId)).prospect_name||'Contact NA'} · ID ${selectedId}`,selectedId)}:{})}});
  if (!clients.length) blocks.push({type:'section',text:{type:'mrkdwn',text:'No meetings found on this date. Close and request another date.'}});
  return {type:'modal',callback_id:FINDER_SUBMIT,private_metadata:token,title:plain('Find meeting'),submit:plain('Open meeting'),close:plain('Cancel'),blocks};
}
