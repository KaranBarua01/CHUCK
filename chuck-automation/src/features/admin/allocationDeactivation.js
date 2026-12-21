// Call allocation follows dated history (Karan, 21 Dec 2026): a deactivated SDR leaves
// every current client allocation, and any capacity override, from the exit time
// onward. Each removal is a versioned allocation change with a 'deactivation' history
// entry, so earlier dates still replay to the allocation as it stood then.
// Statements join the caller's single audited D1 batch; nothing here grants access.

const pathFor="'$.\"'||(SELECT user_id FROM user_registry WHERE slack_member_id=?)||'\"'";
const actorId="(SELECT user_id FROM user_registry WHERE slack_member_id=?)";

/** Ordered statements: bump the plan version first (it detects the clients still holding
 * the leaver), then remove the leaver from each client row and the capacity overrides. */
export function prepareDeactivationAllocationStatements(db,{memberId,actorMemberId,at,requestId}){
  if(!db?.prepare||!memberId||!actorMemberId||!at||!requestId)throw Error('Invalid allocation deactivation.');
  const held="json_type(current_allocation,"+pathFor+") IS NOT NULL";
  return [
    db.prepare(
      "UPDATE sdr_call_allocation SET version=version+1,updated_at=?,updated_by="+actorId+",write_nonce=?,"+
      "capacity_history=CASE WHEN json_type(sdr_capacity,"+pathFor+") IS NULL THEN capacity_history ELSE "+
      "json_insert(capacity_history,'$[#]',json_object('at',?,'actor',"+actorId+",'before',json_object('standard',default_sdr_capacity,'sdr',json(sdr_capacity),'atl',json(atl_capacity)),"+
      "'after',json_object('standard',default_sdr_capacity,'sdr',json_remove(sdr_capacity,"+pathFor+"),'atl',json(atl_capacity)),'source','deactivation')) END,"+
      "sdr_capacity=CASE WHEN json_type(sdr_capacity,"+pathFor+") IS NULL THEN sdr_capacity ELSE json_remove(sdr_capacity,"+pathFor+") END "+
      "WHERE id=0 AND (json_type(sdr_capacity,"+pathFor+") IS NOT NULL OR EXISTS(SELECT 1 FROM sdr_call_allocation c WHERE c.id>0 AND json_type(c.current_allocation,"+pathFor+") IS NOT NULL))"
    ).bind(at,actorMemberId,'deactivation:'+requestId,
      memberId,at,actorMemberId,memberId,memberId,memberId,memberId,memberId),
    db.prepare(
      "UPDATE sdr_call_allocation SET "+
      "allocation_history=json_insert(allocation_history,'$[#]',json_object('at',?,'actor',"+actorId+","+
      "'before',json_object('atlId',atl_id,'target',target_calls,'alloc',json(current_allocation)),"+
      "'after',json_object('atlId',atl_id,'target',target_calls,'alloc',json_remove(current_allocation,"+pathFor+")),'source','deactivation')),"+
      "current_allocation=json_remove(current_allocation,"+pathFor+"),version=version+1,updated_by="+actorId+",updated_at=? "+
      "WHERE id>0 AND "+held
    ).bind(at,actorMemberId,memberId,memberId,actorMemberId,at,memberId)
  ];
}
