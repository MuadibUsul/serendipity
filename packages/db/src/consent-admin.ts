import { CONSENT_POLICY_VERSION, FLOWS, SCOPES } from "@serendipity/consent";
import type { ScopeId } from "@serendipity/consent";

import { inAuditedTransaction } from "./audit.js";
import type { TransactionPool } from "./audit.js";
import type { Queryable } from "./queryable.js";

export interface ConsentScopeStatus {
  readonly scope: ScopeId;
  readonly version: number;
  readonly minimumVersion: number;
  readonly description: string;
  readonly granted: boolean;
  readonly grantedAt: Date | null;
}

export interface ConsentAdminRepository {
  listForUser(userId: string): Promise<ConsentScopeStatus[]>;
  grant(
    userId: string,
    scope: ScopeId,
    now: Date,
    context?: { traceId?: string },
  ): Promise<ConsentScopeStatus>;
  revoke(
    userId: string,
    scope: ScopeId,
    now: Date,
    context?: { traceId?: string },
  ): Promise<ConsentScopeStatus>;
}

interface GrantRow {
  scope: string;
  version: number;
  granted_at: Date;
}

const SCOPE_IDS = Object.keys(SCOPES) as ScopeId[];

async function readAll(db: Queryable, userId: string): Promise<ConsentScopeStatus[]> {
  const { rows } = await db.query<GrantRow>(
    `SELECT scope, version, granted_at FROM app.consent_grants
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
  return SCOPE_IDS.map((scope) => {
    const spec = SCOPES[scope];
    const matching = rows.filter((r) => r.scope === scope && r.version >= spec.minimumVersion);
    const earliest = matching.reduce<Date | null>(
      (min, row) => (min === null || row.granted_at < min ? row.granted_at : min),
      null,
    );
    return {
      scope,
      version: spec.version,
      minimumVersion: spec.minimumVersion,
      description: spec.description,
      granted: matching.length > 0,
      grantedAt: earliest,
    };
  });
}

export function pgConsentAdminRepository(
  pool: TransactionPool & Queryable,
): ConsentAdminRepository {
  return {
    listForUser: (userId) => readAll(pool, userId),

    grant: (userId, scope, now, context = {}) =>
      inAuditedTransaction(
        pool,
        async (tx) => {
          const spec = SCOPES[scope];
          const flows = FLOWS.filter((flow) => flow.scope === scope);
          for (const flow of flows) {
            await tx.db.query(
              `UPDATE app.consent_grants
               SET revoked_at = GREATEST($5, granted_at)
               WHERE user_id = $1 AND scope = $2 AND purpose = $3 AND recipient_class = $4
                 AND revoked_at IS NULL AND version < $6`,
              [userId, scope, flow.purpose, flow.recipient, now, spec.version],
            );
            await tx.db.query(
              `INSERT INTO app.consent_grants
                 (user_id, scope, recipient_class, purpose, version, granted_at)
               VALUES ($1, $2, $3, $4, $5, $6)
               ON CONFLICT (user_id, scope, recipient_class, purpose) WHERE revoked_at IS NULL
               DO NOTHING`,
              [userId, scope, flow.recipient, flow.purpose, spec.version, now],
            );
          }
          await tx.audit({
            actorType: "user",
            actorId: userId,
            action: "consent.grant.granted",
            objectType: "user",
            objectId: userId,
            policyVersion: CONSENT_POLICY_VERSION,
            metadata: { scope, version: spec.version },
          });
          const statuses = await readAll(tx.db, userId);
          const found = statuses.find((item) => item.scope === scope);
          if (found === undefined) throw new Error(`consent: unknown scope ${scope}`);
          return found;
        },
        context,
      ),

    revoke: (userId, scope, now, context = {}) =>
      inAuditedTransaction(
        pool,
        async (tx) => {
          await tx.db.query(
            `UPDATE app.consent_grants
             SET revoked_at = GREATEST($3, granted_at)
             WHERE user_id = $1 AND scope = $2 AND revoked_at IS NULL`,
            [userId, scope, now],
          );
          if (scope === "dietary_restrictions") {
            // Sensitive facts without consent are purged from open drafts immediately.
            await tx.db.query(
              `DELETE FROM app.profile_facts pf
               USING app.profile_versions pv
               WHERE pf.profile_version_id = pv.id
                 AND pv.user_id = $1
                 AND pv.approval_state = 'draft'
                 AND pf.key = 'date.dietary_restrictions'`,
              [userId],
            );
          }
          await tx.audit({
            actorType: "user",
            actorId: userId,
            action: "consent.grant.revoked",
            objectType: "user",
            objectId: userId,
            policyVersion: CONSENT_POLICY_VERSION,
            metadata: { scope },
          });
          const statuses = await readAll(tx.db, userId);
          const found = statuses.find((item) => item.scope === scope);
          if (found === undefined) throw new Error(`consent: unknown scope ${scope}`);
          return found;
        },
        context,
      ),
  };
}
