// Slack Block Kit only. Session rows have already been restricted to one CT date.
export const FINDER_CLIENT = 'chuck_meeting_finder_client';
export const FINDER_PROSPECT = 'chuck_meeting_finder_prospect';
export const FINDER_RECORD = 'chuck_meeting_finder_record';
export const FINDER_SUBMIT = 'chuck_meeting_finder_submit';
const OPTION_LIMIT = 100;

export function plain(text, limit = 150) {
  return { type: 'plain_text', text: Array.from(String(text || '')).slice(0, limit).join('') || 'NA' };
}

const option = (label, value) => ({ text: plain(label, 75), value: String(value).slice(0, 150) });
const unique = values => [...new Set(values.map(x => String(x || '').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));

function meetingTimeLabel(row) {
  const found = String(row.meeting_datetime_ct || '').match(/T(\d{2}):(\d{2})/);
  if (found) { const h=Number(found[1]); return `${h%12||12}:${found[2]} ${h>=12?'PM':'AM'} CT`; }
  return String(row.meeting_time || 'Time NA');
}

function input(id, label, values, selected = '') {
  if (!values.length || values.length > OPTION_LIMIT) return null;
  return {
    type: 'input', block_id: id, optional: false, dispatch_action: true,
    label: plain(label),
    element: {
      type: 'static_select', action_id: id,
      placeholder: plain('Choose ' + label.toLowerCase()),
      options: values.map(v => option(v, v)),
      ...(values.includes(selected) ? { initial_option: option(selected, selected) } : {})
    }
  };
}

export function buildFinderView(rows = [], token, client = '', prospect = '', selectedId = '') {
  const clients = unique(rows.map(row => row.account));
  const selectedClient = clients.includes(client) ? client : '';
  const companies = unique(rows.filter(row => row.account === selectedClient).map(row => row.company_name));
  const selectedProspect = companies.includes(prospect) ? prospect : '';
  const meetings = rows.filter(row => row.account === selectedClient && row.company_name === selectedProspect);
  const tooMany = clients.length > OPTION_LIMIT || companies.length > OPTION_LIMIT || meetings.length > OPTION_LIMIT;
  const missingCompany = selectedClient && companies.length === 0;
  if (tooMany || clients.length === 0 || missingCompany) {
    return {
      type: 'modal', callback_id: FINDER_SUBMIT, private_metadata: String(token),
      title: plain('Find meeting', 24), close: plain('Close', 24),
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: tooMany
        ? 'Too many matches. Close this window and narrow the client, company, or date.'
        : missingCompany ? 'This client has no verified prospect company on this date.'
        : 'No meetings are available for the selected date.' } }]
    };
  }
  const blocks = [input(FINDER_CLIENT, 'Client', clients, selectedClient)];
  if (selectedClient) blocks.push(input(FINDER_PROSPECT, 'Prospect company', companies, selectedProspect));
  if (selectedProspect) {
    blocks.push({
      type: 'input', block_id: FINDER_RECORD, optional: false,
      label: plain('Exact meeting'),
      element: {
        type: 'static_select', action_id: FINDER_RECORD,
        placeholder: plain('Choose time / contact / ID'),
        options: meetings.map(row => option(`${meetingTimeLabel(row)} · ${row.prospect_name||'Contact NA'} · ID ${row.id}`, row.id)),
        ...(meetings.some(row=>String(row.id)===String(selectedId)) ? {
          initial_option: meetings.filter(row=>String(row.id)===String(selectedId)).map(row=>option(`${meetingTimeLabel(row)} · ${row.prospect_name||'Contact NA'} · ID ${row.id}`,row.id))[0]
        } : {})
      }
    });
  }
  return {
    type: 'modal', callback_id: FINDER_SUBMIT, private_metadata: String(token),
    title: plain('Find meeting', 24), submit: plain('Open meeting', 24), close: plain('Cancel', 24),
    blocks
  };
}
