export const TEST_ENV = Object.freeze({
  CHUCK_AI_ENABLED: 'false',
  CHUCK_DEFAULT_TIMEZONE: 'America/Chicago',
  SLACK_BOT_TOKEN: 'xoxb-test',
  SLACK_BOT_USER_ID: 'UCHUCK'
});

export function context(text, extra = {}) {
  return {
    text,
    rawText: text,
    canonicalHumanText: text,
    activeInstruction: text,
    sanitizedRawText: text,
    actorId: 'UTEST',
    userId: 'UTEST',
    channelId: 'DTEST3916',
    teamId: 'TTEST',
    messageTs: extra.messageTs || '3916.0001',
    env: { ...TEST_ENV, ...(extra.env || {}) },
    ...extra
  };
}

export function build3916BaseSnapshot() {
  const sdrNames = [
    'Ojas Singh',
    'Somnath Ramchandra Patil',
    'Sunil Gupta',
    'Harshvardhan Sunil Jadhav',
    'Jeetender Kumar',
    'Pratyusha Chakraborty',
    'Abhishek Jadhav',
    'Karan H',
    'Karan Phukan'
  ];
  const accounts = [
    'Sigma', 'Bremer', 'Phillips Precision', 'Corey Associates', 'Dura Mold',
    'EnerG Linkage', 'IPC Foundry', 'Vikings Tool & Engg', 'Machinetek', 'TTE',
    'E&M', 'Thompson Investment Casting', 'Zero Account'
  ];
  const people = sdrNames.map((sdrName, i) => ({ memberId: `USDR${i + 1}`, sdrName, name: sdrName }));
  const sdrActors = people.map(person => ({
    memberId: person.memberId,
    name: person.sdrName,
    sdrName: person.sdrName,
    roles: ['SDR'],
    roleNames: { SDR: [person.sdrName] }
  }));
  const karanB = { memberId: 'U0AVDCE4CNB', name: 'Karan B', roles: ['COE'], roleNames: { COE: ['Karan B'] }, ownedAccounts: ['Sigma', 'Bremer'] };
  const atl = { memberId: 'UATL1', name: 'ATL One', roles: ['ATL'], roleNames: { ATL: ['ATL One'] } };
  const tl = { memberId: 'UTL1', name: 'TL One', roles: ['TL'], roleNames: { TL: ['TL One'] } };
  const apm = { memberId: 'UAPM1', name: 'APM One', roles: ['APM'], roleNames: { APM: ['APM One'] } };

  const qbos = sdrNames.slice(0, 7).map((name, i) => qboRecord(`Q${i + 1}`, {
    sdrName: name,
    memberId: people[i].memberId,
    account: accounts[i],
    bookedDate: i % 2 ? '2026-08-15' : '2026-09-10',
    actualDate: i % 2 ? '2026-08-20' : '2026-09-12'
  }));

  const organization = {
    actors: [...sdrActors, karanB, atl, tl, apm],
    roleMembers: {
      SDR: sdrNames,
      COE: ['Karan B'],
      ATL: ['ATL One'],
      TL: ['TL One'],
      APM: ['APM One']
    },
    roleAliases: {
      SDR: Object.fromEntries(sdrNames.map(name => [name, name])),
      COE: { 'Karan B': 'Karan B', 'Karan Barua': 'Karan B' },
      ATL: { 'ATL One': 'ATL One' },
      TL: { 'TL One': 'TL One' },
      APM: { 'APM One': 'APM One' }
    },
    accountOwnership: Object.fromEntries(accounts.map((account, i) => [
      account.toLowerCase(),
      {
        coe: { account, owner: i < 2 ? 'Karan B' : 'Other COE', memberId: i < 2 ? 'U0AVDCE4CNB' : 'UOTHERCOE' },
        apm: null
      }
    ]))
  };
  organization.actors.push({ memberId: 'UOTHERCOE', name: 'Other COE', roles: ['COE'], roleNames: { COE: ['Other COE'] } });
  organization.roleMembers.COE.push('Other COE');
  organization.roleAliases.COE['Other COE'] = 'Other COE';

  return {
    version: '3.9.16', truthVersion: 6, cacheSchema: 'test', checkedAt: Date.now(), loadedAt: Date.now(), eTag: 'test-3916',
    counts: { meetingRows: qbos.length, approvedMeetingQbos: qbos.length, ndaQbos: 0, rfqQbos: 0, totalEligibleQbos: qbos.length, callSummaries: 0 },
    accounts,
    people,
    personAliases: {},
    accountAliases: { 'e and m': 'E&M', 'e & m': 'E&M' },
    organization,
    qbos,
    meetings: qbos,
    nonMeetingQbos: [],
    allRecords: qbos
  };
}

export function qboRecord(id, overrides = {}) {
  const bookedDate = overrides.bookedDate || '2026-09-10';
  const actualDate = overrides.actualDate || '2026-09-12';
  return {
    id, responseId: id, recordId: id, kind: 'Meeting', qboType: 'Meeting', sourceRef: `QFR · ${id}`,
    account: overrides.account || 'Sigma', company: overrides.company || `Company ${id}`,
    sdrName: overrides.sdrName || 'Ojas Singh', memberId: overrides.memberId || 'USDR1',
    bookedDate, achievementDate: bookedDate, qboAchievementDate: bookedDate,
    actualDate, executionDate: actualDate, qboExecutionDate: actualDate,
    approvedBoolean: true, approved: 'Yes', qboEligible: true,
    verdict: overrides.verdict || '', event: overrides.event || '', eventHistory: overrides.eventHistory || '',
    currentStatus: overrides.currentStatus || 'Pending', status: overrides.currentStatus || 'Pending',
    sdrRating: overrides.sdrRating ?? null, tlRating: overrides.tlRating ?? null,
    accountOwnership: overrides.accountOwnership || { coe: { owner: 'Other COE', memberId: 'UOTHERCOE' }, apm: null },
    ...overrides
  };
}
