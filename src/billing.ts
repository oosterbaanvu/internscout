export interface RecordedBalance {
  invoiced_cents: number;
  paid_cents: number;
}

export interface Balance extends RecordedBalance {
  agreement_id: string;
  due_cents: number;
  revision: number;
  outstanding_cents: number;
  to_invoice_cents: number;
  credit_cents: number;
  invoice_credit_cents: number;
}

export async function getBalance(db: D1Database, agreementId: string): Promise<Balance | null> {
  return db.prepare('SELECT * FROM agreement_balances WHERE agreement_id = ?').bind(agreementId).first<Balance>();
}

export async function saveBalance(
  db: D1Database,
  agreementId: string,
  expected: RecordedBalance & { revision: number },
  next: RecordedBalance,
): Promise<boolean> {
  const amounts = [expected.invoiced_cents, expected.paid_cents, next.invoiced_cents, next.paid_cents];
  if (amounts.some((amount) => !Number.isInteger(amount) || amount < 0 || amount > 5000)) return false;
  if (!Number.isSafeInteger(expected.revision) || expected.revision < 0 || expected.revision === Number.MAX_SAFE_INTEGER) return false;
  if (next.paid_cents > next.invoiced_cents) return false;

  // Compare and update in one statement so concurrent forms cannot record the same invoice twice.
  const result = await db.prepare(`
    INSERT INTO billing_accounts (agreement_id, invoiced_cents, paid_cents, revision)
      SELECT agreement_id, ?1, ?2, ?6 + 1
      FROM agreement_balances
      WHERE agreement_id = ?3 AND invoiced_cents = ?4 AND paid_cents = ?5
        AND revision = ?6 AND ?1 <= MAX(due_cents, invoiced_cents)
    ON CONFLICT(agreement_id) DO UPDATE SET
      invoiced_cents = excluded.invoiced_cents,
      paid_cents = excluded.paid_cents,
      revision = excluded.revision
    WHERE billing_accounts.invoiced_cents = ?4 AND billing_accounts.paid_cents = ?5
      AND billing_accounts.revision = ?6
  `).bind(next.invoiced_cents, next.paid_cents, agreementId, expected.invoiced_cents, expected.paid_cents, expected.revision).run();
  return result.meta.changes === 1;
}
