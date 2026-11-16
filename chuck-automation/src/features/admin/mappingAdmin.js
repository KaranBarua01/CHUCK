// ======================================================
// CHUCK 3.9.97-ph1p0.5 - D1 MAPPING ADMIN CONTROLS
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { isAdminUserAllowed, isChuckSuperAdmin, effectiveChuckRole } from "../../admin/permissions.js";
import { getSlackUserProfile } from "../../integrations/slack/client.js";
import {
  getMappingHealth,
  getAccountMapping,
  listAccountMappings,
  listSdrMappings,
  getSdrMapping,
  getOrgPerson,
  listOrgPeople,
  getOrgHierarchy,
  findOrgConflicts,
  listMappingHistory,
  listPersonMappingHistory,
  getPersonDependencies,
  validateManagerAssignment,
  validateAccountOwnerRole,
  resolveAccountTeamFromD1
} from "../../data/db/organization/store.js";
import {
  getMappingAdminState,
  setMappingAdminState,
  clearMappingAdminState,
  createPendingMappingMutation
} from "./mapping/state.js";
import {
  parseMappingAdminCommand,
  parseSelectedNumber,
  extractMentionMemberId,
  buildMappingAuthBlocks,
  mappingAdminHelpText
} from "./mapping/commands.js";
import { teamForRole, requiredManagerRole } from "../../universal/organization/roles.js";
import { isAdminMutationIntent } from "../../conversation/routing/adminMutationGate.js";

// Only authenticated Super Admin identities can mutate CHUCK mappings.
// Other permitted Mapping Admin users retain read-only introspection and
// the ability to cancel a preexisting workflow. An unknown/stateful command
// is NEVER implicitly authorized for a non-Super-Admin.
const MAPPING_ADMIN_READ_ACTIONS=new Set([
  'access-status','help','health','conflicts','history',
  'person-show','team-show','account-show','sdr-show','cancel'
]);
export function canRunMappingAdminCommand(env,userId,kind){
  return isChuckSuperAdmin(env,userId)||
   (MAPPING_ADMIN_READ_ACTIONS.has(kind));
}
const ACCOUNT_ROLE_FIELDS = Object.freeze({
  COE: "coe_member_id",
  SDR: "sdr_member_id",
  APM: "apm_member_id",
  PM: "pm_member_id"
});

export default {
  id: "mapping-admin",
  label: "D1 mapping admin controls",
  priority: 2960,
  agentAccess: "deny",
  exposeErrors: true,

  async match(context) {
    const command = parseMappingAdminCommand(context?.text);
    const stateOnlyCommand = ["cancel", "flow-done", "number"].includes(command.kind);
    if (command.kind && !stateOnlyCommand) return true;
    if (isAdminMutationIntent(context?.text)) return true;
    if (!isAdminUserAllowed(context?.env, context?.userId)) return false;
    const state = await getScopedMappingState(context);
    if (!state) return false;
    return Boolean(command.kind || state);
  },

  async run(context) {
    if (!isAdminUserAllowed(context?.env, context?.userId)) {
      await reply(context, "You are not on Chuck's admin-user allow-list.");
      return;
    }
    if (!context?.env?.CHUCK_DATA_DB) {
      await reply(context, "Mapping Admin is not configured. Bind `CHUCK_DATA_DB` to the mapping D1 database first.");
      return;
    }

    const command = parseMappingAdminCommand(context.text);
    const state = await getScopedMappingState(context);

    if (command.kind === "cancel") {
      await clearScopedMappingState(context);
      await reply(context, "Mapping Admin action cancelled.");
      return;
    }
    // Never infer write authority from TL, ATL, Admin read access or the
    // historical password/channel mapping administration allowlist.
    if (!canRunMappingAdminCommand(context.env,context.userId,command.kind)) {
      await reply(context, "Mapping changes are restricted to Super Admin. This command is read-only for your current access.");
      return;
    }
    if (command.kind === "access-status") {
      const person=await getOrgPerson(context.env,context.userId).catch(()=>null);
      const role=effectiveChuckRole(context.env,context.userId,person);
      const active=Number(person?.active)===1;
      await reply(context, [
        '*CHUCK administrator status*',
        'Slack ID: <@'+context.userId+'>',
        'Application privilege: '+(isChuckSuperAdmin(context.env,context.userId)?'*Super Admin — CHUCK management write access*':'Standard admin policy'),
        'Operational role: '+(person?.role||'Not registered'),
        'Operational active: '+(active?'Yes':'No'),
        'Effective application role: '+(role||'Not assigned'),
        '_Admin access does not bypass passwords, source-of-truth rules, own-request approval checks, or external platform administration._'
      ].join('\n'));
      return;
    }
    if (command.kind === "help") {
      await reply(context, mappingAdminHelpText());
      return;
    }
    if (command.kind === "health") {
      await reply(context, renderHealth(await getMappingHealth(context.env)));
      return;
    }
    if (command.kind === "person-show") {
      const memberId = extractMentionMemberId(command.value);
      const person = memberId ? await getOrgPerson(context.env, memberId) : null;
      if (!person) {
        await reply(context, `I couldn't find organization member *${command.value || ""}* in org_people.`);
        return;
      }
      const hierarchy = await getOrgHierarchy(context.env, person.member_id);
      await reply(context, renderOrgPerson(person, hierarchy));
      return;
    }
    if (command.kind === "team-show") {
      const rows = await listOrgPeople(context.env, { role: command.role, activeOnly: true });
      await reply(context, renderOrgTeam(command.role, rows));
      return;
    }
    if (command.kind === "conflicts") {
      await reply(context, renderConflicts(await findOrgConflicts(context.env)));
      return;
    }
    if (command.kind === "history") {
      const memberId = extractMentionMemberId(command.value);
      const rows = memberId
        ? await listPersonMappingHistory(context.env, memberId, { limit: 20 })
        : await listMappingHistory(context.env, { entityType: "account", entityKey: command.value, limit: 20 });
      await reply(context, renderHistory(command.value, rows));
      return;
    }
    if (command.kind === "account-update-start") {
      await startAccountSelection(context);
      return;
    }
    if (command.kind === "sdr-update-start") {
      await startSdrSelection(context);
      return;
    }
    if (command.kind === "account-show" && command.value) {
      const team = await resolveAccountTeamFromD1(context.env, command.value);
      await reply(context, team ? renderAccount(team) : `I couldn't find account *${command.value}* in the mapping database.`);
      return;
    }
    if (command.kind === "account-direct-change") {
      await handleDirectAccountOwnerChange(context, command);
      return;
    }
    if (command.kind === "account-owner-role-start") {
      await startAccountOwnerRoleEdit(context, command);
      return;
    }
    if (command.kind === "account-owners-start") {
      await startAccountOwnersEdit(context, command.account);
      return;
    }
    if (["account-activate", "account-deactivate"].includes(command.kind) && command.value) {
      const team = await resolveAccountTeamFromD1(context.env, command.value);
      if (!team) {
        await reply(context, `I couldn't find account *${command.value}* in the mapping database.`);
        return;
      }
      const next = command.kind === "account-activate" ? "1" : "0";
      await proposeMutation(context, {
        change_id: randomId(), entity_type: "account", entity_key: team.account, action: "update",
        field_name: "active", old_value: String(team.active ?? ""), new_value: next
      }, `${team.account}\nStatus: ${Number(team.active) === 1 ? "Active" : "Inactive"} → ${next === "1" ? "Active" : "Inactive"}`);
      return;
    }
    if (command.kind === "sdr-show" && command.value) {
      const sdr = await getSdrMapping(context.env, stripMention(command.value));
      await reply(context, sdr ? renderSdr(sdr) : `I couldn't find SDR *${command.value}* in the reporting mapping.`);
      return;
    }
    if (["sdr-activate", "sdr-deactivate"].includes(command.kind) && command.value) {
      const mentionId = extractMentionMemberId(command.value);
      const legacy = mentionId ? null : await getSdrMapping(context.env, stripMention(command.value));
      const memberId = mentionId || legacy?.sdr_member_id || "";
      await handlePersonStatusCommand(context, {
        memberId,
        expectedRole: "SDR",
        action: command.kind === "sdr-activate" ? "activate" : "deactivate"
      });
      return;
    }

    if (command.kind === "sdr-add" || command.kind === "person-add") {
      const role = command.kind === "sdr-add" ? "SDR" : command.role;
      await startPersonAdd(context, role, command.value);
      return;
    }

    if (command.kind === "person-remove") {
      await handlePersonStatusCommand(context, { memberId: extractMentionMemberId(command.value), expectedRole: command.role, action: "deactivate", removeAlias: true });
      return;
    }

    if (command.kind === "person-activate" || command.kind === "person-deactivate") {
      await handlePersonStatusCommand(context, { memberId: extractMentionMemberId(command.value), expectedRole: command.role, action: command.kind === "person-activate" ? "activate" : "deactivate" });
      return;
    }

    if (command.kind === "person-promote") {
      await startPersonPromotion(context, extractMentionMemberId(command.value), command.role);
      return;
    }

    if (command.kind === "hierarchy-change") {
      await handleHierarchyChange(context, command);
      return;
    }

    if (!command.kind && state?.mode === "sdr-add-email") {
      if (/^(?:what\s+do\s+you\s+mean|what\s+does\s+that\s+mean|why)\s*[?.!]*$/i.test(String(context.text || "").trim())) {
        await reply(context, `Slack did not expose an email address for *${state?.draft?.name || "that SDR"}*. Send the SDR's work email address so I can continue the mapping workflow. Nothing has been written yet.`);
        return;
      }
      const email = extractEmail(context.text);
      if (!email) {
        await reply(context, "Send a valid SDR work email address, or `cancel`.");
        return;
      }
      const draft = { ...(state.draft || {}), email };
      const managerRole = requiredManagerRole(draft.role);
      if (managerRole) {
        await setScopedMappingState(context, { mode: "person-add-manager", expectedRole: managerRole, draft });
        await reply(context, `Email: ${email}\n\nNow send the ${displayRole(managerRole)} as a Slack mention, for example \`@member\`.`);
      } else {
        await clearScopedMappingState(context);
        await proposePersonAdd(context, draft);
      }
      return;
    }

    if (!command.kind && state?.mode === "person-add-manager") {
      const memberId = extractMentionMemberId(context.text);
      if (!memberId) {
        await reply(context, `Send the ${displayRole(state.expectedRole)} as a Slack mention, or \`cancel\`.`);
        return;
      }
      const resolved = await resolveOrgMemberForRole(context, memberId, state.expectedRole, { allowSlackFallback: false });
      if (!resolved.ok) {
        await reply(context, resolved.reason);
        return;
      }
      const draft = { ...(state.draft || {}), manager_member_id: resolved.person.member_id };
      await clearScopedMappingState(context);
      await proposePersonAdd(context, draft);
      return;
    }

    if (!command.kind && state?.mode === "account-owner-role-select") {
      const memberId = extractMentionMemberId(context.text);
      if (!memberId) {
        await reply(context, `Send the new ${state.role} as a Slack mention, or \`cancel\`.`);
        return;
      }
      const field = ACCOUNT_ROLE_FIELDS[state.role];
      const check = await validateAccountOwnerRole(context.env, field, memberId);
      if (!check.ok) {
        await reply(context, check.reason);
        return;
      }
      const before = accountOwnerSnapshot(state.before || {});
      const after = { ...before, [field]: memberId };
      if (state.role === "APM") await derivePmForApm(context.env, before, after, memberId);
      await clearScopedMappingState(context);
      await proposeMutation(context, {
        change_id: randomId(), entity_type: "account", entity_key: state.account, action: "owners-update", before, after
      }, renderOwnerChangeSummary(state.account, before, after));
      return;
    }

    if (!command.kind && state?.mode === "person-promote-manager") {
      const managerId = extractMentionMemberId(context.text);
      if (!managerId) {
        await reply(context, `Send the ${displayRole(state.expectedRole)} as a Slack mention, or \`cancel\`.`);
        return;
      }
      const resolved = await resolveOrgMemberForRole(context, managerId, state.expectedRole, { allowSlackFallback: false });
      if (!resolved.ok) {
        await reply(context, resolved.reason);
        return;
      }
      const current = await getOrgPerson(context.env, state.memberId);
      if (!current || Number(current.active) !== 1) {
        await clearScopedMappingState(context);
        await reply(context, "That organization member is no longer active. Start the promotion again.");
        return;
      }
      const after = { ...current, team: teamForRole(state.targetRole), role: state.targetRole, manager_member_id: resolved.person.member_id, active: 1 };
      const managerCheck = await validateManagerAssignment(context.env, { memberId: current.member_id, role: state.targetRole, managerMemberId: resolved.person.member_id });
      if (!managerCheck.ok) {
        await reply(context, managerCheck.reason);
        return;
      }
      await clearScopedMappingState(context);
      await proposePersonRoleChange(context, current, after, state.action);
      return;
    }

    if (command.kind === "account-field-change" && state?.mode === "account-owners-edit") {
      await updateAccountOwnersDraft(context, state, command);
      return;
    }

    if (command.kind === "flow-done" && state?.mode === "account-owners-edit") {
      await finishAccountOwnersEdit(context, state);
      return;
    }

    if (command.kind === "flow-done" && !state) {
      await reply(context, "There is no active Mapping Admin edit to finish.");
      return;
    }

    if (command.kind === "number" && state?.mode === "account-select") {
      const index = parseSelectedNumber(command.value, state.options?.length || 0);
      if (index < 0) {
        await reply(context, `Choose a number from 1 to ${state.options?.length || 0}.`);
        return;
      }
      const account = state.options[index];
      await setScopedMappingState(context, { mode: "account-selected", account });
      const team = await resolveAccountTeamFromD1(context.env, account);
      await reply(context, `${renderAccount(team)}\n\nYou can now change COE / SDR / APM / PM, or activate/deactivate this account.`);
      return;
    }

    if (command.kind === "number" && state?.mode === "sdr-select") {
      const index = parseSelectedNumber(command.value, state.options?.length || 0);
      if (index < 0) {
        await reply(context, `Choose a number from 1 to ${state.options?.length || 0}.`);
        return;
      }
      const sdrMemberId = state.options[index]?.sdr_member_id || state.options[index];
      const sdr = await getSdrMapping(context.env, sdrMemberId);
      if (!sdr) {
        await reply(context, "That SDR mapping is no longer available. Start `update SDR reporting` again.");
        return;
      }
      await setScopedMappingState(context, { mode: "sdr-selected", sdr_member_id: sdr.sdr_member_id });
      await reply(context, `${renderSdr(sdr)}\n\nYou can now change ATL / TL / SDR email, or activate/deactivate this SDR.`);
      return;
    }

    if (command.kind === "account-field-change" && state?.mode === "account-selected") {
      await handleDirectAccountOwnerChange(context, {
        account: state.account,
        role: command.role,
        value: command.value
      });
      return;
    }

    if (state?.mode === "account-selected" && ["account-activate", "account-deactivate"].includes(command.kind)) {
      const current = await resolveAccountTeamFromD1(context.env, state.account);
      const next = command.kind === "account-activate" ? "1" : "0";
      await proposeMutation(context, {
        change_id: randomId(), entity_type: "account", entity_key: state.account, action: "update",
        field_name: "active", old_value: String(current?.active ?? ""), new_value: next
      }, `${state.account}\nStatus: ${Number(current?.active) === 1 ? "Active" : "Inactive"} → ${next === "1" ? "Active" : "Inactive"}`);
      return;
    }

    if (command.kind === "sdr-reporting-change" && state?.mode === "sdr-selected") {
      const sdr = await getOrgPerson(context.env, state.sdr_member_id);
      if (!sdr || sdr.role !== "SDR") {
        await reply(context, "The selected SDR is not available in org_people. Start `update SDR reporting` again.");
        return;
      }
      const managerId = extractMentionMemberId(command.value);
      if (!managerId) {
        await reply(context, `Use a Slack mention, for example: \`change ${command.role} to @member\`.`);
        return;
      }
      const subject = command.role === "ATL" ? sdr : await getOrgPerson(context.env, sdr.manager_member_id);
      const expectedSubjectRole = command.role === "ATL" ? "SDR" : "ATL";
      const expectedManagerRole = command.role;
      if (!subject || subject.role !== expectedSubjectRole) {
        await reply(context, `The authoritative ${expectedSubjectRole} hierarchy is incomplete. Run \`mapping conflicts\` first.`);
        return;
      }
      const resolved = await resolveOrgMemberForRole(context, managerId, expectedManagerRole, { allowSlackFallback: false });
      if (!resolved.ok) {
        await reply(context, resolved.reason);
        return;
      }
      const managerCheck = await validateManagerAssignment(context.env, { memberId: subject.member_id, role: subject.role, managerMemberId: managerId });
      if (!managerCheck.ok) {
        await reply(context, managerCheck.reason);
        return;
      }
      const after = { ...subject, manager_member_id: managerId };
      await proposeMutation(context, {
        change_id: randomId(), entity_type: "person", entity_key: subject.member_id, action: "manager-change", before: personSnapshot(subject), after: personSnapshot(after)
      }, `${subject.name} (${displayRole(subject.role)})\n${displayRole(expectedManagerRole)}: ${mention(subject.manager_member_id)} → ${mention(managerId)}`);
      return;
    }

    if (command.kind === "sdr-email-change" && state?.mode === "sdr-selected") {
      const current = await getOrgPerson(context.env, state.sdr_member_id);
      const email = String(command.value || "").trim();
      if (!current || current.role !== "SDR") {
        await reply(context, "The selected SDR is not available in org_people. Start `update SDR reporting` again.");
        return;
      }
      if (!isEmail(email)) {
        await reply(context, "Send a valid email address, for example: `change SDR email to name@insidejobsales.com`.");
        return;
      }
      await proposeMutation(context, {
        change_id: randomId(), entity_type: "person", entity_key: current.member_id, action: "update",
        before: personSnapshot(current), after: personSnapshot({ ...current, email })
      }, `${current.name}\nSDR email: ${current.email || "Not assigned"} → ${email}`);
      return;
    }

    if (["sdr-activate", "sdr-deactivate"].includes(command.kind) && state?.mode === "sdr-selected" && !command.value) {
      await handlePersonStatusCommand(context, {
        memberId: state.sdr_member_id,
        expectedRole: "SDR",
        action: command.kind === "sdr-activate" ? "activate" : "deactivate"
      });
      return;
    }

    if (!command.kind && state?.mode === "account-add-name") {
      const name = String(context.text || "").trim();
      if (!name) {
        await reply(context, "Send the new account name, or `cancel`.");
        return;
      }
      await proposeMutation(context, {
        change_id: randomId(), entity_type: "account", entity_key: name, action: "insert", field_name: "", old_value: "", new_value: ""
      }, `Add account: ${name}\nStatus: Active`);
      return;
    }

    if (command.kind === "account-add") {
      if (!command.value) {
        await setScopedMappingState(context, { mode: "account-add-name" });
        await reply(context, "Send the new account name, or `cancel`.");
        return;
      }
      await proposeMutation(context, {
        change_id: randomId(), entity_type: "account", entity_key: command.value, action: "insert", field_name: "", old_value: "", new_value: ""
      }, `Add account: ${command.value}\nStatus: Active`);
      return;
    }

    if (!state && isAdminMutationIntent(context.text)) {
      await reply(context, "I recognized this as a Mapping Admin change, but I could not safely parse it. Use `admin mapping help` for the supported change formats. I did not run an analytics query or write any data.");
      return;
    }
    await reply(context, state ? "That does not match the current Mapping Admin step. Send `cancel` to reset, or `admin mapping help`." : mappingAdminHelpText());
  }
};

function mappingStateScope(context = {}) {
  const conversationKey = String(context?.conversationKey || "").trim();
  if (conversationKey) return conversationKey;
  const channelId = String(context?.channelId || "").trim();
  const userId = String(context?.userId || context?.actorId || "").trim();
  if (channelId && userId) return `${channelId}:root:${userId}`;
  return channelId;
}

function getScopedMappingState(context) {
  return getMappingAdminState(context?.env, context?.userId, mappingStateScope(context));
}

function setScopedMappingState(context, state) {
  return setMappingAdminState(context?.env, context?.userId, state, mappingStateScope(context));
}

function clearScopedMappingState(context) {
  return clearMappingAdminState(context?.env, context?.userId, mappingStateScope(context));
}

async function startAccountSelection(context) {
  const rows = await listAccountMappings(context.env, { activeOnly: false });
  const options = rows.map(row => row.account);
  await setScopedMappingState(context, { mode: "account-select", options });
  const lines = ["*Select account to update:*", ...options.map((account, index) => `${index + 1}. ${account}`)];
  await reply(context, lines.join("\n"));
}

async function startSdrSelection(context) {
  const rows = await listSdrMappings(context.env, { activeOnly: false });
  const options = rows.map(row => ({ sdr_member_id: row.sdr_member_id, sdr_name: row.sdr_name }));
  await setScopedMappingState(context, { mode: "sdr-select", options });
  const lines = ["*Select SDR to update:*", ...rows.map((row, index) => `${index + 1}. ${row.sdr_name} (${mention(row.sdr_member_id)})`)];
  await reply(context, lines.join("\n"));
}

async function proposeMutation(context, mutation, summary) {
  const pending = await createPendingMappingMutation(context.env, context.userId, {
    ...mutation,
    requested_by_member_id: context.userId,
    requested_at: new Date().toISOString()
  }, { channelId: context.channelId });
  await reply(context, `*Mapping change ready*\n${summary}\n\nPassword authentication is required before this change can be written.`, {
    blocks: buildMappingAuthBlocks(pending.id)
  });
}

export function renderAccount(team = {}) {
  return [
    `*${String(team?.account || "Unknown account")}*`,
    `COE: ${mention(team?.coe_member_id)}`,
    `SDR: ${mention(team?.sdr_member_id)}`,
    `ATL: ${mention(team?.atl_member_id)}`,
    `TL: ${mention(team?.tl_member_id)}`,
    `APM: ${mention(team?.apm_member_id)}`,
    `PM: ${mention(team?.pm_member_id)}`,
    `Status: ${Number(team?.active) === 1 ? "Active" : "Inactive"}`
  ].join("\n");
}

export function renderSdr(row = {}) {
  return [
    `*SDR — ${String(row?.sdr_name || "Unknown")}*`,
    `SDR: ${mention(row?.sdr_member_id)} · ${String(row?.sdr_email || "Email unavailable")}`,
    `ATL: ${mention(row?.atl_member_id)} · ${String(row?.atl_name || "Name unavailable")} · ${String(row?.atl_email || "Email unavailable")}`,
    `TL: ${mention(row?.tl_member_id)} · ${String(row?.tl_name || "Name unavailable")} · ${String(row?.tl_email || "Email unavailable")}`,
    `Status: ${Number(row?.active) === 1 ? "Active" : "Inactive"}`
  ].join("\n");
}

function renderHealth(health = {}) {
  const a = health.accounts || {};
  const s = health.sdrs || {};
  return [
    "*Mapping Health*",
    `Accounts: ${a.total || 0} total · ${a.active || 0} active · ${a.inactive || 0} inactive`,
    `Missing account mapping: COE ${a.missing_coe || 0} · SDR ${a.missing_sdr || 0} · APM ${a.missing_apm || 0} · PM ${a.missing_pm || 0}`,
    `SDRs: ${s.total || 0} total · ${s.active || 0} active · ${s.inactive || 0} inactive`,
    `Missing SDR mapping: SDR email ${s.missing_sdr_email || 0} · ATL ${s.missing_atl || 0} · ATL email ${s.missing_atl_email || 0} · TL ${s.missing_tl || 0} · TL email ${s.missing_tl_email || 0}`
  ].join("\n");
}


export function renderOrgPerson(person = {}, hierarchy = {}) {
  const manager = hierarchy?.manager;
  const subordinates = Array.isArray(hierarchy?.subordinates) ? hierarchy.subordinates : [];
  return [
    `*${String(person?.name || person?.member_id || "Unknown person")}*`,
    `Member: ${mention(person?.member_id)}`,
    `Team: ${String(person?.team || "Unknown")}`,
    `Role: ${displayRole(person?.role)}`,
    `Manager: ${manager ? `${mention(manager.member_id)} · ${displayRole(manager.role)}` : "Not assigned"}`,
    `Subordinates: ${subordinates.length}`,
    `Email: ${String(person?.email || "Not required / unavailable")}`,
    `Status: ${Number(person?.active) === 1 ? "Active" : "Inactive"}`
  ].join("\n");
}

export function renderOrgTeam(role, rows = []) {
  const label = displayRole(role);
  const lines = [`*${label} Team — ${rows.length}*`];
  if (!rows.length) lines.push("No active members.");
  rows.forEach((row, index) => lines.push(`${index + 1}. ${row.name || row.member_id} (${mention(row.member_id)})${row.manager_member_id ? ` → ${mention(row.manager_member_id)}` : ""}`));
  return lines.join("\n");
}

export function renderConflicts(rows = []) {
  if (!rows.length) return "*Mapping Conflicts*\nNo organization or mapping conflicts found.";
  return ["*Mapping Conflicts*", ...rows.map((row, index) => `${index + 1}. [${row.code}] ${row.message}`)].join("\n");
}

export function renderHistory(subject, rows = []) {
  const lines = [`*Mapping History — ${String(subject || "Unknown")}*`];
  if (!rows.length) lines.push("No mapping history found.");
  rows.forEach((row, index) => {
    const field = row.field_name ? ` · ${row.field_name}` : "";
    lines.push(`${index + 1}. ${row.changed_at || "Unknown time"} · ${row.entity_type}/${row.action}${field} · ${row.old_value || "∅"} → ${row.new_value || "∅"}`);
  });
  return lines.join("\n");
}

async function startPersonAdd(context, role, rawValue) {
  const memberId = extractMentionMemberId(rawValue);
  if (!memberId) {
    await reply(context, `Use \`add ${displayRole(role)} @member\` with the Slack mention.`);
    return;
  }
  const existing = await getOrgPerson(context.env, memberId);
  if (existing) {
    const instruction = Number(existing.active) === 1 ? "That person is already active." : "That person already exists but is inactive; use activate or transfer instead of add.";
    await reply(context, `${instruction}\nCurrent: ${displayRole(existing.role)} (${existing.team}).`);
    return;
  }
  const profile = await resolveRequiredSlackProfile(context, memberId, { allowMissingEmail: true });
  if (!profile) return;
  const explicitEmail = extractEmail(rawValue);
  const draft = {
    member_id: profile.memberId,
    name: profile.name,
    email: explicitEmail || profile.email || "",
    team: teamForRole(role),
    role,
    manager_member_id: "",
    active: 1
  };
  if (role === "SDR" && !draft.email) {
    await setScopedMappingState(context, { mode: "sdr-add-email", draft });
    await reply(context, `Slack did not expose an email for *${profile.name}* (${mention(profile.memberId)}). Send the SDR's work email address, or \`cancel\`.`);
    return;
  }
  const managerRole = requiredManagerRole(role);
  if (managerRole) {
    await setScopedMappingState(context, { mode: "person-add-manager", expectedRole: managerRole, draft });
    await reply(context, `New ${displayRole(role)}: *${profile.name}* (${mention(profile.memberId)})${draft.email ? `\nEmail: ${draft.email}` : ""}\n\nNow send the ${displayRole(managerRole)} as a Slack mention.`);
    return;
  }
  await proposePersonAdd(context, draft);
}

async function proposePersonAdd(context, draft) {
  await proposeMutation(context, {
    change_id: randomId(),
    entity_type: "person",
    entity_key: draft.member_id,
    action: "add",
    before: {},
    after: { ...draft, active: 1 }
  }, `Add ${displayRole(draft.role)}: ${draft.name} (${mention(draft.member_id)})${draft.manager_member_id ? `\nManager: ${mention(draft.manager_member_id)}` : ""}`);
}

async function handleDirectAccountOwnerChange(context, command) {
  const current = await resolveMappingAccountCandidate(context, command.account);
  if (!current) return;
  const field = ACCOUNT_ROLE_FIELDS[command.role];
  const memberId = extractMentionMemberId(command.value);
  if (!field || !memberId) {
    await reply(context, `Use a Slack mention, for example: \`change ${command.account} ${command.role || "SDR"} to @member\`.`);
    return;
  }
  const check = await validateAccountOwnerRole(context.env, field, memberId);
  if (!check.ok) {
    await reply(context, check.reason);
    return;
  }
  const before = accountOwnerSnapshot(current);
  const after = { ...before, [field]: memberId };
  if (command.role === "APM") await derivePmForApm(context.env, before, after, memberId);
  await proposeMutation(context, {
    change_id: randomId(), entity_type: "account", entity_key: current.account, action: "owners-update", before, after
  }, renderOwnerChangeSummary(current.account, before, after));
}

async function startAccountOwnersEdit(context, account) {
  const current = await resolveMappingAccountCandidate(context, account);
  if (!current) return;
  const before = accountOwnerSnapshot(current);
  await setScopedMappingState(context, { mode: "account-owners-edit", account: current.account, before, draft: { ...before } });
  await reply(context, `${renderOwnerDraft(current.account, before)}\n\nSend \`change COE/SDR/APM/PM to @member\`, or \`done\` to review.`);
}

async function startAccountOwnerRoleEdit(context, command) {
  const current = await resolveMappingAccountCandidate(context, command.account);
  if (!current) return;
  const role = String(command.role || "").toUpperCase();
  if (!ACCOUNT_ROLE_FIELDS[role]) {
    await reply(context, `Unsupported account owner role: ${role || "blank"}.`);
    return;
  }
  const before = accountOwnerSnapshot(current);
  await setScopedMappingState(context, { mode: "account-owner-role-select", account: current.account, role, before });
  await reply(context, `${renderOwnerDraft(current.account, before)}\n\nSend the new ${role} as a Slack mention, or \`cancel\`.`);
}

async function resolveMappingAccountCandidate(context, rawAccount) {
  const query = normalizeAccountKey(rawAccount);
  if (!query) {
    await reply(context, "Send the account name you want to change.");
    return null;
  }
  const exact = await getAccountMapping(context.env, rawAccount);
  if (exact) return exact;

  const rows = await listAccountMappings(context.env, { activeOnly: false });
  const matches = rows.filter(row => accountAliases(row.account).has(query));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    await reply(context, `That account name is ambiguous. I found: ${matches.map(row => row.account).join(" · ")}. Use the full account name. No change was prepared.`);
    return null;
  }
  await reply(context, `I couldn't find account *${String(rawAccount || "").trim()}* in the mapping database. No change was prepared.`);
  return null;
}

function accountAliases(account) {
  const raw = String(account || "");
  const aliases = new Set([normalizeAccountKey(raw)]);
  for (const part of raw.split(/[\/|]+/)) {
    const normalized = normalizeAccountKey(part);
    if (normalized) aliases.add(normalized);
  }
  return aliases;
}

function normalizeAccountKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function updateAccountOwnersDraft(context, state, command) {
  const field = ACCOUNT_ROLE_FIELDS[command.role];
  const memberId = extractMentionMemberId(command.value);
  if (!field || !memberId) {
    await reply(context, `Use a Slack mention, for example: \`change ${command.role || "SDR"} to @member\`.`);
    return;
  }
  const check = await validateAccountOwnerRole(context.env, field, memberId);
  if (!check.ok) {
    await reply(context, check.reason);
    return;
  }
  const draft = { ...(state.draft || {}), [field]: memberId };
  if (command.role === "APM" && String(state.draft?.pm_member_id || "") === String(state.before?.pm_member_id || "")) {
    await derivePmForApm(context.env, state.before || {}, draft, memberId);
  }
  await setScopedMappingState(context, { ...state, draft });
  await reply(context, `${renderOwnerDraft(state.account, draft)}\n\nSend another change, or \`done\` to review.`);
}

async function finishAccountOwnersEdit(context, state) {
  const before = accountOwnerSnapshot(state.before || {});
  const after = accountOwnerSnapshot(state.draft || {});
  for (const [role, field] of Object.entries(ACCOUNT_ROLE_FIELDS)) {
    const memberId = String(after[field] || "").trim();
    if (!memberId) continue;
    const check = await validateAccountOwnerRole(context.env, field, memberId);
    if (!check.ok) {
      await reply(context, `${role}: ${check.reason}`);
      return;
    }
  }
  if (JSON.stringify(before) === JSON.stringify(after)) {
    await clearScopedMappingState(context);
    await reply(context, `No owner changes were made for *${state.account}*.`);
    return;
  }
  await clearScopedMappingState(context);
  await proposeMutation(context, {
    change_id: randomId(), entity_type: "account", entity_key: state.account, action: "owners-update", before, after
  }, renderOwnerChangeSummary(state.account, before, after));
}

async function derivePmForApm(env, before, after, apmMemberId) {
  const apm = await getOrgPerson(env, apmMemberId);
  if (!apm?.manager_member_id) return;
  const pm = await getOrgPerson(env, apm.manager_member_id);
  if (pm && Number(pm.active) === 1 && pm.role === "PM") after.pm_member_id = pm.member_id;
}

function accountOwnerSnapshot(value = {}) {
  return {
    coe_member_id: String(value.coe_member_id || "").trim(),
    sdr_member_id: String(value.sdr_member_id || "").trim(),
    apm_member_id: String(value.apm_member_id || "").trim(),
    pm_member_id: String(value.pm_member_id || "").trim()
  };
}

function renderOwnerDraft(account, owners = {}) {
  return [
    `*${account} owners*`,
    `COE: ${mention(owners.coe_member_id)}`,
    `SDR: ${mention(owners.sdr_member_id)}`,
    `APM: ${mention(owners.apm_member_id)}`,
    `PM: ${mention(owners.pm_member_id)}`
  ].join("\n");
}

function renderOwnerChangeSummary(account, before, after) {
  const lines = [`${account} owners — Before → After`];
  for (const [role, field] of Object.entries(ACCOUNT_ROLE_FIELDS)) {
    if (String(before[field] || "") !== String(after[field] || "")) lines.push(`${role}: ${mention(before[field])} → ${mention(after[field])}`);
  }
  return lines.join("\n");
}

async function handlePersonStatusCommand(context, { memberId = "", expectedRole = "", action = "", removeAlias = false } = {}) {
  if (!memberId) {
    await reply(context, `Use a Slack mention, for example: \`${removeAlias ? "remove" : action} ${displayRole(expectedRole)} @member\`.`);
    return;
  }
  const person = await getOrgPerson(context.env, memberId);
  if (!person) {
    await reply(context, `I couldn't find ${mention(memberId)} in org_people.`);
    return;
  }
  if (person.role !== expectedRole) {
    await reply(context, `Role mismatch: ${mention(memberId)} is ${displayRole(person.role)}, not ${displayRole(expectedRole)}.`);
    return;
  }
  if (action === "activate") {
    if (Number(person.active) === 1) {
      await reply(context, `${person.name} (${mention(person.member_id)}) is already active as ${displayRole(person.role)}.`);
      return;
    }
    const managerCheck = await validateManagerAssignment(context.env, { memberId: person.member_id, role: person.role, managerMemberId: person.manager_member_id });
    if (!managerCheck.ok) {
      await reply(context, managerCheck.reason);
      return;
    }
    await proposeMutation(context, {
      change_id: randomId(), entity_type: "person", entity_key: person.member_id, action: "activate",
      before: personSnapshot(person), after: personSnapshot({ ...person, active: 1 })
    }, `${person.name} (${mention(person.member_id)})\nStatus: Inactive → Active\nRole: ${displayRole(person.role)}`);
    return;
  }
  if (Number(person.active) !== 1) {
    await reply(context, `${person.name} (${mention(person.member_id)}) is already inactive.`);
    return;
  }
  const deps = await getPersonDependencies(context.env, person.member_id);
  if (deps.accounts.length || deps.subordinates.length) {
    await reply(context, dependencyBlockMessage(person, deps));
    return;
  }
  await proposeMutation(context, {
    change_id: randomId(), entity_type: "person", entity_key: person.member_id, action: "deactivate",
    before: personSnapshot(person), after: personSnapshot({ ...person, active: 0 })
  }, `${removeAlias ? "Remove (deactivate)" : "Deactivate"} ${displayRole(person.role)}: ${person.name} (${mention(person.member_id)})\nStatus: Active → Inactive`);
}

async function startPersonPromotion(context, memberId, targetRole) {
  if (!memberId) {
    await reply(context, `Use \`promote @member to ${displayRole(targetRole)}\`.`);
    return;
  }
  const current = await getOrgPerson(context.env, memberId);
  if (!current) {
    await reply(context, `I couldn't find ${mention(memberId)} in org_people.`);
    return;
  }
  if (Number(current.active) !== 1) {
    await reply(context, `${current.name} is inactive. Activate the person before changing role.`);
    return;
  }
  if (current.role === targetRole) {
    await reply(context, `${current.name} already has role ${displayRole(targetRole)}.`);
    return;
  }
  const deps = await getPersonDependencies(context.env, current.member_id);
  if (deps.accounts.length || deps.subordinates.length) {
    await reply(context, dependencyBlockMessage(current, deps));
    return;
  }
  const targetTeam = teamForRole(targetRole);
  const action = current.team === targetTeam ? "promote" : "transfer";
  const managerRole = requiredManagerRole(targetRole);
  if (managerRole) {
    await setScopedMappingState(context, { mode: "person-promote-manager", memberId: current.member_id, targetRole, expectedRole: managerRole, action });
    await reply(context, `${action === "transfer" ? "Transfer" : "Promotion"}: ${current.name} (${mention(current.member_id)})\n${displayRole(current.role)} → ${displayRole(targetRole)}${current.team !== targetTeam ? `\nTeam: ${current.team} → ${targetTeam}` : ""}\n\nNow send the ${displayRole(managerRole)} as a Slack mention.`);
    return;
  }
  const after = { ...current, team: targetTeam, role: targetRole, manager_member_id: "", active: 1 };
  const managerCheck = await validateManagerAssignment(context.env, { memberId: current.member_id, role: targetRole, managerMemberId: "" });
  if (!managerCheck.ok) {
    await reply(context, managerCheck.reason);
    return;
  }
  await proposePersonRoleChange(context, current, after, action);
}

async function proposePersonRoleChange(context, before, after, action) {
  const teamLine = before.team !== after.team ? `\nTeam: ${before.team} → ${after.team}` : "";
  await proposeMutation(context, {
    change_id: randomId(), entity_type: "person", entity_key: before.member_id, action,
    before: personSnapshot(before), after: personSnapshot(after)
  }, `${action === "transfer" ? "Transfer" : "Role change"}: ${before.name} (${mention(before.member_id)})\nRole: ${displayRole(before.role)} → ${displayRole(after.role)}${teamLine}${after.manager_member_id ? `\nManager: ${mention(after.manager_member_id)}` : ""}`);
}

async function handleHierarchyChange(context, command) {
  const subjectId = extractMentionMemberId(command.subject);
  const managerId = extractMentionMemberId(command.value);
  if (!subjectId || !managerId) {
    await reply(context, "Use Slack mentions for both the person and manager.");
    return;
  }
  const subject = await getOrgPerson(context.env, subjectId);
  if (!subject) {
    await reply(context, `I couldn't find ${mention(subjectId)} in org_people.`);
    return;
  }
  if (Number(subject.active) !== 1) {
    await reply(context, `${subject.name} is inactive.`);
    return;
  }
  if (subject.role !== command.subjectRole) {
    await reply(context, `Role mismatch: ${subject.name} is ${displayRole(subject.role)}, not ${displayRole(command.subjectRole)}.`);
    return;
  }
  const resolved = await resolveOrgMemberForRole(context, managerId, command.managerRole, { allowSlackFallback: false });
  if (!resolved.ok) {
    await reply(context, resolved.reason);
    return;
  }
  const managerCheck = await validateManagerAssignment(context.env, { memberId: subject.member_id, role: subject.role, managerMemberId: managerId });
  if (!managerCheck.ok) {
    await reply(context, managerCheck.reason);
    return;
  }
  const after = { ...subject, manager_member_id: managerId };
  await proposeMutation(context, {
    change_id: randomId(), entity_type: "person", entity_key: subject.member_id, action: "manager-change",
    before: personSnapshot(subject), after: personSnapshot(after)
  }, `${subject.name} (${displayRole(subject.role)})\n${displayRole(command.managerRole)}: ${mention(subject.manager_member_id)} → ${mention(managerId)}`);
}

function dependencyBlockMessage(person, deps = {}) {
  const lines = [`Cannot change ${person.name || person.member_id} (${displayRole(person.role)}) while active dependencies remain.`];
  const accounts = Array.isArray(deps.accounts) ? deps.accounts : [];
  const subordinates = Array.isArray(deps.subordinates) ? deps.subordinates : [];
  if (accounts.length) lines.push(`Accounts: ${accounts.map(row => row.account).join(", ")}`);
  if (subordinates.length) lines.push(`Subordinates: ${subordinates.map(row => `${row.name || row.member_id} (${mention(row.member_id)})`).join(", ")}`);
  lines.push("Reassign these dependencies first.");
  return lines.join("\n");
}

function personSnapshot(person = {}) {
  return {
    member_id: String(person.member_id || "").trim(),
    name: String(person.name || "").trim(),
    email: String(person.email || "").trim(),
    team: String(person.team || "").trim(),
    role: String(person.role || "").trim(),
    manager_member_id: String(person.manager_member_id || "").trim(),
    active: Number(person.active) === 1 ? 1 : 0
  };
}

async function resolveOrgMemberForRole(context, memberId, expectedRole, { allowSlackFallback = true } = {}) {
  const existing = await getOrgPerson(context.env, memberId);
  if (existing) {
    if (Number(existing.active) !== 1) return { ok: false, reason: "That organization member is inactive.", person: existing, source: "d1" };
    if (expectedRole && existing.role !== expectedRole) return { ok: false, reason: `Expected ${displayRole(expectedRole)}, found ${displayRole(existing.role)}.`, person: existing, source: "d1" };
    return { ok: true, reason: "", person: existing, source: "d1" };
  }
  if (!allowSlackFallback) return { ok: false, reason: `That member is not registered as an active ${displayRole(expectedRole)} in org_people.`, person: null, source: "d1" };
  const profile = await resolveRequiredSlackProfile(context, memberId, { allowMissingEmail: true });
  if (!profile) return { ok: false, reason: "Slack profile unavailable.", person: null, source: "slack" };
  return { ok: true, reason: "", person: { member_id: profile.memberId, name: profile.name, email: profile.email, active: 1 }, source: "slack" };
}

function displayRole(role) {
  return String(role || "").replace(/_/g, " ");
}

async function resolveRequiredSlackProfile(context, memberId, { allowMissingEmail = false } = {}) {
  const resolver = typeof context?.__testGetSlackUserProfile === "function" ? context.__testGetSlackUserProfile : getSlackUserProfile;
  let profile;
  try {
    profile = await resolver(context?.env?.SLACK_BOT_TOKEN, memberId);
  } catch (error) {
    await reply(context, `I couldn't resolve that Slack member profile: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  const normalized = { memberId: String(profile?.memberId || memberId || "").trim(), name: String(profile?.name || "").trim(), email: String(profile?.email || "").trim() };
  if (!normalized.name) {
    await reply(context, "That Slack member does not have a usable name. I did not create a mapping change.");
    return null;
  }
  if (!normalized.email && !allowMissingEmail) {
    await reply(context, "That Slack profile does not expose an email address. I did not create a mapping change; update the Slack profile/permission first.");
    return null;
  }
  return normalized;
}

function extractEmail(value) {
  const matches = String(value || "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  const valid = matches.filter(isEmail);
  return String(valid.at(-1) || "").trim();
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function mention(value) {
  const id = String(value || "").trim();
  return id ? `<@${id}>` : "Not assigned";
}
function stripMention(value) {
  return extractMentionMemberId(value) || String(value || "").trim();
}
function randomId() {
  try { return crypto.randomUUID(); }
  catch { return `mapping-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}
