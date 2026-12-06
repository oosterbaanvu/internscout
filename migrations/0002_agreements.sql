CREATE TABLE agreements (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id),
  token_hash TEXT NOT NULL UNIQUE,
  token_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL CHECK (end_date >= start_date),
  profile TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  consented_at TEXT,
  start_during_cooling_off INTEGER NOT NULL DEFAULT 0 CHECK (start_during_cooling_off IN (0, 1)),
  change_requested_at TEXT,
  change_note TEXT,
  superseded_at TEXT
);

CREATE UNIQUE INDEX agreements_current_application ON agreements(application_id) WHERE superseded_at IS NULL;

CREATE TRIGGER agreements_immutable_after_consent
BEFORE UPDATE ON agreements
WHEN OLD.consented_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'The accepted agreement is immutable');
END;

CREATE TABLE workflow_mail (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('offer', 'acceptance', 'followup')),
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  interview_id TEXT,
  recipient TEXT,
  subject TEXT NOT NULL,
  body TEXT,
  created_at TEXT NOT NULL,
  next_attempt_at TEXT NOT NULL,
  lease_until TEXT,
  sent_at TEXT,
  cancelled_at TEXT,
  failed_at TEXT
);

CREATE INDEX workflow_mail_pending ON workflow_mail(next_attempt_at)
WHERE sent_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL;

CREATE TABLE workflow_mutations (
  id TEXT PRIMARY KEY NOT NULL,
  attempt TEXT NOT NULL
);
