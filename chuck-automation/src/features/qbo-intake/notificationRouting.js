// CHUCK-owned OUTBOUND QBO notifications only.
// Never reuse these switches to authorize slash commands, app actions,
// identity decisions, or Slack channel-origin trust.
const clean=x=>String(x??'').trim();
const isChannel=id=>/^C[A-Z0-9]{8,}$/.test(id);
const settings={
  ops:{
    original:'CHUCK_QBO_OPS_CHANNEL_ID',
    redirect:'CHUCK_QBO_OPS_TO_BRIDGE_ENABLED'
  },
  confirmations:{
    original:'CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID',
    redirect:'CHUCK_QBO_CONFIRMATIONS_TO_BRIDGE_ENABLED'
  }
};

// Independent opt-in switches allow reversible OPS/confirmations canaries.
// Invalid bridge settings fail back to the existing authorized destination.
export function qboNotificationTarget(env,kind){
  const config=settings[kind];
  if(!config)throw Error('Unknown QBO notification kind');
  const original=clean(env?.[config.original]);
  if(clean(env?.[config.redirect]).toLowerCase()!=='true')return original;
  const bridge=clean(env?.CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID);
  if(!isChannel(bridge)){
    console.warn('CHUCK QBO bridge destination invalid; preserving original '+kind+' route');
    return original;
  }
  return bridge;
}
