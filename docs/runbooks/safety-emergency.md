# Runbook: Safety Reports, Holds & Emergencies

Owner: Trust & Safety On-Call. Applies to: North America launch (`US / Canada`) & regional pilots.
Related: [ADR-0022](../adr/0022-reports-and-bans.md), [`production-go-live.md`](production-go-live.md).

The platform never issues a permanent human verdict automatically. Automated safeguards place immediate protective holds and isolate both accounts; a trained human reviewer decides and records an audited reason.

---

## 1. Someone Is in Immediate Physical Danger

1. The in-app **Safety Help** sheet displays local emergency numbers (**911** in North America; **110** police / **120** ambulance in mainland China). Instruct the person to call emergency services and alert partner venue staff immediately—Serendip is not an emergency dispatch service.
2. If the participant contacts Trust & Safety during or immediately after a date, stay with them on the support channel until they confirm they are in a safe location or emergency services take over.
3. Locate or file the associated date report and escalate immediately under §2 as a P0 High-Risk case.

---

## 2. P0 High-Risk Reports (`threat_or_violence`, `sexual_misconduct`, `stalking`, `minor_suspected`)

### Automated Protective Actions Already Applied on Submission

- The reported account is immediately held from matching (`users.match_hold_at`).
- Shared chat and contact exchange between the two participants are permanently closed.
- A permanent bilateral block (`user_blocks`) prevents the pair from ever matching again.

### On-Call SLA: Decide Within **2 Hours**

1. Authenticate into the **Serendip Operations & Trust Console** (`@serendipity/admin`) using either a registered staff phone (`user_id` listed in `ADMIN_USER_IDS`) or a rotated break-glass bearer token (`ADMIN_OPERATOR_TOKENS >= 32 bytes`), verified live via `GET /v1/admin/me`. Open the oldest `open` P0 ticket in the **Trust & Safety Queue** (`GET /v1/admin/reports`, pseudonymous `usr_<10hex>` references only).
2. Review the report category, date/venue context, and reporter details. Request clarification from the reporter **only** through official Serendip support channels (`support@meetserendip.com` or in-app ticket)—never from a personal phone or personal email.
3. Execute an audited decision via `POST /v1/admin/reports/:id/resolve` (requires mandatory operator audit reason of **8–500 characters** + double-action confirmation for critical actions):
   - `uphold` / `suspend` — credible high-risk violation. Transitions report to `actioned`, suspends the reported account (revokes sessions, blocks sign-in and chat), and sets the reporter's status view (`GET /v1/me/reports`) to `handled`.
   - `under_review` — requires corroboration before final verdict. Keeps report `open` with `review_stage: "under_review"` while enforcing an active protective match hold on the subject.
   - `warn` — confirmed minor policy breach. Transitions report to `actioned`, records formal warning, and releases the temporary match hold (pair block remains permanent).
   - `dismiss` — unfounded report. Transitions report to `dismissed` and releases the match hold (pair block remains permanent).
4. **Venue or Emergency Date Cancellation (`POST /v1/admin/dates/:id/force-majeure`):** If a venue emergency or safety incident requires cancelling an active confirmed date, trigger **Force-Majeure 100% Refund** (`reason` 8–500 chars) from the **Dates & Invites** tab to refund 100% of all paid AA orders (`tier: "full_force_majeure"`) and notify participants via lock-screen-safe push notifications.
5. **`minor_suspected` Rule:** Always choose `uphold` (`suspend`) immediately pending verification audit with our licensed 18+ KYC provider.
6. **Law Enforcement & Shift Audit Export:** If a report describes criminal conduct, inform the reporter how to contact local police. Disclose platform records to law enforcement **only** upon valid legal process reviewed by legal counsel. Export shift actions via **Export Audit CSV / JSON** at shift handoff.

---

## 3. P1 Standard Reports (`harassment`, `fake_identity`, `scam`, `no_show`, `inappropriate_content`, `felt_unsafe`, `other`)

- **On-Call SLA:** Decide within **72 hours (3 days)**.
- Standard reports permanently block the pair from future matching immediately upon submission, without placing an automatic global match hold prior to human review.

---

## 4. Appeals & Two-Person Separation of Duties

A suspended user cannot sign into the app and submits appeals via `support@meetserendip.com`.

1. Log the user's written statement verbatim in the appeal record (`recordAppeal`).
2. **Separation of Duties:** A **different** Trust & Safety reviewer from the operator who issued the initial suspension must decide within **7 days**:
   - `upheld` — suspension remains active.
   - `overturned` — transitions report to `overturned` and restores the account to `active` (unless an independent suspension from another report still stands).
3. Notify the appellant of the outcome (`upheld` or `overturned`) via `support@meetserendip.com`.

---

## 5. Strict Confidentiality Rules (What We Never Do)

- **Never** tell a reported or appealing user who reported them, which date triggered a multi-date hold if avoidable, or quote the report text.
- **Never** tell the reporter what disciplinary action was taken against the other person's account (reporters see only `received` -> `handled`).
- **Never** contact any user off-platform using personal accounts or export unredacted PII to local workstations.
- **Never** store raw government ID images during age-verification escalations—re-verify exclusively via signed KYC provider sessions.
