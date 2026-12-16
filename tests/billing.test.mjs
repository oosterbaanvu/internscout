import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { getBalance, saveBalance } from '../src/billing.ts';

const migration = readFileSync(new URL('../migrations/0003_workflow.sql', import.meta.url), 'utf8');
const interviewPricing = readFileSync(new URL('../migrations/0005_interview_pricing.sql', import.meta.url), 'utf8');
const companyPricing = readFileSync(new URL('../migrations/0007_company_pricing.sql', import.meta.url), 'utf8');
const companyPrice = readFileSync(new URL('../migrations/0008_company_price.sql', import.meta.url), 'utf8');
const time = '2026-03-16T12:00:00.000Z';

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec('CREATE TABLE agreements (id TEXT PRIMARY KEY NOT NULL, consented_at TEXT) STRICT');
  sqlite.exec(migration);
  sqlite.prepare('INSERT INTO agreements VALUES (?, ?)').run('active', time);
  sqlite.prepare('INSERT INTO agreements VALUES (?, ?)').run('waiting', null);
  sqlite.exec(interviewPricing);
  sqlite.exec(companyPricing);
  sqlite.exec(companyPrice);

  return {
    sqlite,
    db: {
      prepare(sql) {
        const statement = sqlite.prepare(sql);
        return {
          bind(...args) {
            return {
              async first() { return statement.get(...args) ?? null; },
              async run() { return { meta: { changes: statement.run(...args).changes } }; },
            };
          },
        };
      },
    },
  };
}

function addOpportunity(sqlite, id, agreement = 'active', source = 'internscout', company = null) {
  sqlite.prepare('INSERT INTO opportunities (id, agreement_id, team, title, source, created_at, company, company_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, agreement, 'Team', 'Stage', source, time, company, company);
}

function addInterview(sqlite, id, opportunity, status) {
  sqlite.prepare(`INSERT INTO interviews (id, opportunity_id, scheduled_at, status, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(id, opportunity, time, status, time);
}

test('only held interviews for distinct InternScout opportunities count, up to 50 euros', async (t) => {
  const { db, sqlite } = fixture(t);
  addOpportunity(sqlite, 'team1');
  for (const status of ['scheduled', 'rescheduled', 'cancelled']) addInterview(sqlite, status, 'team1', status);
  addOpportunity(sqlite, 'self', 'active', 'self');
  addOpportunity(sqlite, 'disclosed', 'active', 'disclosed');
  addOpportunity(sqlite, 'pending', 'waiting');
  for (const id of ['self', 'disclosed', 'pending']) addInterview(sqlite, `held-${id}`, id, 'held');
  assert.equal((await getBalance(db, 'active')).due_cents, 0);
  assert.equal((await getBalance(db, 'waiting')).due_cents, 0);

  addInterview(sqlite, 'first-round', 'team1', 'held');
  addInterview(sqlite, 'second-round', 'team1', 'held');
  assert.equal((await getBalance(db, 'active')).due_cents, 500);

  for (let i = 2; i <= 11; i++) {
    addOpportunity(sqlite, `team${i}`);
    addInterview(sqlite, `interview${i}`, `team${i}`, 'held');
  }
  assert.equal((await getBalance(db, 'active')).due_cents, 5000);
});

test('approved placement accounts for open invoices and paid amounts', async (t) => {
  const { db, sqlite } = fixture(t);
  for (let i = 1; i <= 3; i++) {
    addOpportunity(sqlite, `team${i}`);
    addInterview(sqlite, `interview${i}`, `team${i}`, 'held');
  }
  const empty = { invoiced_cents: 0, paid_cents: 0, revision: 0 };
  const invoiced = { invoiced_cents: 1500, paid_cents: 500 };
  assert.equal(await saveBalance(db, 'active', empty, { invoiced_cents: 2000, paid_cents: 0 }), false);
  assert.equal(await saveBalance(db, 'active', empty, invoiced), true);
  assert.equal(await saveBalance(db, 'active', empty, invoiced), false);

  addOpportunity(sqlite, 'self', 'active', 'self');
  sqlite.prepare('INSERT INTO placements VALUES (?, ?, ?)').run('active', 'self', time);
  assert.equal((await getBalance(db, 'active')).due_cents, 1500);
  sqlite.prepare('UPDATE placements SET opportunity_id = ? WHERE agreement_id = ?').run('team1', 'active');
  const placed = await getBalance(db, 'active');
  assert.equal(placed.due_cents, 5000);
  assert.equal(placed.paid_cents, 500);
  assert.equal(placed.outstanding_cents, 4500);
  assert.equal(placed.to_invoice_cents, 3500);
  assert.equal(await saveBalance(db, 'active', placed, { invoiced_cents: 5500, paid_cents: 0 }), false);
  assert.throws(() => sqlite.prepare('INSERT INTO placements VALUES (?, ?, ?)').run('waiting', 'team1', time), /foreign key/i);
});

test('corrections expose overpayment and credit without creating a new invoice', async (t) => {
  const { db, sqlite } = fixture(t);
  addOpportunity(sqlite, 'team1');
  addInterview(sqlite, 'mistaken', 'team1', 'held');
  const empty = { invoiced_cents: 0, paid_cents: 0, revision: 0 };
  const paid = { invoiced_cents: 500, paid_cents: 500 };
  assert.equal(await saveBalance(db, 'active', empty, paid), true);

  sqlite.prepare('UPDATE interviews SET status = ? WHERE id = ?').run('cancelled', 'mistaken');
  const corrected = await getBalance(db, 'active');
  assert.equal(corrected.due_cents, 0);
  assert.equal(corrected.to_invoice_cents, 0);
  assert.equal(corrected.outstanding_cents, 0);
  assert.equal(corrected.credit_cents, 500);
  assert.equal(corrected.invoice_credit_cents, 500);
  assert.equal(await saveBalance(db, 'active', corrected, empty), true);
  assert.equal((await getBalance(db, 'active')).credit_cents, 0);

  sqlite.prepare('UPDATE interviews SET status = ? WHERE id = ?').run('held', 'mistaken');
  assert.equal(await saveBalance(db, 'active', empty, paid), false);
  assert.equal((await getBalance(db, 'active')).revision, 2);
});

test('new agreements include each held interview, including rounds for the same opportunity', async (t) => {
  const { db, sqlite } = fixture(t);
  sqlite.prepare('INSERT INTO agreements (id, consented_at, charge_unit) VALUES (?, ?, ?)').run('new', time, 'interview');
  addOpportunity(sqlite, 'team', 'new');
  addInterview(sqlite, 'cancelled-round', 'team', 'cancelled');
  assert.equal((await getBalance(db, 'new')).due_cents, 0);
  for (let round = 1; round <= 11; round++) addInterview(sqlite, `round-${round}`, 'team', 'held');
  assert.equal((await getBalance(db, 'new')).due_cents, 5000);
});

test('earlier company agreements keep 5 euros per company', async (t) => {
  const { db, sqlite } = fixture(t);
  sqlite.prepare('INSERT INTO agreements (id, consented_at, charge_per_company) VALUES (?, ?, 1)').run('company', time);
  addOpportunity(sqlite, 'team1', 'company', 'internscout', 'company one');
  addOpportunity(sqlite, 'team2', 'company', 'internscout', 'company one');
  addOpportunity(sqlite, 'team3', 'company', 'internscout', 'company two');
  addInterview(sqlite, 'round1', 'team1', 'held');
  addInterview(sqlite, 'round2', 'team1', 'held');
  addInterview(sqlite, 'round3', 'team2', 'held');
  assert.equal((await getBalance(db, 'company')).due_cents, 500);
  addInterview(sqlite, 'round4', 'team3', 'held');
  assert.equal((await getBalance(db, 'company')).due_cents, 1000);
  assert.equal(await saveBalance(db, 'company', { invoiced_cents: 0, paid_cents: 0, revision: 0 },
    { invoiced_cents: 1000, paid_cents: 1000 }), true);
  sqlite.prepare('INSERT INTO placements VALUES (?, ?, ?)').run('company', 'team3', time);
  assert.equal((await getBalance(db, 'company')).to_invoice_cents, 4000);
});

test('new company agreements charge 10 euros per company, up to 50 euros', async (t) => {
  const { db, sqlite } = fixture(t);
  sqlite.prepare('INSERT INTO agreements (id, consented_at, charge_per_company, company_price_cents) VALUES (?, ?, 1, 1000)').run('ten', time);
  addOpportunity(sqlite, 'team1', 'ten', 'internscout', 'company one');
  addOpportunity(sqlite, 'team2', 'ten', 'internscout', 'company one');
  addInterview(sqlite, 'round1', 'team1', 'held');
  addInterview(sqlite, 'round2', 'team2', 'held');
  assert.equal((await getBalance(db, 'ten')).due_cents, 1000);
  for (let i = 2; i <= 6; i++) {
    addOpportunity(sqlite, `other${i}`, 'ten', 'internscout', `company ${i}`);
    addInterview(sqlite, `held${i}`, `other${i}`, 'held');
  }
  assert.equal((await getBalance(db, 'ten')).due_cents, 5000);
  sqlite.prepare('INSERT INTO placements VALUES (?, ?, ?)').run('ten', 'team1', time);
  assert.equal((await getBalance(db, 'ten')).due_cents, 5000);
});
