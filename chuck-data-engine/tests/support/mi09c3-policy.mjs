// Fictional operational authorization; never copied into Wrangler configuration.
export function dispatchPolicy(userId='U_'+'a'.repeat(32)){
 return JSON.stringify({schema:'CHUCK_MI09C3_DISPATCH_POLICY/v1',revision:'mi09c3-pilot-001',approvedBy:'U_'+'b'.repeat(32),approvedAt:'2026-10-28T00:00:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z',actors:[{userId,scopeKey:'client_private:bremer',permissions:['source.review','assessment.run','dispatch.approve','dispatch.execute','dispatch.control']}]});
}
