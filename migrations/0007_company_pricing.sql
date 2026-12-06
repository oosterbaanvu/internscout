ALTER TABLE agreements ADD COLUMN charge_per_company INTEGER NOT NULL DEFAULT 0
  CHECK (charge_per_company IN (0, 1));

ALTER TABLE opportunities ADD COLUMN company TEXT;
ALTER TABLE opportunities ADD COLUMN company_key TEXT;

DROP VIEW agreement_balances;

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
           WHEN agreements.charge_per_company = 1 THEN MIN(5000, 500 * (
             SELECT COUNT(DISTINCT opportunities.company_key) FROM interviews
             JOIN opportunities ON opportunities.id = interviews.opportunity_id
             WHERE opportunities.agreement_id = agreements.id
               AND opportunities.source = 'internscout' AND interviews.status = 'held'
           ))
           WHEN agreements.charge_unit = 'interview' THEN MIN(5000, 500 * (
             SELECT COUNT(*) FROM interviews
             JOIN opportunities ON opportunities.id = interviews.opportunity_id
             WHERE opportunities.agreement_id = agreements.id
               AND opportunities.source = 'internscout' AND interviews.status = 'held'
           ))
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
