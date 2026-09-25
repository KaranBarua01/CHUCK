// ======================================================
// CHUCK COE CLEANER - DETERMINISTIC CLEANING ENGINE
// ======================================================
// Pure data transformation. No Slack, AI, QFR, Drive or network access.
// Business rules:
// - Run date = current date in America/Chicago (CT).
// - Company Domain Name / Company Website comes ONLY from RAW website/domain.
// - AI mapping accepts Domain/Website | Industry | Product/Products/What they make | Campaign.
// - RAW `Website` is the ONLY authoritative domain source for Cleaner mapping.
// - Client, Email Percentage and Manufacturing Process are explicit run inputs.
// - CALL_DATA requires a usable Contact Phone 1.
// - EMAIL_DATA uses the dedicated 8-column email contract and score threshold.
// - Time zone is resolved ONLY from the supplied InsideJob City/State/Time Zone chart.
// - Invalid/unresolved timezone always defaults to CST; final timezone is never blank.
// - Mapping failure preserves the person; it never deletes a source row by itself.
// ======================================================

export const CALL_DATA_HEADERS = Object.freeze([
  "Date",
  "Company Name",
  "Industry",
  "First Name",
  "Last Name",
  "Email ID",
  "Job Title",
  "Contact Phone",
  "Extension",
  "Company Phone",
  "LinkedIn URL",
  "Company Domain Name",
  "State",
  "Country",
  "Time zone ",
  "Campaign",
  "Week Number",
  "Month",
  "Year",
  "Special Lead Set ",
  "Client",
  "Tags",
  "Product",
  "Manufacturing Process"
]);

// Backward-compatible export name used by the first cleaner build/tests.
export const CLEANER_OUTPUT_HEADERS = CALL_DATA_HEADERS;

export const EMAIL_DATA_HEADERS = Object.freeze([
  "Company Name",
  "First Name",
  "Last Name",
  "Email ID",
  "Job Title",
  "Company Website",
  "Campaign",
  "Product"
]);

const EMAIL_NOT_FOUND_TEXT = "not found";
const STATE_NOT_FOUND_TEXT = "not Found";
const CT_TIME_ZONE = "America/Chicago";
const INCLUDE_EQUAL_TO_EMAIL_THRESHOLD = true;
const KEEP_PRIMARY_EMAIL_WHEN_SCORE_MISSING = true;

const CONTACT_PHONE_1_ALIASES = Object.freeze([
  "Contact Phone 1",
  "ContactPhone1",
  "Contact Phone1",
  "ContactPhone 1"
]);

const CONTACT_FULL_NAME_ALIASES = Object.freeze([
  "Contact Full Name",
  "ContactFullName",
  "Full Name",
  "FullName",
  "Contact Name",
  "ContactName",
  "Name"
]);

const FIRST_NAME_ALIASES = Object.freeze([
  "First Name",
  "FirstName",
  "Contact First Name",
  "ContactFirstName"
]);

const LAST_NAME_ALIASES = Object.freeze([
  "Last Name",
  "LastName",
  "Contact Last Name",
  "ContactLastName",
  "Surname"
]);

const EMAIL_1_ALIASES = Object.freeze([
  "Email 1",
  "Email1",
  "Email Address 1",
  "Email One"
]);

const PRIMARY_EMAIL_ALIASES = Object.freeze([
  "Primary Email",
  "PrimaryEmail",
  "Primary E-mail",
  "Primary Email Address",
  "PrimaryEmailAddress",
  "Primary E-mail Address"
]);

const EMAIL_1_VALIDATION_ALIASES = Object.freeze([
  "Email 1 Validation",
  "Email1 Validation",
  "Email 1 Status",
  "Email1 Status"
]);

const EMAIL_1_SCORE_ALIASES = Object.freeze([
  "Email 1 Total AI",
  "Email1 Total AI",
  "Email 1 Score",
  "Email1 Score",
  "Email 1 Accuracy",
  "Email1 Accuracy"
]);

const PRIMARY_EMAIL_VALIDATION_ALIASES = Object.freeze([
  "Primary Email Validation",
  "PrimaryEmail Validation",
  "Primary E-mail Validation",
  "Primary Email Status",
  "Contact Email Validation"
]);

const PRIMARY_EMAIL_SCORE_ALIASES = Object.freeze([
  "Primary Email Total AI",
  "PrimaryEmail Total AI",
  "Primary E-mail Total AI",
  "Primary Email Score",
  "Primary Email Accuracy",
  "Contact Email Total AI"
]);

const STATE_CANONICAL = Object.freeze({
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado",
  ct: "connecticut", de: "delaware", dc: "district of columbia", fl: "florida", ga: "georgia", hi: "hawaii",
  id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana",
  me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi",
  mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey",
  nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma",
  or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota",
  tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington",
  wv: "west virginia", wi: "wisconsin", wy: "wyoming"
});

const APPROVED_CLEANER_TIMEZONES = new Set(["EST", "CST", "PST"]);

export function buildCleanerOutputs({
  rawRows,
  mappingRows,
  timezoneRows = [],
  settingsRows = [],
  runSettings = {},
  now = new Date()
} = {}) {
  validateRows(rawRows, "RAW file");

  const rawHeaderMap = makeHeaderMap(rawRows[0]);
  const dataRows = rawRows.slice(1).filter(row => rowHasData(row));

  if (dataRows.length === 0) {
    throw new Error("RAW file has headers but no data rows.");
  }

  if (!hasHeader(rawHeaderMap, CONTACT_PHONE_1_ALIASES)) {
    throw new Error("Missing required RAW header: Contact Phone 1 / ContactPhone1.");
  }

  if (!hasHeader(rawHeaderMap, ["Website"])) {
    throw new Error("Missing required RAW header: Website. Cleaner domain mapping authority is the RAW Website field.");
  }

  const source = buildSourceColumns(dataRows, rawHeaderMap, rawRows[0]);

  if (!source.email1.found && !source.primaryEmail.found) {
    throw new Error("RAW file is missing both Email 1 and Primary Email columns.");
  }

  const hasAnyEmail1 = source.email1.values.some(value => cleanText(value) !== "");
  if (source.email1.found && hasAnyEmail1 && !source.email1Score.found) {
    throw new Error("RAW file contains Email 1 values but is missing Email 1 Total AI / Email 1 Score.");
  }

  const domainMap = readDomainMap(mappingRows || []);
  const timezoneIndex = readTimezoneMap(timezoneRows || []);
  const settings = readSettings(settingsRows || [], now, runSettings || {});

  if (!settings.client) throw new Error("Client is required for COE Cleaner.");
  if (!settings.manufacturingProcess) throw new Error("Manufacturing Process is required for COE Cleaner.");
  if (!(settings.emailThreshold >= 0 && settings.emailThreshold <= 1)) {
    throw new Error("Email Percentage must be between 0 and 100.");
  }

  const callRows = [];
  const emailRows = [];
  const callDedupe = new Set();
  const emailDedupe = new Set();
  const tags = new Set();
  const rowAudit = [];

  const stats = {
    rawRows: dataRows.length,
    inputRows: dataRows.length,
    callRows: 0,
    emailRows: 0,
    rowsRetained: 0,
    rowsRemovedApprovedRules: 0,
    rowsRemovedDueMappingFailure: 0,
    unexplainedRemovals: 0,
    callSkippedNoUsablePhone: 0,
    callSkippedBadPhone: 0,
    callSkippedDuplicate: 0,
    emailSkippedNoEmail: 0,
    emailSkippedBadEmailFormat: 0,
    emailSkippedInvalidValidation: 0,
    emailSkippedMissingOrZeroScore: 0,
    emailSkippedBelowThreshold: 0,
    emailSkippedDuplicate: 0,
    email1Chosen: 0,
    primaryEmailChosen: 0,
    primaryKeptWithoutScore: 0,
    missingEmailInCall: 0,
    nameFallbackFills: 0,
    mappedDomains: 0,
    unmappedDomains: 0,
    blankDomainRows: 0,
    websiteMappingsSuccessful: 0,
    websiteMappingsUnresolved: 0,
    unmappedRowsPreserved: 0,
    mappingExactDomain: 0,
    mappingParentDomain: 0,
    mappingEmailExact: 0,
    mappingEmailDomain: 0,
    emailDomainFallbackMappings: 0,
    mappingRemovedUnmatched: 0,
    mappingRemovedIncomplete: 0,
    timezoneFromContactCityState: 0,
    timezoneFromContactCity: 0,
    timezoneFromContactState: 0,
    timezoneFromContactLocation: 0,
    timezoneFromCompanyCityState: 0,
    timezoneFromCompanyState: 0,
    timezoneFromCompanyLocation: 0,
    timezoneDefaultedCst: 0,
    blankFinalTimezone: 0,
    invalidFinalTimezone: 0,
    cityStateConflicts: 0,
    chartInvalidTimezoneFallbacks: 0,
    timezoneFinalEst: 0,
    timezoneFinalCst: 0,
    timezoneFinalPst: 0,
    timezoneDefaultsMissingReason: 0,
    timezoneValidChartMatchDefaultedCst: 0,
    callTimezoneFromContactCityState: 0,
    callTimezoneFromContactCity: 0,
    callTimezoneFromContactState: 0,
    callTimezoneFromContactLocation: 0,
    callTimezoneFromCompanyFallback: 0,
    callTimezoneDefaultedCst: 0,
    callFinalEst: 0,
    callFinalCst: 0,
    callFinalPst: 0,
    callBlankFinalTimezone: 0,
    callInvalidFinalTimezone: 0,
    // Legacy counters retained for compatibility with existing telemetry/UI.
    timezoneFromExternalCity: 0,
    timezoneFromExternalState: 0,
    timezoneFromState: 0,
    timezoneFromRaw: 0,
    timezoneUnresolved: 0,
    timezoneAmbiguousState: 0,
    uniqueTags: 0,
    domainSource: "RAW Website only; email and Company Website Domain are diagnostic-only for domain mapping",
    mappingGate: "exact normalized RAW Website domain only; unresolved rows preserved with mapping-dependent fields blank",
    timezoneAuthority: "InsideJob City/State/Time Zone chart only; unresolved/invalid -> CST",
    dateBasis: "current CT date"
  };

  for (let index = 0; index < dataRows.length; index += 1) {
    const sourceRowId = index + 2; // 1-based sheet row including header.
    const company = cleanText(source.companyClean[index]) || cleanText(source.company[index]);
    const parsedName = parseFullName(source.contactFullName[index]);

    let firstName = cleanText(source.firstName[index]);
    let lastName = cleanText(source.lastName[index]);

    if (!firstName && parsedName.firstName) {
      firstName = parsedName.firstName;
      stats.nameFallbackFills += 1;
    }
    if (!lastName && parsedName.lastName) {
      lastName = parsedName.lastName;
      stats.nameFallbackFills += 1;
    }

    const title = cleanText(source.title[index]);
    const selectedCallEmail = selectedEmailForCall(
      source.primaryEmail.values[index],
      source.email1.values[index]
    );
    const callEmail = selectedCallEmail.valid ? selectedCallEmail.email : EMAIL_NOT_FOUND_TEXT;
    const linkedIn = cleanText(source.linkedIn[index]);

    // 3.9.2 DATA-INTEGRITY RULE: RAW `Website` is the only authoritative
    // domain source. Company Website Domain and emails are never substitutes.
    const domain = cleanDomain(source.website[index]);
    const diagnosticCompanyDomain = cleanDomain(source.companyWebsiteDomain[index]);
    if (!domain) stats.blankDomainRows += 1;

    const mapped = domain ? lookupDomainMapping(domain, domainMap) : undefined;
    const completeMapping = Boolean(
      mapped && cleanText(mapped.industry) && cleanText(mapped.product) && cleanText(mapped.campaign)
    );
    const mappingStatus = completeMapping ? "MAPPED" : "UNMAPPED";

    if (completeMapping) {
      stats.mappedDomains += 1;
      stats.websiteMappingsSuccessful += 1;
      stats.mappingExactDomain += 1;
    } else {
      stats.unmappedDomains += 1;
      stats.websiteMappingsUnresolved += 1;
    }

    // Mapping-dependent fields stay blank when mapping is unresolved or
    // incomplete. The source person is still allowed through normal approved
    // phone/email/dedupe rules.
    const industry = completeMapping ? cleanText(mapped.industry) : "";
    const product = completeMapping ? cleanText(mapped.product) : "";
    const rowCampaign = completeMapping ? cleanText(mapped.campaign) : "";

    const timezoneResult = resolveCleanerTimezone({
      contactCity: source.contactCity[index],
      contactState: source.contactState[index],
      contactStateAbbr: source.contactStateAbbr[index],
      contactCountry: source.contactCountry[index],
      contactLocation: source.contactLocation[index],
      companyCity: source.companyCity[index],
      companyState: source.companyState[index],
      companyStateAbbr: source.companyStateAbbr[index],
      companyCountry: source.companyCountry[index],
      companyLocation: source.companyLocation[index]
    }, timezoneIndex);

    const timezone = timezoneResult.timezone;
    incrementTimezoneStats(stats, timezoneResult);
    if (!cleanText(timezone)) stats.blankFinalTimezone += 1;
    if (!APPROVED_CLEANER_TIMEZONES.has(timezone)) stats.invalidFinalTimezone += 1;
    if (timezoneResult.defaulted && !cleanText(timezoneResult.fallbackReason || timezoneResult.warning)) {
      stats.timezoneDefaultsMissingReason += 1;
    }
    if (
      timezoneResult.defaulted &&
      timezoneResult.lookupMatchFound &&
      APPROVED_CLEANER_TIMEZONES.has(normalizeApprovedTimezone(timezoneResult.chartValue))
    ) {
      stats.timezoneValidChartMatchDefaultedCst += 1;
    }

    const timezoneTrace = buildTimezoneTrace({
      sourceRowId,
      source,
      index,
      result: timezoneResult
    });

    const contactHasDetailedGeo = hasDetailedContactGeography(source, index);
    const contactCountry = cleanText(source.contactCountry[index]);
    const allowCompanyOutputGeo = !contactHasDetailedGeo && !isExplicitForeignCountry(contactCountry);
    const state = cleanText(source.contactState[index]) || cleanText(source.contactStateAbbr[index]) ||
      (allowCompanyOutputGeo ? (cleanText(source.companyState[index]) || cleanText(source.companyStateAbbr[index])) : "");
    const country = contactCountry || (allowCompanyOutputGeo ? cleanText(source.companyCountry[index]) : "");

    const parsedContactPhone = parseContactPhone(source.contactPhone1[index]);
    const companyPhone = parseCompanyPhone(source.companyPhone1[index]);
    const tag = rowCampaign
      ? [
          settings.client,
          String(settings.yearNumber),
          settings.monthName,
          String(settings.weekNumber),
          rowCampaign
        ].filter(Boolean).join("_")
      : "";

    let callDisposition = "removed/no_usable_phone";
    let emailDisposition = "removed/not_eligible";

    // CALL_DATA: established rule = usable Contact Phone 1 required.
    if (parsedContactPhone.isValid) {
      const callKey = makeCallDedupeKey({
        email: callEmail,
        contactPhone: parsedContactPhone.phone,
        firstName,
        lastName,
        company,
        domain
      });

      if (callDedupe.has(callKey)) {
        stats.callSkippedDuplicate += 1;
        callDisposition = "removed/approved_dedupe";
      } else {
        callDedupe.add(callKey);
        callRows.push([
          settings.runDateSerial,
          company,
          industry,
          firstName,
          lastName,
          callEmail,
          title,
          toE164(parsedContactPhone.phone),
          parsedContactPhone.extension,
          toE164(companyPhone),
          linkedIn,
          domain,
          state,
          country,
          timezone,
          rowCampaign,
          String(settings.weekNumber),
          settings.monthName,
          String(settings.yearNumber),
          settings.specialLeadSet,
          settings.client,
          tag,
          product,
          settings.manufacturingProcess
        ]);
        incrementCallTimezoneStats(stats, timezoneResult);
        timezoneTrace.retained_in_call_data = true;
        callDisposition = mappingStatus === "MAPPED" ? "retained/mapped" : "retained/unmapped";
        if (tag) tags.add(tag);
        if (!selectedCallEmail.valid) stats.missingEmailInCall += 1;
      }
    } else {
      stats.callSkippedNoUsablePhone += 1;
      if (rawPhoneDigits(source.contactPhone1[index]).length >= 7) {
        stats.callSkippedBadPhone += 1;
        callDisposition = "removed/invalid_phone";
      }
    }

    // EMAIL_DATA uses its existing selection + validation + score rules.
    const emailDecision = selectEmailForEmailData(source, index, settings.emailThreshold);
    if (!emailDecision.keep) {
      stats[emailDecision.stat] += 1;
      emailDisposition = `removed/${emailDecision.stat}`;
    } else {
      const emailKey = emailDecision.email.toLowerCase();
      if (emailDedupe.has(emailKey)) {
        stats.emailSkippedDuplicate += 1;
        emailDisposition = "removed/approved_dedupe";
      } else {
        emailDedupe.add(emailKey);
        if (emailDecision.source === "Email 1") stats.email1Chosen += 1;
        else stats.primaryEmailChosen += 1;
        if (emailDecision.keptWithoutScore) stats.primaryKeptWithoutScore += 1;

        emailRows.push([
          company,
          firstName,
          lastName,
          emailDecision.email,
          title,
          domain,
          rowCampaign,
          product
        ]);
        emailDisposition = mappingStatus === "MAPPED" ? "retained/mapped" : "retained/unmapped";
      }
    }

    const retained = callDisposition.startsWith("retained/") || emailDisposition.startsWith("retained/");
    if (retained) stats.rowsRetained += 1;
    else stats.rowsRemovedApprovedRules += 1;
    if (mappingStatus === "UNMAPPED" && retained) stats.unmappedRowsPreserved += 1;

    const finalStatus = classifySourceRowStatus({
      retained,
      mappingStatus,
      callDisposition,
      emailDisposition
    });

    rowAudit.push({
      sourceRowId,
      mappingStatus,
      finalStatus,
      websiteDomain: domain,
      diagnosticCompanyWebsiteDomain: diagnosticCompanyDomain,
      callDisposition,
      emailDisposition,
      retained,
      timezone: timezoneResult,
      timezoneTrace
    });
  }

  if (stats.timezoneDefaultsMissingReason > 0) {
    throw new Error(`Timezone integrity failure: ${stats.timezoneDefaultsMissingReason} CST-defaulted row(s) had no explicit fallback_reason.`);
  }

  if (stats.timezoneValidChartMatchDefaultedCst > 0) {
    throw new Error(`Timezone integrity failure: ${stats.timezoneValidChartMatchDefaultedCst} row(s) had a valid chart match but were defaulted to CST.`);
  }

  if (callRows.length > 0 && stats.callFinalCst === callRows.length && stats.callTimezoneDefaultedCst === callRows.length) {
    // Do not fail merely because every real contact is legitimately CST. Fail
    // only when every CALL_DATA row reached CST through the unresolved fallback,
    // which is the live 3.9.3 failure pattern this release is designed to stop.
    throw new Error(
      `Timezone lookup collapse detected: all ${callRows.length} CALL_DATA rows defaulted to CST. ` +
      `Valid geography must resolve against the InsideJob authority before the CST fallback.`
    );
  }

  if (callRows.length === 0 && emailRows.length === 0) {
    throw new Error(
      "No rows passed the existing phone/email/dedupe eligibility rules. Mapping failure did not delete rows; review source contact eligibility."
    );
  }

  stats.callRows = callRows.length;
  stats.emailRows = emailRows.length;
  stats.uniqueTags = tags.size;
  // Mapping failure is never an approved removal reason in 3.9.2.
  stats.mappingRemovedUnmatched = 0;
  stats.mappingRemovedIncomplete = 0;
  stats.rowsRemovedDueMappingFailure = 0;
  stats.mappingParentDomain = 0;
  stats.mappingEmailExact = 0;
  stats.mappingEmailDomain = 0;
  stats.emailDomainFallbackMappings = 0;
  stats.unexplainedRemovals = rowAudit.filter(item => item.finalStatus === "unexplained_removal").length;
  stats.rowsRemovedApprovedDedupe = rowAudit.filter(item => item.finalStatus === "removed_approved_dedupe").length;
  stats.rowsRemovedOtherExplicitRule = rowAudit.filter(item => item.finalStatus === "removed_other_explicit_rule").length;
  stats.rowsRemovedApprovedRules = stats.rowsRemovedApprovedDedupe + stats.rowsRemovedOtherExplicitRule;

  const firstMappedCallTag = callRows
    .map(row => cleanText(row[CALL_DATA_HEADERS.indexOf("Tags")]))
    .find(Boolean) || "";
  const firstMappedCampaign = firstNonBlankMappingCampaign(domainMap);
  const fileTag = firstMappedCallTag || [
    settings.client,
    String(settings.yearNumber),
    settings.monthName,
    String(settings.weekNumber),
    firstMappedCampaign
  ].filter(Boolean).join("_");

  const qa = buildCleanerQa(stats);

  return {
    headers: [...CALL_DATA_HEADERS],
    callHeaders: [...CALL_DATA_HEADERS],
    emailHeaders: [...EMAIL_DATA_HEADERS],
    callRows,
    emailRows,
    fileTag,
    settings,
    stats,
    qa,
    rowAudit
  };
}

function buildCleanerQa(stats) {
  return {
    inputRows: stats.inputRows,
    rowsRetained: stats.rowsRetained,
    rowsRemovedByApprovedRules: stats.rowsRemovedApprovedRules,
    rowsRemovedApprovedDedupe: stats.rowsRemovedApprovedDedupe,
    rowsRemovedOtherExplicitRule: stats.rowsRemovedOtherExplicitRule,
    rowsRemovedDueMappingFailure: 0,
    websiteMappingsSuccessful: stats.websiteMappingsSuccessful,
    websiteMappingsUnresolved: stats.websiteMappingsUnresolved,
    unmappedRowsPreserved: stats.unmappedRowsPreserved,
    emailDomainFallbackMappings: 0,
    timezoneFromContactCityState: stats.timezoneFromContactCityState,
    timezoneFromContactCity: stats.timezoneFromContactCity,
    timezoneFromContactState: stats.timezoneFromContactState,
    timezoneFromContactLocation: stats.timezoneFromContactLocation,
    timezoneFromCompanyCityState: stats.timezoneFromCompanyCityState,
    timezoneFromCompanyStateLocation: stats.timezoneFromCompanyState + stats.timezoneFromCompanyLocation,
    timezoneDefaultedToCst: stats.timezoneDefaultedCst,
    blankFinalTimezone: stats.blankFinalTimezone,
    invalidFinalTimezone: stats.invalidFinalTimezone,
    cityStateConflicts: stats.cityStateConflicts,
    chartInvalidTimezoneFallbacks: stats.chartInvalidTimezoneFallbacks,
    finalEst: stats.timezoneFinalEst,
    finalCst: stats.timezoneFinalCst,
    finalPst: stats.timezoneFinalPst,
    timezoneDefaultsMissingReason: stats.timezoneDefaultsMissingReason,
    timezoneValidChartMatchDefaultedCst: stats.timezoneValidChartMatchDefaultedCst,
    callDataTimezone: {
      resolvedByContactCityState: stats.callTimezoneFromContactCityState,
      resolvedByContactCity: stats.callTimezoneFromContactCity,
      resolvedByContactState: stats.callTimezoneFromContactState,
      resolvedByContactLocation: stats.callTimezoneFromContactLocation,
      resolvedByCompanyFallback: stats.callTimezoneFromCompanyFallback,
      defaultedToCst: stats.callTimezoneDefaultedCst,
      finalEst: stats.callFinalEst,
      finalCst: stats.callFinalCst,
      finalPst: stats.callFinalPst,
      blank: stats.callBlankFinalTimezone,
      invalid: stats.callInvalidFinalTimezone
    },
    unexplainedRemovals: stats.unexplainedRemovals
  };
}

function classifySourceRowStatus({ retained, mappingStatus, callDisposition, emailDisposition }) {
  if (retained) {
    return mappingStatus === "MAPPED" ? "retained_mapped" : "retained_unmapped";
  }

  const callApproved = isApprovedRemovalDisposition(callDisposition);
  const emailApproved = isApprovedRemovalDisposition(emailDisposition);
  if (!callApproved || !emailApproved) return "unexplained_removal";

  if ([callDisposition, emailDisposition].includes("removed/approved_dedupe")) {
    return "removed_approved_dedupe";
  }
  return "removed_other_explicit_rule";
}

function isApprovedRemovalDisposition(value) {
  const disposition = String(value || "");
  const approved = new Set([
    "removed/no_usable_phone",
    "removed/invalid_phone",
    "removed/approved_dedupe",
    "removed/emailSkippedNoEmail",
    "removed/emailSkippedValidation",
    "removed/emailSkippedScore",
    "removed/emailSkippedThreshold",
    "removed/emailSkippedInvalid",
    "removed/emailSkippedNoValidatedEmail",
    "removed/emailSkippedPrimaryInvalid",
    "removed/emailSkippedEmail1Invalid",
    "removed/emailSkippedLowScore",
    "removed/emailSkippedNoQualifyingEmail"
  ]);
  // Email-selection stats have historically used several explicit names. Keep
  // them explainable without treating an arbitrary future `removed/*` reason
  // as automatically approved.
  if (approved.has(disposition)) return true;
  return /^removed\/emailSkipped[A-Za-z0-9_]+$/.test(disposition);
}

function incrementTimezoneStats(stats, result) {
  if (result.timezone === "EST") stats.timezoneFinalEst += 1;
  else if (result.timezone === "CST") stats.timezoneFinalCst += 1;
  else if (result.timezone === "PST") stats.timezoneFinalPst += 1;

  const key = {
    contact_city_state: "timezoneFromContactCityState",
    contact_city: "timezoneFromContactCity",
    contact_state: "timezoneFromContactState",
    contact_location: "timezoneFromContactLocation",
    company_city_state: "timezoneFromCompanyCityState",
    company_state: "timezoneFromCompanyState",
    company_location: "timezoneFromCompanyLocation",
    default_cst: "timezoneDefaultedCst"
  }[result.source] || "timezoneDefaultedCst";
  stats[key] += 1;
  if (result.warning === "city_state_conflict") stats.cityStateConflicts += 1;
  if (result.chartInvalid) stats.chartInvalidTimezoneFallbacks += 1;

  // Legacy compatibility metrics.
  if (["contact_city_state", "contact_city", "contact_location", "company_city_state", "company_location"].includes(result.source)) {
    stats.timezoneFromExternalCity += 1;
  } else if (["contact_state", "company_state"].includes(result.source)) {
    stats.timezoneFromExternalState += 1;
    stats.timezoneFromState += 1;
  } else {
    stats.timezoneUnresolved += 1;
  }
}

function incrementCallTimezoneStats(stats, result) {
  if (result.timezone === "EST") stats.callFinalEst += 1;
  else if (result.timezone === "CST") stats.callFinalCst += 1;
  else if (result.timezone === "PST") stats.callFinalPst += 1;
  else if (!cleanText(result.timezone)) stats.callBlankFinalTimezone += 1;
  else stats.callInvalidFinalTimezone += 1;

  const key = {
    contact_city_state: "callTimezoneFromContactCityState",
    contact_city: "callTimezoneFromContactCity",
    contact_state: "callTimezoneFromContactState",
    contact_location: "callTimezoneFromContactLocation",
    default_cst: "callTimezoneDefaultedCst"
  }[result.source];

  if (key) stats[key] += 1;
  else if (["company_city_state", "company_state", "company_location"].includes(result.source)) {
    stats.callTimezoneFromCompanyFallback += 1;
  }
}

function buildTimezoneTrace({ sourceRowId, source, index, result }) {
  return {
    source_row_id: sourceRowId,
    contact_city: cleanText(source.contactCity[index]),
    contact_state: cleanText(source.contactState[index]),
    contact_state_abbr: cleanText(source.contactStateAbbr[index]),
    contact_location: cleanText(source.contactLocation[index]),
    company_city: cleanText(source.companyCity[index]),
    company_state: cleanText(source.companyState[index]),
    company_state_abbr: cleanText(source.companyStateAbbr[index]),
    company_location: cleanText(source.companyLocation[index]),
    normalized_city: cleanText(result.normalizedCity),
    normalized_state: cleanText(result.normalizedState),
    lookup_level_attempted: cleanText(result.lookupLevelAttempted || result.source),
    lookup_key: cleanText(result.lookupKey),
    lookup_match_found: Boolean(result.lookupMatchFound),
    chart_value: cleanText(result.chartValue),
    final_timezone: cleanText(result.timezone),
    fallback_reason: cleanText(result.fallbackReason || (result.defaulted ? result.warning : "")),
    retained_in_call_data: false
  };
}

function hasDetailedContactGeography(source, index) {
  return Boolean(
    cleanText(source.contactCity[index]) ||
    cleanText(source.contactState[index]) ||
    cleanText(source.contactStateAbbr[index]) ||
    cleanText(source.contactLocation[index])
  );
}

function isExplicitForeignCountry(value) {
  const country = normalize(value);
  if (!country) return false;
  return !["united states", "usa", "us", "u s", "united states of america"].includes(country);
}

export function readSettings(rows, now = new Date(), runSettings = {}) {
  const values = Array.isArray(rows) ? rows : [];

  // Explicit run inputs are authoritative. RUN_SETTINGS is retained only as a
  // compatibility fallback for Special Lead Set and direct engine use.
  const client = cleanText(runSettings.client || getSettingText(values, "Client"));
  const manufacturingProcess = cleanText(
    runSettings.manufacturingProcess ||
    runSettings.process ||
    getSettingText(values, "Manufacturing Process")
  );

  const emailPercentageRaw =
    runSettings.emailPercentage ??
    runSettings.emailThreshold ??
    getSettingValueAny(values, [
      "Email Percentage",
      "Email Accuracy",
      "Minimum Email Percentage",
      "Minimum Email Accuracy"
    ]);

  const specialLeadSet = cleanText(
    runSettings.specialLeadSet ?? getSettingText(values, "Special Lead Set")
  );

  // Date is always today's business date in Central Time at the moment the
  // cleaner runs. We intentionally do not read Run Date Formula anymore.
  const runDate = dateOnlyInTimeZone(now instanceof Date ? now : new Date(), CT_TIME_ZONE);
  const emailThreshold = normalizePercentValue(emailPercentageRaw);

  return {
    client,
    manufacturingProcess,
    emailPercentageRaw,
    emailThreshold,
    emailThresholdPercent: Math.round(emailThreshold * 10000) / 100,
    specialLeadSet,
    runDate,
    runDateSerial: toExcelSerial(runDate),
    runDateText: formatUsDate(runDate),
    dateTimeZone: CT_TIME_ZONE,
    weekNumber: weekOfMonth(runDate),
    monthName: monthLongName(runDate),
    yearNumber: runDate.getUTCFullYear()
  };
}

export function cleanDomain(value) {
  let domain = cleanText(value).toLowerCase();
  if (!domain) return "";

  domain = domain.replace(/^mailto:/i, "");
  domain = domain.replace(/^https?:\/\//i, "");
  domain = domain.replace(/^www\./i, "");
  domain = domain.split(/[\/?#]/)[0].trim();
  domain = domain.replace(/:\d+$/, "");
  domain = domain.replace(/^@/, "");
  domain = domain.replace(/\.$/, "");
  if (domain.startsWith("www.")) domain = domain.slice(4);

  return domain;
}

export function selectedEmail(primaryEmailRaw, email1Raw) {
  return selectedEmailForCall(primaryEmailRaw, email1Raw);
}

export function parseContactPhone(value) {
  let digits = rawPhoneDigits(value);

  if (!digits) {
    return { phone: "", extension: "", isValid: false };
  }

  while (digits.length > 10 && digits.charAt(0) === "1") {
    digits = digits.slice(1);
  }

  const phone = digits.slice(0, 10);
  const extension = digits.length > 10 ? digits.slice(10, 15) : "";

  if (phone.length !== 10 || phone.startsWith("0") || phone.startsWith("1")) {
    return { phone: "", extension: "", isValid: false };
  }

  return { phone, extension, isValid: true };
}

export function resolveTimezoneFromState(stateRaw, rawTimezone = "") {
  // Backward-compatible helper. 3.9.2 no longer treats hardcoded state rules
  // or RAW timezone columns as authoritative. Without the chart, safest output
  // is always the approved CST default.
  return {
    timezone: "CST",
    source: "default_cst",
    normalizedCity: "",
    normalizedState: canonicalStateName(stateRaw),
    matchedChartRow: "",
    warning: cleanText(stateRaw) ? "timezone_chart_required" : "missing_location",
    defaulted: true,
    chartInvalid: false
  };
}

export function readTimezoneMap(rows) {
  const result = {
    byCityState: new Map(),
    byCity: new Map(),
    byState: new Map(),
    invalidRows: 0,
    rowCount: 0
  };
  if (!Array.isArray(rows) || rows.length < 2) return result;

  const headerMap = makeHeaderMap(rows[0]);
  const cityIdx = firstHeaderIndex(headerMap, ["City"], -1);
  const stateIdx = firstHeaderIndex(headerMap, ["State"], -1);
  const timezoneIdx = firstHeaderIndex(headerMap, ["Time Zone", "Timezone", "Time zone"], -1);
  if (cityIdx < 0 || stateIdx < 0 || timezoneIdx < 0) return result;

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = Array.isArray(rows[rowIndex]) ? rows[rowIndex] : [];
    const rawCity = cleanText(row[cityIdx]);
    const rawState = cleanText(row[stateIdx]);
    if (!rawCity && !rawState) continue;

    const city = normalizeLocationName(rawCity);
    const state = normalizeState(rawState);
    const timezone = normalizeApprovedTimezone(row[timezoneIdx]);
    const item = {
      rowIndex: rowIndex + 1,
      city,
      state,
      rawCity,
      rawState,
      rawTimezone: cleanText(row[timezoneIdx]),
      timezone,
      valid: Boolean(timezone),
      matchedChartRow: `${rowIndex + 1}: ${rawCity || "(blank)"}, ${rawState || "(blank)"} -> ${cleanText(row[timezoneIdx]) || "(blank)"}`
    };
    result.rowCount += 1;
    if (!item.valid) result.invalidRows += 1;

    if (city && state) appendMapList(result.byCityState, `${city}|${state}`, item);
    if (city) appendMapList(result.byCity, city, item);

    // The InsideJob chart represents state-level rows as City=State for the
    // first state entries. Blank/*/all/statewide are also accepted as explicit
    // state-level rows if the chart later uses them.
    const stateCity = normalizeLocationName(canonicalStateName(rawState));
    if (state && (!city || city === stateCity || ["*", "all", "statewide"].includes(city))) {
      appendMapList(result.byState, state, item);
    }
  }

  return result;
}

export function resolveCleanerTimezone(row = {}, timezoneIndex = null) {
  const index = timezoneIndex || readTimezoneMap([]);
  const contactCity = normalizeLocationName(row.contactCity);
  const contactState = normalizeState(row.contactState || row.contactStateAbbr);
  const contactCountry = cleanText(row.contactCountry);
  const contactLocation = cleanText(row.contactLocation);

  // LEVEL 1: structured contact City + State.
  if (contactCity && contactState) {
    const exact = exactChartMatch(index.byCityState, `${contactCity}|${contactState}`);
    if (exact.valid) return timezoneResult(exact.item, "contact_city_state", contactCity, contactState);
    if (exact.invalid) return defaultTimezone(contactCity, contactState, "invalid_chart_timezone", true, exact.item);

    // Explicit city/state pair did not exist in the chart. Preserve the state
    // as safer evidence and use the chart's explicit state-level row.
    const stateMatch = exactChartMatch(index.byState, contactState);
    if (stateMatch.valid) {
      return timezoneResult(stateMatch.item, "contact_state", contactCity, contactState, "city_state_conflict");
    }
    if (stateMatch.invalid) return defaultTimezone(contactCity, contactState, "city_state_conflict", true, stateMatch.item);
    return defaultTimezone(contactCity, contactState, "city_state_conflict");
  }

  // LEVEL 2: structured contact City only, only if unambiguous across chart.
  if (contactCity && !contactState) {
    const cityMatch = unambiguousCityMatch(index.byCity, contactCity);
    if (cityMatch.valid) return timezoneResult(cityMatch.item, "contact_city", contactCity, cityMatch.item.state);
    if (cityMatch.invalid) return defaultTimezone(contactCity, "", "invalid_chart_timezone", true, cityMatch.item);

    // Contact city is explicit geography. If it is ambiguous or missing from
    // the authoritative chart, company HQ is NOT an allowed substitute.
    return defaultTimezone(
      contactCity,
      "",
      cityMatch.ambiguous ? "ambiguous_contact_city" : "unmapped_contact_city"
    );
  }

  // LEVEL 3: structured contact State.
  if (contactState) {
    const stateMatch = exactChartMatch(index.byState, contactState);
    if (stateMatch.valid) return timezoneResult(stateMatch.item, "contact_state", contactCity, contactState);
    if (stateMatch.invalid) return defaultTimezone(contactCity, contactState, "invalid_chart_timezone", true, stateMatch.item);
    return defaultTimezone(contactCity, contactState, "unmapped_contact_state");
  }

  // LEVEL 4: free-text Contact Location only when structured city/state are absent.
  if (!contactCity && !contactState && contactLocation) {
    const parsed = parseLocationCityState(contactLocation);
    if (parsed.city && parsed.state) {
      const exact = exactChartMatch(index.byCityState, `${parsed.city}|${parsed.state}`);
      if (exact.valid) return timezoneResult(exact.item, "contact_location", parsed.city, parsed.state);
      if (exact.invalid) return defaultTimezone(parsed.city, parsed.state, "invalid_chart_timezone", true, exact.item);
      const stateMatch = exactChartMatch(index.byState, parsed.state);
      if (stateMatch.valid) return timezoneResult(stateMatch.item, "contact_location", parsed.city, parsed.state, "contact_location_city_state_mismatch");
      if (stateMatch.invalid) return defaultTimezone(parsed.city, parsed.state, "invalid_chart_timezone", true, stateMatch.item);
    }
    // Explicit contact location exists but is unsupported/unparseable: do not
    // fall through to company HQ.
    return defaultTimezone(parsed.city || contactCity, parsed.state || contactState, "unresolved_explicit_contact_location");
  }

  // An explicit foreign contact country is meaningful geography even without
  // city/state. Never pretend this person is at U.S. company headquarters.
  if (isExplicitForeignCountry(contactCountry)) {
    return defaultTimezone(contactCity, contactState, "explicit_foreign_contact_location");
  }

  // LEVEL 5: Company geography only when detailed contact geography is absent.
  const companyCity = normalizeLocationName(row.companyCity);
  const companyState = normalizeState(row.companyState || row.companyStateAbbr);
  const companyLocation = cleanText(row.companyLocation);

  if (companyCity && companyState) {
    const exact = exactChartMatch(index.byCityState, `${companyCity}|${companyState}`);
    if (exact.valid) return timezoneResult(exact.item, "company_city_state", companyCity, companyState);
    if (exact.invalid) return defaultTimezone(companyCity, companyState, "invalid_chart_timezone", true, exact.item);
    const stateMatch = exactChartMatch(index.byState, companyState);
    if (stateMatch.valid) return timezoneResult(stateMatch.item, "company_state", companyCity, companyState, "company_city_state_mismatch");
    if (stateMatch.invalid) return defaultTimezone(companyCity, companyState, "invalid_chart_timezone", true, stateMatch.item);
  }

  if (companyState) {
    const stateMatch = exactChartMatch(index.byState, companyState);
    if (stateMatch.valid) return timezoneResult(stateMatch.item, "company_state", companyCity, companyState);
    if (stateMatch.invalid) return defaultTimezone(companyCity, companyState, "invalid_chart_timezone", true, stateMatch.item);
  }

  if (!companyCity && !companyState && companyLocation) {
    const parsed = parseLocationCityState(companyLocation);
    if (parsed.city && parsed.state) {
      const exact = exactChartMatch(index.byCityState, `${parsed.city}|${parsed.state}`);
      if (exact.valid) return timezoneResult(exact.item, "company_location", parsed.city, parsed.state);
      if (exact.invalid) return defaultTimezone(parsed.city, parsed.state, "invalid_chart_timezone", true, exact.item);
      const stateMatch = exactChartMatch(index.byState, parsed.state);
      if (stateMatch.valid) return timezoneResult(stateMatch.item, "company_location", parsed.city, parsed.state, "company_location_city_state_mismatch");
      if (stateMatch.invalid) return defaultTimezone(parsed.city, parsed.state, "invalid_chart_timezone", true, stateMatch.item);
    }
  }

  // LEVEL 6: mandatory CST default.
  return defaultTimezone(companyCity, companyState, "no_valid_timezone_mapping");
}

// Backward-compatible wrapper used by older tests/callers. RAW timezone is
// intentionally ignored in 3.9.2.
export function resolveTimezone({ cityRaw = "", stateRaw = "", rawTimezone = "", timezoneMap = null } = {}) {
  return resolveCleanerTimezone({ contactCity: cityRaw, contactState: stateRaw }, timezoneMap);
}

function exactChartMatch(map, key) {
  const rows = map?.get(key) || [];
  if (!rows.length) return { valid: false, invalid: false, ambiguous: false, item: null };
  const valid = rows.filter(item => item.valid);
  const zones = [...new Set(valid.map(item => item.timezone))];
  if (zones.length === 1) return { valid: true, invalid: false, ambiguous: false, item: valid[0] };
  if (zones.length > 1) return { valid: false, invalid: false, ambiguous: true, item: valid[0] };
  return { valid: false, invalid: true, ambiguous: false, item: rows[0] };
}

function unambiguousCityMatch(map, city) {
  const rows = map?.get(city) || [];
  if (!rows.length) return { valid: false, invalid: false, ambiguous: false, item: null };
  const valid = rows.filter(item => item.valid);
  const keys = [...new Set(valid.map(item => `${item.state}|${item.timezone}`))];
  if (keys.length === 1) return { valid: true, invalid: false, ambiguous: false, item: valid[0] };
  if (valid.length === 0) return { valid: false, invalid: true, ambiguous: false, item: rows[0] };
  return { valid: false, invalid: false, ambiguous: true, item: valid[0] };
}

function timezoneResult(item, source, city, state, warning = null) {
  const timezone = item?.timezone;
  if (!APPROVED_CLEANER_TIMEZONES.has(timezone)) {
    return defaultTimezone(city, state, warning || "invalid_chart_timezone", true, item);
  }
  const normalizedCity = canonicalDisplayCity(city);
  const normalizedState = canonicalStateName(state);
  return {
    timezone,
    source,
    normalizedCity,
    normalizedState,
    matchedChartRow: item?.matchedChartRow || "",
    lookupLevelAttempted: source,
    lookupKey: buildLookupKey(source, normalizedCity, normalizedState),
    lookupMatchFound: true,
    chartValue: cleanText(item?.rawTimezone || timezone).toUpperCase(),
    fallbackReason: "",
    warning,
    defaulted: false,
    chartInvalid: false
  };
}

function defaultTimezone(city = "", state = "", warning = "unresolved_timezone", chartInvalid = false, item = null) {
  const normalizedCity = canonicalDisplayCity(city);
  const normalizedState = canonicalStateName(state);
  return {
    timezone: "CST",
    source: "default_cst",
    normalizedCity,
    normalizedState,
    matchedChartRow: item?.matchedChartRow || "",
    lookupLevelAttempted: "default_cst",
    lookupKey: buildLookupKey("default_cst", normalizedCity, normalizedState),
    lookupMatchFound: false,
    chartValue: cleanText(item?.rawTimezone).toUpperCase(),
    fallbackReason: cleanText(warning) || "unresolved_timezone",
    warning: cleanText(warning) || "unresolved_timezone",
    defaulted: true,
    chartInvalid: Boolean(chartInvalid)
  };
}

function buildLookupKey(source, city, state) {
  const normalizedCity = normalizeLocationName(city);
  const normalizedState = normalizeState(state);
  if (["contact_state", "company_state"].includes(source)) return normalizedState;
  if (normalizedCity && normalizedState) return `${normalizedCity}|${normalizedState}`;
  return normalizedCity || normalizedState || "";
}

function appendMapList(map, key, value) {
  if (!key) return;
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function normalizeApprovedTimezone(value) {
  const raw = cleanText(value).toUpperCase();
  return APPROVED_CLEANER_TIMEZONES.has(raw) ? raw : "";
}

function normalizeLocationName(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[’‘]/g, "'")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[.]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function parseLocationCityState(value) {
  const text = cleanText(value);
  if (!text) return { city: "", state: "" };
  const parts = text.split(",").map(part => part.trim()).filter(Boolean);
  if (parts.length < 2) return { city: "", state: "" };
  const city = normalizeLocationName(parts[0]);
  const stateToken = parts[1].replace(/\b\d{5}(?:-\d{4})?\b/g, " ").trim();
  const state = normalizeState(stateToken);
  if (!city || !isKnownState(state)) return { city: "", state: "" };
  return { city, state };
}

function isKnownState(value) {
  const state = normalizeState(value);
  if (!state) return false;
  return Object.values(STATE_CANONICAL).includes(state);
}

function canonicalStateName(value) {
  const state = normalizeState(value);
  if (!state) return "";
  return state.replace(/\b\w/g, char => char.toUpperCase());
}

function canonicalDisplayCity(value) {
  const city = normalizeLocationName(value);
  if (!city) return "";
  return city.replace(/\b\w/g, char => char.toUpperCase());
}

function buildSourceColumns(rows, headerMap, headerRow) {
  return {
    companyClean: readBestMatchingColumn(rows, headerMap, ["Company Name - Cleaned"]),
    company: readBestMatchingColumn(rows, headerMap, ["Company Name", "CompanyName", "Company"]),
    contactFullName: readBestMatchingColumn(rows, headerMap, CONTACT_FULL_NAME_ALIASES),
    firstName: readBestMatchingColumn(rows, headerMap, FIRST_NAME_ALIASES),
    lastName: readBestMatchingColumn(rows, headerMap, LAST_NAME_ALIASES),
    title: readBestMatchingColumn(rows, headerMap, ["Title", "Job Title", "Contact Title", "Position"]),
    primaryEmail: readBestMatchingColumnInfo(rows, headerMap, headerRow, PRIMARY_EMAIL_ALIASES),
    email1: readBestMatchingColumnInfo(rows, headerMap, headerRow, EMAIL_1_ALIASES),
    email1Validation: readBestMatchingColumnInfo(rows, headerMap, headerRow, EMAIL_1_VALIDATION_ALIASES),
    email1Score: readBestMatchingColumnInfo(rows, headerMap, headerRow, EMAIL_1_SCORE_ALIASES),
    primaryEmailValidation: readBestMatchingColumnInfo(rows, headerMap, headerRow, PRIMARY_EMAIL_VALIDATION_ALIASES),
    primaryEmailScore: readBestMatchingColumnInfo(rows, headerMap, headerRow, PRIMARY_EMAIL_SCORE_ALIASES),
    linkedIn: readBestMatchingColumn(rows, headerMap, [
      "Contact LI Profile URL", "LinkedIn URL", "Contact LinkedIn URL", "Linkedin URL", "LinkedIn"
    ]),
    // DOMAIN AUTHORITY: exact RAW Website column only.
    website: readBestMatchingColumn(rows, headerMap, ["Website"]),
    companyWebsiteDomain: readBestMatchingColumn(rows, headerMap, ["Company Website Domain"]),
    contactCity: readBestMatchingColumn(rows, headerMap, ["Contact City", "Contact Location - City"]),
    contactState: readBestMatchingColumn(rows, headerMap, ["Contact State", "Contact Location - State"]),
    contactStateAbbr: readBestMatchingColumn(rows, headerMap, ["Contact State Abbr", "Contact Location - State Abbreviation"]),
    contactCountry: readBestMatchingColumn(rows, headerMap, ["Contact Country", "Contact Location - Country"]),
    contactLocation: readBestMatchingColumn(rows, headerMap, ["Contact Location"]),
    companyCity: readBestMatchingColumn(rows, headerMap, ["Company City"]),
    companyState: readBestMatchingColumn(rows, headerMap, ["Company State"]),
    companyStateAbbr: readBestMatchingColumn(rows, headerMap, ["Company State Abbr"]),
    companyCountry: readBestMatchingColumn(rows, headerMap, ["Company Country"]),
    companyLocation: readBestMatchingColumn(rows, headerMap, ["Company Location"]),
    contactPhone1: readBestMatchingColumn(rows, headerMap, CONTACT_PHONE_1_ALIASES),
    companyPhone1: readBestMatchingColumn(rows, headerMap, [
      "Company Phone 1", "CompanyPhone1", "Company Phone1", "CompanyPhone 1"
    ])
  };
}

function readDomainMap(rows) {
  const result = { byDomain: new Map() };
  if (!Array.isArray(rows) || rows.length < 2) return result;

  const headerMap = makeHeaderMap(rows[0]);
  const domainIdx = firstHeaderIndex(headerMap, [
    "Domain", "Website", "Company Domain", "Company Website", "Company Website Domain"
  ], -1);
  const industryIdx = firstHeaderIndex(headerMap, ["Industry"], -1);
  const productIdx = firstHeaderIndex(headerMap, [
    "Product", "Products", "What they make", "What They Make", "What they Make", "What they make / Product", "What they make/Product"
  ], -1);
  const campaignIdx = firstHeaderIndex(headerMap, ["Campaign", "Campaigns", "Campaign Name", "CampaignName"], -1);

  if (domainIdx < 0) throw new Error("AI Domain Mapping is missing Domain/Website. Email cannot be used as a Cleaner mapping key.");
  if (industryIdx < 0) throw new Error("AI Domain Mapping is missing Industry.");
  if (productIdx < 0) throw new Error("AI Domain Mapping is missing Product/Products/What they make.");
  if (campaignIdx < 0) throw new Error("AI Domain Mapping is missing Campaign.");

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = Array.isArray(rows[rowIndex]) ? rows[rowIndex] : [];
    const domain = cleanDomain(row[domainIdx]);
    if (!domain) continue;
    const entry = {
      industry: cleanText(row[industryIdx]),
      product: cleanText(row[productIdx]),
      campaign: cleanText(row[campaignIdx])
    };
    result.byDomain.set(domain, mergeMappingEntry(result.byDomain.get(domain), entry));
  }

  return result;
}

function lookupDomainMapping(domain, mapping) {
  const key = cleanDomain(domain);
  return key ? mapping?.byDomain?.get(key) : undefined;
}

function mergeMappingEntry(current, incoming) {
  const existing = current || { industry: "", product: "", campaign: "" };
  return {
    industry: cleanText(incoming?.industry) || existing.industry,
    product: cleanText(incoming?.product) || existing.product,
    campaign: cleanText(incoming?.campaign) || existing.campaign
  };
}

function firstNonBlankMappingCampaign(domainMap) {
  for (const value of domainMap?.byDomain?.values?.() || []) {
    const campaign = cleanText(value?.campaign || "");
    if (campaign) return campaign;
  }
  return "";
}

function selectEmailForEmailData(source, index, threshold) {
  const email1Raw = cleanText(source.email1.values[index]);
  const primaryRaw = cleanText(source.primaryEmail.values[index]);

  let email = "";
  let validation = "";
  let scoreRaw = "";
  let scoreColumnFound = false;
  let sourceName = "";

  // Established Email_Data V2 rule: Email 1 has priority when populated.
  // Primary Email is considered only when Email 1 is blank.
  if (email1Raw) {
    email = cleanEmail(email1Raw);
    validation = source.email1Validation.values[index];
    scoreRaw = source.email1Score.values[index];
    scoreColumnFound = source.email1Score.found;
    sourceName = "Email 1";
  } else if (primaryRaw) {
    email = cleanEmail(primaryRaw);
    validation = source.primaryEmailValidation.values[index];
    scoreRaw = source.primaryEmailScore.values[index];
    scoreColumnFound = source.primaryEmailScore.found;
    sourceName = "Primary Email";
  } else {
    return { keep: false, stat: "emailSkippedNoEmail" };
  }

  if (!looksLikeEmail(email)) {
    return { keep: false, stat: "emailSkippedBadEmailFormat" };
  }

  if (isInvalidValidation(validation)) {
    return { keep: false, stat: "emailSkippedInvalidValidation" };
  }

  const hasScoreValue = cleanText(scoreRaw) !== "";
  const scoreIsRequired = sourceName === "Email 1" || scoreColumnFound || hasScoreValue;
  let keptWithoutScore = false;

  if (scoreIsRequired) {
    const score = normalizePercentValue(scoreRaw);
    if (score <= 0) {
      return { keep: false, stat: "emailSkippedMissingOrZeroScore" };
    }

    const below = INCLUDE_EQUAL_TO_EMAIL_THRESHOLD ? score < threshold : score <= threshold;
    if (below) {
      return { keep: false, stat: "emailSkippedBelowThreshold" };
    }
  } else if (sourceName === "Primary Email" && KEEP_PRIMARY_EMAIL_WHEN_SCORE_MISSING) {
    keptWithoutScore = true;
  } else {
    return { keep: false, stat: "emailSkippedMissingOrZeroScore" };
  }

  return {
    keep: true,
    email,
    source: sourceName,
    keptWithoutScore
  };
}

function selectedEmailForCall(primaryEmailRaw, email1Raw) {
  const primaryEmail = cleanEmail(primaryEmailRaw);
  if (looksLikeEmail(primaryEmail)) {
    return { email: primaryEmail, valid: true, source: "Primary Email" };
  }

  const email1 = cleanEmail(email1Raw);
  if (looksLikeEmail(email1)) {
    return { email: email1, valid: true, source: "Email 1" };
  }

  return { email: "", valid: false, source: "" };
}

function normalizePercentValue(value) {
  if (value === null || value === undefined || cleanText(value) === "") return 0;

  let numberValue;
  let containsPercentSign = false;

  if (typeof value === "number") {
    numberValue = value;
  } else {
    const text = String(value).trim();
    containsPercentSign = text.includes("%");
    numberValue = Number(text.replace(/%/g, "").replace(/,/g, "").trim());
  }

  if (!Number.isFinite(numberValue) || numberValue < 0) return -1;
  if (containsPercentSign) return numberValue / 100;
  if (numberValue > 1) return numberValue / 100;
  return numberValue;
}

function isInvalidValidation(value) {
  const status = normalize(value);
  return status === "invalid" || status.startsWith("invalid ") || status.startsWith("invalid-");
}

function normalizeTimezone(value) {
  return normalizeApprovedTimezone(value);
}

function normalizeState(value) {
  const normalized = normalize(value)
    .replace(/[.]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return STATE_CANONICAL[normalized] || normalized;
}

function makeCallDedupeKey({ email, contactPhone, firstName, lastName, company, domain }) {
  const cleanEmailValue = cleanEmail(email);
  if (looksLikeEmail(cleanEmailValue) && cleanEmailValue !== EMAIL_NOT_FOUND_TEXT) {
    return `email|${cleanEmailValue}`;
  }

  return [
    "phone",
    contactPhone,
    normalize(`${firstName} ${lastName}`),
    normalize(company) || normalize(domain)
  ].join("|");
}

function makeHeaderMap(headerRow) {
  const map = new Map();
  for (let index = 0; index < headerRow.length; index += 1) {
    const key = normalize(headerRow[index]);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(index);
  }
  return map;
}

function headerIndexes(headerMap, aliases) {
  const indexes = [];
  for (const alias of aliases) {
    const hits = headerMap.get(normalize(alias));
    if (!hits) continue;
    for (const hit of hits) {
      if (!indexes.includes(hit)) indexes.push(hit);
    }
  }
  return indexes;
}

function firstHeaderIndex(headerMap, aliases, fallback) {
  const indexes = headerIndexes(headerMap, aliases);
  return indexes.length ? indexes[0] : fallback;
}

function hasHeader(headerMap, aliases) {
  return headerIndexes(headerMap, aliases).length > 0;
}

function readBestMatchingColumn(rows, headerMap, aliases) {
  return readBestMatchingColumnInfo(rows, headerMap, [], aliases).values;
}

function readBestMatchingColumnInfo(rows, headerMap, headerRow, aliases) {
  const indexes = headerIndexes(headerMap, aliases);
  if (!indexes.length) {
    return {
      values: Array.from({ length: rows.length }, () => ""),
      found: false,
      index: -1,
      header: ""
    };
  }

  let bestValues = [];
  let bestScore = -1;
  let bestIndex = indexes[0];

  for (const index of indexes) {
    const values = rows.map(row => cleanText(Array.isArray(row) ? row[index] : ""));
    const score = values.filter(Boolean).length;
    if (score > bestScore) {
      bestScore = score;
      bestValues = values;
      bestIndex = index;
    }
  }

  return {
    values: bestValues,
    found: true,
    index: bestIndex,
    header: cleanText(headerRow?.[bestIndex] ?? "")
  };
}

function parseFullName(value) {
  let fullName = cleanText(value);
  if (!fullName) return { firstName: "", lastName: "" };

  fullName = fullName.replace(/\s+/g, " ").replace(/,/g, "").trim();
  const parts = fullName.split(" ").filter(Boolean);
  if (!parts.length) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };

  return {
    firstName: parts[0],
    lastName: parts[parts.length - 1]
  };
}

function parseCompanyPhone(value) {
  let digits = rawPhoneDigits(value);
  while (digits.length > 10 && digits.charAt(0) === "1") {
    digits = digits.slice(1);
  }

  const phone = digits.slice(0, 10);
  if (phone.length !== 10 || phone.startsWith("0") || phone.startsWith("1")) return "";
  return phone;
}

function toE164(phone) {
  const digits = rawPhoneDigits(phone);
  if (digits.length !== 10 || digits.startsWith("0") || digits.startsWith("1")) return "";
  return `+1${digits}`;
}

function rawPhoneDigits(value) {
  return cleanText(value).replace(/\D/g, "");
}

function cleanEmail(value) {
  let emailText = cleanText(value)
    .toLowerCase()
    .replace(/^mailto:/i, "")
    .trim();

  const openingBracket = emailText.indexOf("<");
  const closingBracket = emailText.indexOf(">");
  if (openingBracket >= 0 && closingBracket > openingBracket) {
    emailText = emailText.substring(openingBracket + 1, closingBracket).trim();
  }

  const match = emailText.match(/[^\s<>,;]+@[^\s<>,;]+\.[^\s<>,;]+/);
  if (match?.[0]) {
    return match[0].replace(/[)>.,;]+$/g, "").trim();
  }

  return emailText.split(/[;,\s]+/)[0].trim();
}

function looksLikeEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function getSettingValue(values, label) {
  const key = normalize(label);
  for (const row of values) {
    if (normalize(row?.[0]) === key) return row?.[1] ?? "";
  }
  return "";
}

function getSettingValueAny(values, labels) {
  for (const label of labels) {
    const value = getSettingValue(values, label);
    if (cleanText(value) !== "") return value;
  }
  return "";
}

function getSettingText(values, label) {
  return cleanText(getSettingValue(values, label));
}

function dateOnlyInTimeZone(date, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);

    const byType = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return new Date(Date.UTC(
      Number(byType.year),
      Number(byType.month) - 1,
      Number(byType.day)
    ));
  } catch {
    return new Date(Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate()
    ));
  }
}

function toExcelSerial(date) {
  const base = Date.UTC(1899, 11, 30);
  return Math.floor((Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  ) - base) / 86400000);
}

function weekNumSunday(date) {
  const year = date.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const dateOnly = new Date(Date.UTC(year, date.getUTCMonth(), date.getUTCDate()));
  const daysSinceJan1 = Math.floor((dateOnly.getTime() - jan1.getTime()) / 86400000);
  return Math.floor((daysSinceJan1 + jan1.getUTCDay()) / 7) + 1;
}

function weekOfMonth(date) {
  const firstDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  return weekNumSunday(date) - weekNumSunday(firstDay) + 1;
}

function monthLongName(date) {
  return [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ][date.getUTCMonth()];
}

function formatUsDate(date) {
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`;
}

function rowHasData(row) {
  return Array.isArray(row) && row.some(value => cleanText(value) !== "");
}

function validateRows(rows, label) {
  if (!Array.isArray(rows) || !rows.length || !Array.isArray(rows[0])) {
    throw new Error(`${label} is empty or could not be read as tabular data.`);
  }
}

function normalize(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function cleanText(value) {
  return String(value ?? "").trim();
}
