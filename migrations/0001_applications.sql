CREATE TABLE applications (
  id TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL,
  stored_at TEXT,
  payload_sha256 TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  study_program TEXT NOT NULL,
  institution TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('hbo', 'wo')),
  linkedin_url TEXT,
  cv_key TEXT NOT NULL UNIQUE,
  cv_filename TEXT NOT NULL,
  cv_sha256 TEXT NOT NULL,
  placement_type TEXT NOT NULL CHECK (placement_type IN ('meewerkstage', 'onderzoeksstage', 'afstudeeropdracht', 'masterthesis')),
  subject TEXT NOT NULL,
  start_period TEXT NOT NULL,
  duration TEXT NOT NULL,
  region TEXT NOT NULL,
  transport TEXT NOT NULL CHECK (transport IN ('fiets', 'ov', 'auto', 'combinatie', 'anders')),
  max_travel_minutes INTEGER NOT NULL CHECK (max_travel_minutes BETWEEN 0 AND 240),
  education_requirements TEXT,
  current_applications TEXT,
  motivation TEXT NOT NULL,
  introduction_requested_at TEXT,
  email_sent_at TEXT,
  email_lock_until TEXT,
  email_first_attempt_at TEXT,
  email_next_attempt_at TEXT
);

CREATE INDEX applications_stored_at ON applications (stored_at DESC);
CREATE INDEX applications_pending_email ON applications (email_next_attempt_at) WHERE stored_at IS NOT NULL AND email_sent_at IS NULL;
