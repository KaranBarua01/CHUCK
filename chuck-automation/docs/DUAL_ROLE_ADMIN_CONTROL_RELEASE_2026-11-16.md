# CHUCK dual-role administration — security and release

**State:** feature branch; production deployment and D1 activation not included.

## Role contract
- Exactly one operational `org_people.role` (SDR, ATL, TL, COE, COE_ATL, COE_TL, APM, PM).
- Optional SECOND app role: `ADMIN` (read-only Admin Control) or `SUPER_ADMIN` (audited Admin Control writes). Both cannot be held as two separate app roles. Active base `lynx.admin` is a prerequisite for SUPER_ADMIN, not a third role.
- Karan (`U0AVDCE4CNB`) and Humayun (`U0BGWJ4LFBM`) keep operational records unchanged and are the only allowed Super Admin candidates.
- Ordinary TL, ATL and other operational roles do not grant mapping or employee administration. Existing QBO approval remains a separate operational action.

## Application writes
- The existing CHUCK private service endpoint accepts `person.access` with `patch: { access_role: 'NONE'|'ADMIN'|'SUPER_ADMIN' }`.
- Live Super Admin identity/OTP verification, short signed LYNX proposal, reason, expected version and request ID are mandatory.
- New `chuck-automation/migrations/lynx-admin-dual-role-002.sql` installs a CAS record for each administrative-role change. D1 batch adds version CAS, guarded immutable audit, role grants, OTP session revocation and mapping audit.
- Existing Super Admin revocation requires a separate emergency security process rather than accidental downgrade in the generic editor.
- No arbitrary third Super Admin can be issued.

## Activation prerequisites (currently NOT met)
Development Controller production D1 read-only report #43880588961:
- Karan: verified active OTP identity and base admin grant, but organization record not confirmed active.
- Humayun: organization record active, but no LYNX OTP identity or base admin grant.
- Full-grant and CHUCK mapping audit migrations absent.

Back up `injcoedb`, reconcile Karan's real CHUCK operational row (do not assume role), verify Humayun's OTP enrollment and base grant, apply full-grant 004 / owner 005 / second-person 006 / CHUCK audit 001 / dual-role 002, then configure shared server-only bridge secret in both Workers. Test two OTP logins and an independently audited noncritical change before explicitly enabling `CHUCK_LYNX_ADMIN_BRIDGE_ENABLED`, `CHUCK_LYNX_ADMIN_WRITES_ENABLED`, `LYNX_ADMIN_FULL_WRITES_ENABLED`. Keep QBO write flag separate until source guards are verified.

**No existing employee roles are migrated or altered by this feature branch.**
