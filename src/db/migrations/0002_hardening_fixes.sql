-- 0002_hardening_fixes.sql
-- Addresses M0 brutal audit findings:
-- 1. users.token_version for immediate session revocation on lock/archive/logout
-- 2. notification_attempts status CHECK (+released, +coalesced) + recipient_role CHECK
-- 3. audit_logs concurrency uniqueness (prev_hash, entry_hash), search_path hardening, TRUNCATE protection
-- 4. parents lower(email) unique index; students enrollment_tier, payment_id, active user index, stage CHECK & tree FK
-- 5. outbox_jobs dedup_key + running/paused indexes; engagement_logs & student_answers partial unique indexes; needs_attention indexes

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;

ALTER TABLE parents DROP CONSTRAINT IF EXISTS parents_email_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_parents_email_lower ON parents (lower(email));

ALTER TABLE students
  ADD COLUMN IF NOT EXISTS enrollment_tier TEXT NOT NULL DEFAULT 'trial',
  ADD COLUMN IF NOT EXISTS payment_id TEXT;

ALTER TABLE students DROP CONSTRAINT IF EXISTS chk_students_enrollment_tier;
ALTER TABLE students
  ADD CONSTRAINT chk_students_enrollment_tier CHECK (enrollment_tier IN ('trial', 'paid'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_payment_id
  ON students (payment_id) WHERE payment_id IS NOT NULL;

DROP INDEX IF EXISTS idx_students_active_unique;
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_active_unique
  ON students (parent_id, lower(btrim(student_name)))
  WHERE archived_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_active_user
  ON students (user_id)
  WHERE user_id IS NOT NULL AND archived_at IS NULL;

ALTER TABLE students DROP CONSTRAINT IF EXISTS chk_students_stage;
ALTER TABLE students
  ADD CONSTRAINT chk_students_stage CHECK (
    current_stage IN (
      'TRIGGERED',
      'PARENT_LINK_SENT',
      'PARENT_FORM_COMPLETED',
      'APK_LINK_SENT',
      'APP_INSTALLED',
      'FIRST_LOGIN_DONE',
      'ADAPTIVE_ONBOARDED',
      'ACTIVE_ENGAGED',
      'ESCALATED_TO_CRO',
      'ARCHIVED'
    )
  );

ALTER TABLE students DROP CONSTRAINT IF EXISTS fk_students_tree_version;
ALTER TABLE students
  ADD CONSTRAINT fk_students_tree_version
  FOREIGN KEY (tree_version_pinned) REFERENCES question_tree_versions(version);

ALTER TABLE stage_transitions DROP CONSTRAINT IF EXISTS chk_stage_transitions_to;
ALTER TABLE stage_transitions
  ADD CONSTRAINT chk_stage_transitions_to CHECK (
    to_stage IN (
      'TRIGGERED',
      'PARENT_LINK_SENT',
      'PARENT_FORM_COMPLETED',
      'APK_LINK_SENT',
      'APP_INSTALLED',
      'FIRST_LOGIN_DONE',
      'ADAPTIVE_ONBOARDED',
      'ACTIVE_ENGAGED',
      'ESCALATED_TO_CRO',
      'ARCHIVED'
    )
  );

ALTER TABLE outbox_jobs
  ADD COLUMN IF NOT EXISTS dedup_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_outbox_dedup_key
  ON outbox_jobs (dedup_key) WHERE dedup_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_outbox_running_lease
  ON outbox_jobs (locked_until) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS idx_outbox_paused_student
  ON outbox_jobs (student_id) WHERE status = 'paused';

ALTER TABLE notification_attempts DROP CONSTRAINT IF EXISTS notification_attempts_status_check;
ALTER TABLE notification_attempts
  ADD CONSTRAINT notification_attempts_status_check CHECK (
    status IN ('sent', 'failed', 'held_quiet_hours', 'released', 'coalesced', 'bounced', 'invalid_number', 'superseded')
  );

ALTER TABLE notification_attempts DROP CONSTRAINT IF EXISTS chk_notification_recipient_role;
ALTER TABLE notification_attempts
  ADD CONSTRAINT chk_notification_recipient_role CHECK (
    recipient_role IN ('PARENT', 'STUDENT', 'CRO')
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_needs_attention_active_dedup
  ON needs_attention (student_id, category)
  WHERE status IN ('open', 'snoozed');
CREATE INDEX IF NOT EXISTS idx_needs_attention_snoozed
  ON needs_attention (snoozed_until)
  WHERE status = 'snoozed';

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_answers_single_active
  ON student_answers (student_id, tree_version, node_id)
  WHERE is_active = true;

ALTER TABLE student_answers DROP CONSTRAINT IF EXISTS fk_student_answers_tree_version;
ALTER TABLE student_answers
  ADD CONSTRAINT fk_student_answers_tree_version
  FOREIGN KEY (tree_version) REFERENCES question_tree_versions(version);

CREATE UNIQUE INDEX IF NOT EXISTS idx_engagement_daily_study_unique
  ON engagement_logs (student_id, log_date)
  WHERE log_type = 'study_health';

ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS uq_audit_logs_prev_hash;
ALTER TABLE audit_logs ADD CONSTRAINT uq_audit_logs_prev_hash UNIQUE (prev_hash);

ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS uq_audit_logs_entry_hash;
ALTER TABLE audit_logs ADD CONSTRAINT uq_audit_logs_entry_hash UNIQUE (entry_hash);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % is prohibited', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_audit_log_mutation();
