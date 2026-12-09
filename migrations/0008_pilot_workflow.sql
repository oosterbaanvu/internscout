-- Werkwijze voor de pilot: belgesprek, benaderde bedrijven, gespreksaanbod met betaling vooraf en een vragenlijst na het gesprek.

ALTER TABLE applications ADD COLUMN phone TEXT;
ALTER TABLE applications ADD COLUMN questions TEXT;
ALTER TABLE applications ADD COLUMN call_outcome TEXT CHECK (call_outcome IN ('serious', 'not-suitable', 'no-answer'));
ALTER TABLE applications ADD COLUMN call_note TEXT;
ALTER TABLE applications ADD COLUMN called_at TEXT;

CREATE TABLE outreach (
  id TEXT PRIMARY KEY NOT NULL,
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  company TEXT NOT NULL,
  company_key TEXT NOT NULL,
  contact TEXT,
  sent_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'reminded', 'no-response', 'declined', 'interview')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (agreement_id, company_key)
) STRICT;

CREATE TABLE interview_offers (
  id TEXT PRIMARY KEY NOT NULL,
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id),
  teaser TEXT NOT NULL,
  location TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  meeting_url TEXT,
  reveal_details TEXT NOT NULL,
  payment_url TEXT,
  price_cents INTEGER NOT NULL CHECK (price_cents BETWEEN 0 AND 500),
  token_hash TEXT NOT NULL UNIQUE,
  token_expires_at TEXT NOT NULL,
  respond_before TEXT NOT NULL,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  declined_at TEXT,
  withdrawn_at TEXT,
  paid_at TEXT,
  interview_id TEXT,
  refund_due_at TEXT,
  refunded_at TEXT
) STRICT;

CREATE INDEX interview_offers_by_agreement ON interview_offers(agreement_id, created_at);
CREATE UNIQUE INDEX interview_offers_one_open_per_place ON interview_offers(opportunity_id)
  WHERE withdrawn_at IS NULL AND declined_at IS NULL AND refund_due_at IS NULL;

ALTER TABLE interviews ADD COLUMN location TEXT;
ALTER TABLE interviews ADD COLUMN meeting_url TEXT;
ALTER TABLE interviews ADD COLUMN details TEXT;

CREATE TABLE interview_feedback (
  interview_id TEXT PRIMARY KEY NOT NULL REFERENCES interviews(id),
  submitted_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('held', 'rescheduled', 'cancelled-company', 'cancelled-student')),
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  interest TEXT CHECK (interest IN ('yes', 'maybe', 'no')),
  questions TEXT,
  notes TEXT
) STRICT;

ALTER TABLE placements ADD COLUMN amount_cents INTEGER CHECK (amount_cents BETWEEN 0 AND 5000);
ALTER TABLE placements ADD COLUMN paid_at TEXT;

-- De bedragen volgen nu uit de gespreksaanbiedingen en de plaatsing. De oude telling na gevoerde gesprekken vervalt.
DROP VIEW IF EXISTS agreement_balances;
