CREATE TABLE opportunities (
  id TEXT PRIMARY KEY NOT NULL,
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  team TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'internscout' CHECK (source IN ('internscout', 'self', 'disclosed')),
  created_at TEXT NOT NULL,
  UNIQUE (agreement_id, id)
) STRICT;

CREATE TABLE interviews (
  id TEXT PRIMARY KEY NOT NULL,
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id),
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'held', 'rescheduled', 'cancelled')),
  token_hash TEXT UNIQUE,
  token_expires_at TEXT,
  prompted_at TEXT,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX interviews_by_opportunity_status ON interviews(opportunity_id, status);
CREATE INDEX interviews_waiting_for_followup ON interviews(scheduled_at)
  WHERE status = 'scheduled' AND prompted_at IS NULL;

CREATE TABLE placements (
  agreement_id TEXT PRIMARY KEY NOT NULL,
  opportunity_id TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  FOREIGN KEY (agreement_id, opportunity_id) REFERENCES opportunities(agreement_id, id)
) STRICT;

CREATE TABLE billing_accounts (
  agreement_id TEXT PRIMARY KEY NOT NULL REFERENCES agreements(id),
  invoiced_cents INTEGER NOT NULL DEFAULT 0 CHECK (invoiced_cents BETWEEN 0 AND 5000),
  paid_cents INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents BETWEEN 0 AND invoiced_cents),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT;

CREATE VIEW agreement_balances AS
WITH balances AS (
  SELECT agreements.id AS agreement_id,
         CASE
           WHEN agreements.consented_at IS NULL THEN 0
           WHEN EXISTS (
             SELECT 1 FROM placements
             JOIN opportunities ON opportunities.id = placements.opportunity_id
             WHERE placements.agreement_id = agreements.id AND opportunities.source = 'internscout'
           ) THEN 5000
           ELSE MIN(5000, 500 * (
             SELECT COUNT(*) FROM opportunities
             WHERE opportunities.agreement_id = agreements.id AND opportunities.source = 'internscout'
               AND EXISTS (
                 SELECT 1 FROM interviews
                 WHERE interviews.opportunity_id = opportunities.id AND interviews.status = 'held'
               )
           ))
         END AS due_cents,
         COALESCE(billing_accounts.invoiced_cents, 0) AS invoiced_cents,
         COALESCE(billing_accounts.paid_cents, 0) AS paid_cents,
         COALESCE(billing_accounts.revision, 0) AS revision
  FROM agreements LEFT JOIN billing_accounts ON billing_accounts.agreement_id = agreements.id
)
SELECT agreement_id, due_cents, invoiced_cents, paid_cents, revision,
       MAX(0, due_cents - paid_cents) AS outstanding_cents,
       MAX(0, due_cents - invoiced_cents) AS to_invoice_cents,
       MAX(0, paid_cents - due_cents) AS credit_cents,
       MAX(0, invoiced_cents - due_cents) AS invoice_credit_cents
FROM balances;
