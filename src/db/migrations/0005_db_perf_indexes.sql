-- 0005_db_perf_indexes.sql
-- Composite & partial indexes for Supavisor/Postgres O(log N) queries on
-- per-student audit logs, CRO scoped queues, queued outbox jobs, active alerts, and reset tokens.

CREATE INDEX IF NOT EXISTS idx_audit_logs_target_id_desc
  ON audit_logs (target_id, id DESC);

CREATE INDEX IF NOT EXISTS idx_students_active_cro_stage_entered
  ON students (assigned_cro_id, stage_entered_at DESC)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_outbox_jobs_student_queued_run
  ON outbox_jobs (student_id, run_at ASC)
  WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS idx_needs_attention_student_active
  ON needs_attention (student_id, status)
  WHERE status IN ('open', 'snoozed');

CREATE INDEX IF NOT EXISTS idx_onboarding_tokens_user_purpose
  ON onboarding_tokens (user_id, purpose, created_at DESC)
  WHERE user_id IS NOT NULL;
