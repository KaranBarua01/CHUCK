/**
 * CI-203/204: deliberately narrow, transparent extraction of explicit facts.
 * Every rule returns a claim specification, never an assumed company identity
 * or an independently confirmed commercial outcome.
 */
import {uniqueProductMatches,normalizeOrg} from './registry.mjs';

function near(text,a){
  return new RegExp('(^|[^\\p{L}\\p{N}_])'+a.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&')+'(?=$|[^\\p{L}\\p{N}_])','iu').test(text);
}
export function statementSubject(text,header) {
  const clean=text.replace(/^[\s•*:-]+/,'');
  const client=near(clean,header.clientName),buyer=near(clean,header.counterpart);
  if(client&&buyer){
    if(normalizeOrg(clean).startsWith(normalizeOrg(header.clientName)))return 'client';
    if(normalizeOrg(clean).startsWith(normalizeOrg(header.counterpart)))return 'buyer';
    return null;
  }
  return client?'client':buyer?'buyer':null;
}
function qualifier(t){
  return /\b(?:approximately|approx|around|about|roughly|estimated|~)\b|~\s*\d/i.test(t)
    ? 'approximately':undefined;
}
function quantityValue(number,unit,q) {
  const out={kind:'number',value:Number(String(number).replace(/,/g,'')),unit};
  if(q)out.qualifier=q;
  return out;
}
function rangeValue(min,max,unit,q){
  const out={kind:'range',value:{min:Number(min),max:Number(max)},unit};
  if(q)out.qualifier=q;
  return out;
}
const truth={kind:'boolean',value:true};
const textval=value=>({kind:'text',value:value.slice(0,4000)});
function emit(a,predicate,value,subject,opts={}){
  if(value?.kind==='number'&&!Number.isFinite(value.value))return;
  if(value?.kind==='range'&&(value.value.min>value.value.max||
     !Number.isFinite(value.value.min)||!Number.isFinite(value.value.max)))return;
  if(a.some(x=>x.predicate===predicate&&x.subject===subject&&
    JSON.stringify(x.value)===JSON.stringify(value)))return;
  a.push({predicate,value,subject,modality:opts.modality??'explicit',polarity:opts.polarity??'neutral',kind:'source_reported'});
}
// Context-only patterns do not create commercial commitments.
export function classifyExplicitLine(text,header,registry,context={}) {
  const claims=[];
  const products=uniqueProductMatches(text,registry);
  // Section context is allowed only if that heading names one unambiguous
  // product. Never use the previous unrelated meeting section as context.
  const singleProduct=products.length===1?products[0].item:
    products.length===0?(context.sectionProduct??null):null;
  const named=statementSubject(text,header);
  const owner=named|| (singleProduct?'case':null);
  const q=qualifier(text);
  const modality=/\b(?:might|may|possibly|perhaps|potentially|considering)\b/i.test(text)
    ? 'hypothetical':/\b(?:if|subject to|depending on)\b/i.test(text)
    ? 'conditional':q?'approximate':'explicit';
  const productSubject=owner||null;
  const has=x=>x.test(text);
  if(has(/\b(?:did(?:n't| not)\s+(?:join|attend|show up)|no[\s-]show|did(?:n't| not)\s+happen\s+because.+(?:didn't join|did not join|absent)|failed to join)\b/i)){
    emit(claims,'meeting_no_show',truth,'buyer',{polarity:'negative',modality});
  }
  if(has(/\b(?:meeting|call|introduction)\s+(?:was\s+)?cancelled\b|\bcancelled\s+(?:the\s+)?(?:meeting|call)\b/i)){
    emit(claims,'meeting_cancelled',truth,'buyer',{polarity:'negative'});
  }
  if(has(/\b(?:call|meeting)\s+(?:took place|was held)|\bmet with\b/i)){
    emit(claims,'meeting_occurred',truth,'buyer');
  }
  if(has(/\b(?:no\s+(?:po|purchase orders?)\b|has(?:n't| not)\s+(?:landed|received)\b.{0,70}\b(?:po|purchase orders?)\b|(?:po|purchase orders?)\b.{0,40}\bnot\s+(?:yet\s+)?(?:received|landed)\b)/i)){
    emit(claims,'purchase_order_not_received',truth,'client',{polarity:'negative'});
  }
  let m=text.match(/\b(\d{1,6})\s+prospects?\s+booked\b|\bbooked\s+(\d{1,6})\s+prospects?\b/i);
  if(m)emit(claims,'prospects_booked',quantityValue(m[1]||m[2],'prospects',undefined),'client');
  if(has(/\bnda\b.{0,55}\bbefore\b.{0,65}\b(?:drawings?|prints?)\b|\b(?:drawings?|prints?)\b.{0,50}\bonly after\b.{0,40}\bnda\b/i)){
    emit(claims,'nda_before_drawings',truth,owner||'buyer');
  }
  if(singleProduct){
    const name=singleProduct.name;
    if(named==='buyer' && has(/\b(?:needs?|requires?|is looking for|seeking|wants?|requested)\b/i)){
      emit(claims,'buyer_requirement',textval(name),'buyer',{modality});
    } else if(named==='client' && has(/\b(?:needs?|requires?|is looking for|seeking|wants?)\b/i)){
      emit(claims,'client_requirement',textval(name),'client',{modality});
    }
    if(named==='buyer'&&has(/\b(?:rarely buys?|does(?:n't| not) buy|isn't buying|not buying)\b/i)){
      emit(claims,'low_or_no_demand',textval(name),'buyer',{polarity:'negative'});
    }
    if(named==='client' && has(/\b(?:can't|cannot|does not|doesn't|do not|don't|not equipped to|unable to)\b.{0,90}\b(?:manufacture|make|produce|fabricate|supply|provide|machine|perform|offer)\b|\b(?:doesn't|cannot|can't)\s+(?:manufacture|make|produce|offer)\b/i)){
      emit(claims,'manufacturing_limitation',textval(name),'client',{polarity:'negative'});
    }
    if(named==='client' && has(/\b(?:can|could|able to)\b.{0,50}\b(?:manufacture|make|produce|fabricate|supply|provide|machine)\b/i)&&
       !has(/\b(?:cannot|can't|does not|unable)\b/i)){
      emit(claims,'manufacturing_capability',textval(name),'client',
        {modality:has(/\bcould\b/i)?'conditional':'explicit',polarity:'positive'});
    }
    if(has(/\b(?:uncompetitive|not competitive|not cost.competitive|too expensive|unviable)\b/i)&&
       has(/\b(?:outsourc|markup|price|cost|supplier)\w*\b/i)){
      emit(claims,'commercial_negative_fit',textval(name),named||'case',{polarity:'negative'});
    }
  }
  if(owner && has(/\b(?:warehouse|storage)\b.{0,90}\b(?:limit|constraint|space|capacity)\b|\b(?:limited|insufficient)\b.{0,40}\b(?:warehouse|storage)\b/i)){
    emit(claims,'order_size_constraint',textval('limited warehouse or storage capacity'),productSubject);
  }
  if(owner && has(/\b(?:current|existing|incumbent)\s+supplier\b.{0,140}\b(?:fail|issue|defect|misalign|mismatch|fit|problem)\b|\b(?:brackets?|cables?)\b.{0,100}\b(?:fail(?:s|ed)?\s+to\s+fit|mismatch|deteriorat|short\s+circuit)\b/i)){
    emit(claims,'reported_quality_problem',textval(text),productSubject);
  }
  if(owner && has(/\b(?:willing|happy|able)\s+to\s+(?:provide\s+)?(?:quote|quotation|preliminary quote)\b/i)){
    emit(claims,'quote_willingness',truth,owner,{modality:'conditional'});
  }
  if(owner && has(/\b(?:considering|discussed|could use|might use)\b.{0,60}\bblanket\b.{0,20}\b(?:order|po|purchase)\b|\bblanket\s+(?:po|purchase order)\b.{0,60}\b(?:considering|discussed)\b/i)){
    emit(claims,'blanket_order_under_consideration',truth,owner,{modality:'hypothetical'});
  }
  if(owner && has(/\b(?:short\s+circuits?|cable\s+failures?|coolant\s+exposure|oil\s+resistance)\b/i)){
    emit(claims,'reported_technical_issue',textval(text),owner);
  }

  // Each metric is a separate observation with its own units, qualifiers
  // and provenance; it is never automatically a confirmed purchase order.
  if(owner){
    m=text.match(/\b(\d[\d,]{0,9}(?:\.\d+)?)\s*(?:units?|brackets?|pieces?|cables?)?\s*(?:per year|annually|\/year|a year)\b/i)
      ||text.match(/\b(?:annual(?:ly)?|yearly)\s*(?:demand|volume|quantity|need|requirement)?\s*(?:of|is|:)?\s*(?:about|around|roughly|approximately|~)?\s*(\d[\d,]{0,9}(?:\.\d+)?)\b/i);
    if(m && (singleProduct||named))emit(claims,'annual_quantity',quantityValue(m[1],'units/year',q),owner,{modality});
    m=text.match(/\b(\d[\d,]{0,9})\s*(?:units?|brackets?|cables?|pieces?)\s*(?:per order|at a time|each order)\b/i)
      ||text.match(/\b(?:normally|usually|typically)?\s*(?:orders?|purchases?)\s*(?:of|around|about|approximately|~)?\s*(\d[\d,]{0,9})\s*(?:units?|brackets?|cables?|pieces?)\b/i);
    if(m && singleProduct)emit(claims,'typical_order_quantity',quantityValue(m[1],'units/order',q),owner,{modality:q?'approximate':'explicit'});
    m=text.match(/\b(\d{1,5})\s+machines?\b/i);
    if(m && singleProduct)emit(claims,'machines_affected',quantityValue(m[1],'machines',q),owner,{modality:q?'approximate':'explicit'});
    m=text.match(/\b(\d{1,4})\s*[-–]\s*(\d{1,4})\s+cables?\s+(?:per|for each)\s+machine\b/i);
    if(m && singleProduct)emit(claims,'cables_per_machine',rangeValue(m[1],m[2],'cables/machine',q),owner,{modality:q?'approximate':'explicit'});
    m=text.match(/\b(\d{1,4})\s*[-–]\s*(\d{1,4})\s*(?:feet|ft)\b/i);
    if(m && singleProduct)emit(claims,'cable_length_range',rangeValue(m[1],m[2],'feet',q),owner,{modality:q?'approximate':'explicit'});
    m=text.match(/\b(\d{1,5})\s*[- ]?\s*(?:watt|watts)\b/i);
    if(m && singleProduct)emit(claims,'panel_power',quantityValue(m[1],'watts',q),owner,{modality});
    m=text.match(/\b(\d{1,4})\s*[-–]\s*(\d{1,4})\s*(?:inches|inch|in\.)\b/i);
    if(m && singleProduct)emit(claims,'diameter_range',rangeValue(m[1],m[2],'inches',q),owner,{modality:q?'approximate':'explicit'});
    m=text.match(/\b(?:minimum|moq)\s*(?:purchase|order|material|quantity|requirement)?\s*(?:of|is|:)?\s*(\d[\d,]{0,9})\s*(?:feet|ft)\b/i);
    if(m && singleProduct)emit(claims,'minimum_order_quantity',quantityValue(m[1],'feet',q),owner,{modality});
    const material=registry.materials.find(x=>x.aliases.some(p=>near(text,p)));
    if(material && singleProduct && has(/\b(?:needs?|requires?|made of|material|aluminum|steel|cast iron)\b/i)){
      emit(claims,'material_specification',textval(material.name),owner);
    }
    const config=text.match(/\b(?:DB25\/DB15|DB15|DB25)\s*(?:to|-|\/)\s*LEMO\b|\bLEMO\s*(?:to|-)\s*LEMO\b/ig);
    if(config && singleProduct)emit(claims,'connector_configuration',{kind:'list',value:[...new Set(config.map(x=>x.toUpperCase()))]},owner);
  }
  return {claims,product:singleProduct,productCount:products.length,namedSubject:named};
}
export function actionCandidate(text,section) {
  const actionWords=/\b(?:reschedule|send|schedule|confirm|review|follow up|prepare|verify|obtain|introduce|share|coordinate|provide|request)\b/i;
  const isActionSection=/^(?:action items|next steps|follow.?ups?)$/i.test(section||'');
  const explicitPlan=/\b(?:plans? to|will|agreed to|to be sent|needs to)\s+(?:\w+\s+){0,3}(?:reschedule|send|schedule|confirm|review|follow up|prepare|verify|obtain|introduce|share|coordinate|provide|request)\b/i;
  return actionWords.test(text) && (isActionSection||explicitPlan.test(text));
}
