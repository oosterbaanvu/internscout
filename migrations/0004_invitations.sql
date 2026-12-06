CREATE TABLE invitations (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id),
  student_key TEXT NOT NULL,
  placement_type TEXT NOT NULL,
  region TEXT NOT NULL,
  interview_date TEXT,
  interview_time TEXT,
  company TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  original_invitation TEXT NOT NULL,
  confirmed_at INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_expires_at INTEGER NOT NULL,
  outcome TEXT CHECK (outcome IN ('held', 'offer', 'accepted', 'approval_pending', 'placed', 'independent', 'declined')),
  outcome_at INTEGER,
  UNIQUE (id, student_key)
) STRICT;

CREATE INDEX invitations_by_student ON invitations(student_key, confirmed_at);

CREATE TABLE invitation_placements (
  student_key TEXT PRIMARY KEY NOT NULL,
  invitation_id TEXT NOT NULL,
  school_approval TEXT NOT NULL CHECK (school_approval IN ('approved', 'not_required')),
  confirmed_at INTEGER NOT NULL,
  FOREIGN KEY (invitation_id, student_key) REFERENCES invitations(id, student_key)
) STRICT;

CREATE TABLE invitation_orders (
  id TEXT PRIMARY KEY NOT NULL,
  student_key TEXT NOT NULL,
  invitation_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'placement')),
  amount_cents INTEGER NOT NULL CHECK (
    (kind = 'access' AND amount_cents = 500) OR (kind = 'placement' AND amount_cents = 4500)
  ),
  agreement_copy TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  direct_delivery INTEGER NOT NULL CHECK (direct_delivery IN (0, 1)),
  callback_path TEXT NOT NULL,
  checkout_attempt TEXT NOT NULL,
  attempt_at INTEGER NOT NULL,
  checkout_session TEXT UNIQUE,
  payment_intent TEXT UNIQUE,
  paid_at INTEGER,
  refunded_at INTEGER,
  UNIQUE (student_key, kind),
  FOREIGN KEY (invitation_id, student_key) REFERENCES invitations(id, student_key)
) STRICT;

CREATE TRIGGER invitation_order_agreement_immutable
BEFORE UPDATE OF student_key, invitation_id, kind, amount_cents, agreement_copy, terms_version, accepted_at, direct_delivery ON invitation_orders
BEGIN
  SELECT RAISE(ABORT, 'The invitation order agreement is immutable');
END;

CREATE TABLE invitation_mail (
  id TEXT PRIMARY KEY NOT NULL,
  recipient TEXT,
  subject TEXT NOT NULL,
  body TEXT,
  created_at INTEGER NOT NULL,
  first_attempt_at INTEGER,
  next_attempt_at INTEGER,
  lease_until INTEGER,
  sent_at INTEGER
) STRICT;

CREATE INDEX invitation_mail_pending ON invitation_mail(created_at)
  WHERE sent_at IS NULL;
