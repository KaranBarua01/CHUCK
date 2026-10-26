export function proposedAction({demand,fit,accessibility},blockers){
 let code='inspect_evidence',description='Review the original evidence and unresolved case questions.';
 if(blockers.some(b=>b.state==='active')){code='reject_for_review';description='Review the active capability or procurement blocker before considering any follow-up.';}
 else if(fit.state==='unknown'||blockers.some(b=>b.state==='unresolved')){code='verify_capability';description='Ask an authorized reviewer to verify the missing capability and mandatory requirements against original proof.';}
 else if(accessibility.state==='unknown'){code='investigate_access';description='Ask an authorized reviewer to establish the procurement conditions and permitted buying channel.';}
 else if(demand.state==='supported'&&fit.state==='supported'&&accessibility.state==='supported'){code='seek_owner_approval';description='Submit the pinned evidence and separate dimension findings to the case owner for a human follow-up decision.';}
 return {code,description,requiresHumanReview:true};
}
