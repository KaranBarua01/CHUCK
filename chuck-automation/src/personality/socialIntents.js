// ======================================================
// CHUCK 3.3.0-alpha.2.5 - SOCIAL INTENT CLASSIFIER
// ======================================================
// This classifier owns casual/social turns only. It must never decide QFR
// business truth. The business planner still owns analytical requests.
// ======================================================

export const SOCIAL_INTENTS = Object.freeze({
  GREETING: "greeting",
  GOODBYE: "goodbye",
  THANKS: "thanks",
  HOW_ARE_YOU: "how_are_you",
  AFFECTION: "affection",
  PLAYFUL_INSULT: "playful_insult",
  TELL_JOKE: "tell_joke",
  ROAST: "roast",
  COMPLIMENT: "compliment",
  ENCOURAGEMENT: "encouragement",
  WORK_FRUSTRATION: "work_frustration",
  CELEBRATION: "celebration",
  BOREDOM: "boredom",
  LAUGHTER: "laughter",
  APOLOGY: "apology",
  META: "meta",
  OPINION: "opinion",
  SMALL_TALK: "small_talk",
  SARCASM: "sarcasm",
  UNKNOWN: "unknown"
});

const HIGH_CONFIDENCE = new Set([
  SOCIAL_INTENTS.GREETING,
  SOCIAL_INTENTS.GOODBYE,
  SOCIAL_INTENTS.THANKS,
  SOCIAL_INTENTS.HOW_ARE_YOU,
  SOCIAL_INTENTS.AFFECTION,
  SOCIAL_INTENTS.PLAYFUL_INSULT,
  SOCIAL_INTENTS.TELL_JOKE,
  SOCIAL_INTENTS.ROAST,
  SOCIAL_INTENTS.COMPLIMENT,
  SOCIAL_INTENTS.ENCOURAGEMENT,
  SOCIAL_INTENTS.WORK_FRUSTRATION,
  SOCIAL_INTENTS.CELEBRATION,
  SOCIAL_INTENTS.BOREDOM,
  SOCIAL_INTENTS.LAUGHTER,
  SOCIAL_INTENTS.APOLOGY,
  SOCIAL_INTENTS.META,
  SOCIAL_INTENTS.SARCASM
]);

export function classifySocialIntent(text, socialContext = null) {
  const value = normalizeSocialText(text);
  const lastIntent = String(socialContext?.lastIntent || "");

  if (!value) return result(SOCIAL_INTENTS.UNKNOWN, 0);

  if (/^(?:another(?: one)?|one more|again|do another|give me another|better one|try again|next one)[.!?]*$/.test(value)) {
    if (lastIntent === SOCIAL_INTENTS.TELL_JOKE || lastIntent === SOCIAL_INTENTS.ROAST) {
      return result(lastIntent, 1, { continuation: true });
    }
  }

  if (/\b(?:fuck you|fuck off|asshole|arsehole|idiot|stupid|dumbass|moron|you suck|piece of shit|bastard)\b/.test(value)) {
    return result(SOCIAL_INTENTS.PLAYFUL_INSULT, 1);
  }

  if (/\b(?:i love you|love you chuck|love ya|luv you|i adore you|missed you|miss you chuck)\b/.test(value)) {
    return result(SOCIAL_INTENTS.AFFECTION, 1);
  }

  if (/\b(?:tell me (?:a )?joke|make me laugh|got a joke|say something funny|give me a joke)\b/.test(value)) {
    return result(SOCIAL_INTENTS.TELL_JOKE, 1);
  }

  if (/\b(?:roast me|roast us|give me a roast|insult me for fun|make fun of me)\b/.test(value)) {
    return result(SOCIAL_INTENTS.ROAST, 1);
  }

  if (/\b(?:motivate me|need motivation|give me motivation|encourage me|pump me up|need a push|need some encouragement)\b/.test(value)) {
    return result(SOCIAL_INTENTS.ENCOURAGEMENT, 1);
  }

  if (/\b(?:i(?:'m| am) bored|so bored|bored as hell|nothing to do|entertain me)\b/.test(value)) {
    return result(SOCIAL_INTENTS.BOREDOM, 1);
  }

  if (/\b(?:rough day|bad day|long day|work is killing me|work's killing me|i hate this job|fed up|burnt out|burned out|exhausted|this is frustrating|so frustrating|i(?:'m| am) tired of this|work sucks|what a day)\b/.test(value)) {
    return result(SOCIAL_INTENTS.WORK_FRUSTRATION, 0.98);
  }

  if (/\b(?:we did it|nailed it|hell yeah|lets go|let's go|woohoo|finally|we won|great news|that worked|it worked|mission accomplished|boom)\b/.test(value)) {
    return result(SOCIAL_INTENTS.CELEBRATION, 0.97);
  }

  if (/^(?:lol+|lmao+|lmfao+|haha+|hehe+|😂+|🤣+|that was funny|good one)[.!?]*$/.test(value)) {
    return result(SOCIAL_INTENTS.LAUGHTER, 1);
  }

  if (/\b(?:you(?:'re| are) (?:awesome|amazing|great|smart|clever|funny|the best)|good bot|nice one chuck|well done chuck|good job chuck|love this bot)\b/.test(value)) {
    return result(SOCIAL_INTENTS.COMPLIMENT, 0.98);
  }

  if (/\b(?:sorry chuck|my bad chuck|my bad|sorry about that|i apologize)\b/.test(value)) {
    return result(SOCIAL_INTENTS.APOLOGY, 0.98);
  }

  if (/\b(?:how are you|how're you|howre you|how is it going|how's it going|hows it going|you good chuck|how you doing|how ya doing)\b/.test(value)) {
    return result(SOCIAL_INTENTS.HOW_ARE_YOU, 1);
  }

  if (/^(?:hi|hello|hey|heya|howdy|yo|sup|what'?s up|wassup|good morning|good afternoon|good evening|morning|evening)(?:\s+chuck)?[.!?]*$/.test(value)) {
    return result(SOCIAL_INTENTS.GREETING, 1);
  }

  if (/\b(?:bye chuck|goodbye chuck|see you chuck|see ya chuck|catch you later|good night chuck|night chuck|later chuck|i(?:'m| am) off)\b/.test(value) || /^(?:bye|goodbye|later|see ya|good night|night)[.!?]*$/.test(value)) {
    return result(SOCIAL_INTENTS.GOODBYE, 1);
  }

  if (/^(?:thanks|thank you|thx|ty|cheers|appreciate it|much appreciated)(?:\s+chuck)?[.!?]*$/.test(value) || /\bthanks chuck\b/.test(value)) {
    return result(SOCIAL_INTENTS.THANKS, 1);
  }

  if (/\b(?:who are you|what are you|are you real|are you an ai|are you ai|are you sentient|do you have feelings|can you think|do you remember me|what can you do|tell me about yourself|what's your name|what is your name)\b/.test(value)) {
    return result(SOCIAL_INTENTS.META, 0.98);
  }

  if (/\b(?:yeah right|sure you did|very funny chuck|nice try chuck|of course you would|classic chuck)\b/.test(value)) {
    return result(SOCIAL_INTENTS.SARCASM, 0.92);
  }

  if (/^(?:what do you think about|what's your take on|whats your take on|do you like|which do you prefer|your opinion on)\b/.test(value)) {
    return result(SOCIAL_INTENTS.OPINION, 0.76);
  }

  if (/^(?:what are you up to|what you doing|talk to me|say something|keep me company|chat with me|tell me something interesting)\b/.test(value)) {
    return result(SOCIAL_INTENTS.SMALL_TALK, 0.78);
  }

  return result(SOCIAL_INTENTS.UNKNOWN, 0.2);
}

export function isHighConfidenceSocialTurn(text, socialContext = null) {
  const classified = classifySocialIntent(text, socialContext);
  if (!HIGH_CONFIDENCE.has(classified.intent) || classified.confidence < 0.9) return false;

  // Clear analytical instructions belong to the business/document engines even
  // if the same sentence also contains banter.
  if (containsBusinessAction(text)) return false;

  return true;
}

export function containsBusinessAction(text) {
  const value = normalizeSocialText(text);
  if (!value) return false;

  const businessNoun = /\b(?:qfr|qbos?|rfqs?|ndas?|meetings?|slots?|availability|ratings?|response id|line card|call summaries?|account intelligence|sdr performance|coe owner|apm owner|tl rating|sdr rating)\b/.test(value);
  const analyticalVerb = /\b(?:how many|show me|show all|give me|list|compare|rank|break down|break it down|average|avg|calculate|find|search|analy[sz]e|which|who|when|where|what (?:is|are|was|were|did|does|do)|available slots?)\b/.test(value);
  const shorthand = /^(?:qfr|qbos?|rfqs?|ndas?|meetings?|slots?|ratings?)\b/.test(value) ||
    /\b(?:qfr refresh|show response id|give me .+ line card|find .+ rfq)\b/.test(value);

  return shorthand || (businessNoun && analyticalVerb);
}

export function looksLikeSocialContinuation(text, socialContext = null) {
  const value = normalizeSocialText(text);
  if (!value || !socialContext?.lastIntent) return false;
  return /^(?:another(?: one)?|one more|again|better one|next one|do another|keep going|more)[.!?]*$/.test(value);
}

export function normalizeSocialText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function result(intent, confidence, extra = {}) {
  return {
    intent,
    confidence,
    ...extra
  };
}
