-- 0003_m2_rate_limit_and_audit_real_ts.sql
-- Adds real wall-clock timestamp on audit_logs for VirtualClock-independent rate limiting
-- and an IP-throttling table for /api/auth/login.

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS real_created_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_action_real_ts
  ON audit_logs (actor_id, action, real_created_at DESC);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  ip_hash TEXT PRIMARY KEY,
  attempt_count INT NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL
);
ALTER TABLE auth_rate_limits ENABLE ROW LEVEL SECURITY;
