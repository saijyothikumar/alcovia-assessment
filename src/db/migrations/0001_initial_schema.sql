-- 0001_initial_schema.sql
-- Alcovia Zero-Touch Onboarding & Engagement Engine
-- Pure PostgreSQL 13+ (core gen_random_uuid) + Supabase Supavisor compatible + RLS enabled on every table.

-- 1. Virtual Clock (domain scheduling & link expiry ONLY; never login cookies)
CREATE TABLE IF NOT EXISTS sim_clock (
  id INT PRIMARY KEY CHECK (id = 1),
  offset_ms BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE sim_clock ENABLE ROW LEVEL SECURITY;

-- 2. Users & RBAC
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'CRO', 'STUDENT')),
  password_hash TEXT NOT NULL,
  failed_login_count INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS cros (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE cros ENABLE ROW LEVEL SECURITY;

-- 3. Immutable Versioned Configs & Question Trees (zero hard deletes)
CREATE TABLE IF NOT EXISTS config_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version INT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT false,
  config_json JSONB NOT NULL,
  created_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_config_versions_single_active
  ON config_versions (is_active) WHERE is_active = true;
ALTER TABLE config_versions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS question_tree_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version INT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT false,
  tree_json JSONB NOT NULL,
  created_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_question_tree_single_active
  ON question_tree_versions (is_active) WHERE is_active = true;
ALTER TABLE question_tree_versions ENABLE ROW LEVEL SECURITY;

-- 4. Parents & Students (with per-parent timezone + quiet hours hooks)
CREATE TABLE IF NOT EXISTS parents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  quiet_hours_override JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE parents ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES parents(id),
  assigned_cro_id UUID NOT NULL REFERENCES cros(id),
  user_id UUID REFERENCES users(id),
  student_name TEXT NOT NULL,
  student_phone TEXT,
  grade TEXT,
  current_stage TEXT NOT NULL,
  stage_entered_at TIMESTAMPTZ NOT NULL,
  automation_paused BOOLEAN NOT NULL DEFAULT false,
  paused_at TIMESTAMPTZ,
  tree_version_pinned INT NOT NULL DEFAULT 1,
  reminder_count INT NOT NULL DEFAULT 0,
  streak_days INT NOT NULL DEFAULT 0,
  streak_freezes INT NOT NULL DEFAULT 1,
  apk_clicked_at TIMESTAMPTZ,
  app_installed_at TIMESTAMPTZ,
  first_login_at TIMESTAMPTZ,
  device_id TEXT,
  device_fingerprint TEXT,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_active_unique
  ON students (parent_id, lower(student_name))
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_students_stage
  ON students (current_stage, stage_entered_at)
  WHERE archived_at IS NULL;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;

-- 5. Atomic Stage Transitions & Idempotency
CREATE TABLE IF NOT EXISTS stage_transitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  trigger_source TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stage_transitions_student
  ON stage_transitions (student_id, occurred_at DESC);
ALTER TABLE stage_transitions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (scope, idem_key)
);
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;

-- 6. Single-Use Secure Tokens (only SHA-256 hash stored)
CREATE TABLE IF NOT EXISTS onboarding_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('parent_form', 'apk_install')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  opened_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_onboarding_tokens_student
  ON onboarding_tokens (student_id, purpose, created_at DESC);
ALTER TABLE onboarding_tokens ENABLE ROW LEVEL SECURITY;

-- 7. Durable Outbox & Notification Attempts
CREATE TABLE IF NOT EXISTS outbox_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  job_type TEXT NOT NULL,
  expected_stage TEXT NOT NULL,
  channel_fallback_chain JSONB NOT NULL,
  channel_attempt_index INT NOT NULL DEFAULT 0,
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('PARENT', 'STUDENT', 'CRO')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'paused', 'sent', 'failed', 'superseded', 'dead_letter')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  run_at TIMESTAMPTZ NOT NULL,
  locked_until TIMESTAMPTZ,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outbox_due
  ON outbox_jobs (run_at, id)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS idx_outbox_student
  ON outbox_jobs (student_id, created_at DESC);
ALTER TABLE outbox_jobs ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS notification_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_job_id UUID REFERENCES outbox_jobs(id),
  student_id UUID NOT NULL REFERENCES students(id),
  recipient_role TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'email', 'cro_inbox', 'in_app')),
  recipient_address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'held_quiet_hours', 'bounced', 'invalid_number', 'superseded')),
  subject_or_preview TEXT NOT NULL,
  body TEXT NOT NULL,
  error_code TEXT,
  scheduled_for TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_student
  ON notification_attempts (student_id, created_at DESC);
ALTER TABLE notification_attempts ENABLE ROW LEVEL SECURITY;

-- 8. Needs Attention Queue
CREATE TABLE IF NOT EXISTS needs_attention (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  summary TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'snoozed', 'resolved')),
  snoozed_until TIMESTAMPTZ,
  resolved_by TEXT,
  resolved_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_needs_attention_open
  ON needs_attention (severity, created_at DESC)
  WHERE status = 'open';
ALTER TABLE needs_attention ENABLE ROW LEVEL SECURITY;

-- 9. Adaptive Onboarding Answers & Stage 6 Engagement Logs (soft-superseded only)
CREATE TABLE IF NOT EXISTS student_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  tree_version INT NOT NULL,
  node_id TEXT NOT NULL,
  answer_json JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  superseded_at TIMESTAMPTZ,
  answered_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_student_answers_active
  ON student_answers (student_id, tree_version, is_active);
ALTER TABLE student_answers ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS engagement_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  log_type TEXT NOT NULL CHECK (log_type IN ('study_health', 'mentor_session')),
  log_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted', 'missed', 'streak_frozen', 'attended')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_engagement_student_date
  ON engagement_logs (student_id, log_date DESC);
ALTER TABLE engagement_logs ENABLE ROW LEVEL SECURITY;

-- 10. Tamper-Evident Append-Only Hash-Chained Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  diff_json JSONB,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % is prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();
