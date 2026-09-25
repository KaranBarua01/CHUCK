// ======================================================
// CHUCK 3.9.94ph1 - SAFE NATURAL BUSINESS LANGUAGE
// ======================================================
// Pure language normalization only. This module never reads QFR/D1, calls AI,
// sends Slack messages, mutates state, or calculates business facts.
// ======================================================

const SIDE_EFFECT_LANGUAGE = /\b(?:post|publish|put\s+(?:the\s+)?qbo\s+update|send\s+(?:the\s+)?(?:qbo\s+update|notification)|approve|commit|insert|upsert|upload|delete|remove|pause|resume|write|update\s+(?:the\s+)?database|dm\s+|message\s+@|say\s+hi)\b/i;
const PERIOD_LANGUAGE = /\b(?:today|tomorrow|yesterday|this\s+(?:week|month)|last\s+(?:week|month)|previous\s+(?:week|month)|(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+20\d{2})?))\b/i;

export function isNaturalSideEffectLike(text) {
  return SIDE_EFFECT_LANGUAGE.test(String(text || ''));
}

export function resolveNaturalBusinessLanguage(text) {
  const raw = String(text || '').trim();
  if (!raw) return no('empty');
  if (isNaturalSideEffectLike(raw)) return no('side_effect', raw);

  let normalized = raw;
  let category = '';
  let confidence = 0;

  if (/\b(?:get|got|achieve|achieved|land|landed|win|won)\s+(?:anything|something)\b/i.test(raw) && PERIOD_LANGUAGE.test(raw)) {
    normalized = raw.replace(/\b(?:get|got|achieve|achieved|land|landed|win|won)\s+(?:anything|something)\b/i, 'get QBOs');
    category = 'qbo';
    confidence = 0.96;
  } else if (/\b(?:cancellations?|got\s+cancelled|were\s+cancelled)\b/i.test(raw)) {
    normalized = raw
      .replace(/\bcancellations?\b/ig, 'Cancelled meetings')
      .replace(/\bgot\s+cancelled\b/ig, 'were Cancelled meetings')
      .replace(/\bwere\s+cancelled\b/ig, 'were Cancelled meetings');
    category = 'meeting_cancelled';
    confidence = 0.99;
  } else if (/\b(?:didn['’]?t\s+show|did\s+not\s+show|never\s+showed\s+up)\b/i.test(raw)) {
    normalized = raw.replace(/\b(?:didn['’]?t\s+show|did\s+not\s+show|never\s+showed\s+up)\b/ig, 'No Show');
    category = 'meeting_no_show';
    confidence = 0.99;
  } else if (/\b(?:highest|strongest|best)\b/i.test(raw) && /\b(?:tl|team\s+lead)\s+ratings?\b/i.test(raw)) {
    normalized = raw.replace(/\b(?:strongest|best)\b/i, 'highest');
    category = 'tl_rating_rank';
    confidence = 0.97;
  } else if (/\bhow\s+did\s+my\s+accounts?\s+(?:perform|do)\b/i.test(raw)) {
    normalized = raw.replace(/\bhow\s+did\s+my\s+accounts?\s+(?:perform|do)\b/i, 'how are my accounts doing');
    category = 'account_performance';
    confidence = 0.98;
  } else if (/\bwhich\s+sdr\s+(?:had|has)\s+the\s+most\s+meetings?\b/i.test(raw)) {
    normalized = raw.replace(/\bwhich\s+sdr\s+(?:had|has)\s+the\s+most\s+meetings?\b/i, 'Rank SDRs by meetings');
    category = 'sdr_meeting_rank';
    confidence = 0.99;
  } else if (/\bduplicate\s+response\s+ids?\b/i.test(raw)) {
    normalized = raw.replace(/\b(?:are\s+there\s+)?duplicate\s+response\s+ids?\b/i, 'data quality duplicate Response IDs');
    category = 'data_quality';
    confidence = 0.99;
  } else if (/\bqfr\s+data\s+(?:clean|healthy|correct)\b/i.test(raw)) {
    normalized = raw.replace(/\b(?:is\s+the\s+)?qfr\s+data\s+(?:clean|healthy|correct)\b/i, 'QFR data quality');
    category = 'data_quality';
    confidence = 0.98;
  }

  if (!category) {
    if (/\bthings?\b/i.test(raw) && PERIOD_LANGUAGE.test(raw)) {
      return {
        eligible: false,
        normalizedText: raw,
        confidence: 0,
        ambiguity: 'business_object',
        reason: 'No business object was explicit.',
        category: ''
      };
    }
    return no('no_safe_normalization', raw);
  }

  return {
    eligible: true,
    normalizedText: normalized,
    confidence,
    ambiguity: '',
    reason: 'safe_semantic_normalization',
    category
  };
}

export function isNaturalReadOnlyBusinessCandidate(text) {
  return resolveNaturalBusinessLanguage(text).eligible;
}

function no(reason, text = '') {
  return {
    eligible: false,
    normalizedText: String(text || ''),
    confidence: 0,
    ambiguity: '',
    reason,
    category: ''
  };
}
