export function buildQueueReceiptText(result = {}, options = {}) {
  const title = clean(options.title) || 'COE Data Job accepted';
  const command = clean(options.command || result.command);
  const jobId = clean(result.jobId || result.job_id);
  const rows = numberOrNull(options.rows ?? result.totalRows ?? result.total_rows);
  const status = clean(result.status || (result.isImmediate ? 'PROCESSING' : 'QUEUED')).toUpperCase();
  const jobsAhead = Math.max(0, Number(result.jobsAhead ?? result.queuePosition ?? 0));
  const lines = [`*${title}*`];

  if (jobId) lines.push(`Job: \`${jobId}\``);
  if (command) lines.push(`Command: *${command}*`);
  if (rows !== null) lines.push(`Rows: *${rows}*`);

  if (status === 'COMPLETED' || result.alreadyCompleted) {
    lines.push('Status: *COMPLETED*');
    return lines.join('\n');
  }

  if (jobsAhead > 0 || status === 'QUEUED') {
    const ahead = Math.max(1, jobsAhead);
    lines.push('Status: *QUEUED*');
    lines.push(`Queue position: *#${ahead + 1}* (${ahead} job${ahead === 1 ? '' : 's'} ahead)`);
    if (Number(result.estimatedStartSeconds || 0) > 0) lines.push(`Estimated start: *${formatDuration(result.estimatedStartSeconds)}*`);
    if (Number(result.estimatedCompletionSeconds || 0) > 0) lines.push(`Estimated completion: *${formatDuration(result.estimatedCompletionSeconds)}*`);
  } else {
    lines.push('Status: *PROCESSING — starting now*');
    if (Number(result.estimatedCompletionSeconds || result.estimatedRunSeconds || 0) > 0) {
      lines.push(`Estimated completion: *${formatDuration(result.estimatedCompletionSeconds || result.estimatedRunSeconds)}*`);
    }
  }

  lines.push('You can continue using Chuck while this runs.');
  return lines.join('\n');
}

export function formatDuration(value) {
  const seconds = Math.max(0, Math.round(Number(value || 0)));
  if (seconds <= 5) return '~a few seconds';
  if (seconds < 60) return `~${seconds} sec`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (!remainder) return `~${minutes} min`;
  return `~${minutes}m ${remainder}s`;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : null;
}
function clean(value) { return String(value ?? '').trim(); }
