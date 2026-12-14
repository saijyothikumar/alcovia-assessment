-- 0007_ventures_v2_and_resend_limits.sql
-- Multi-project Business Ventures (max 5 active per student), comments, completion/stop lifecycle

ALTER TABLE business_initiatives
  DROP CONSTRAINT IF EXISTS business_initiatives_student_id_key;

ALTER TABLE business_initiatives
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS stopped_reason TEXT,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

ALTER TABLE business_initiatives DROP CONSTRAINT IF EXISTS business_initiatives_status_check;
ALTER TABLE business_initiatives
  ADD CONSTRAINT business_initiatives_status_check
  CHECK (status IN ('active', 'completed', 'stopped'));

CREATE INDEX IF NOT EXISTS idx_business_initiatives_student_status
  ON business_initiatives (student_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS initiative_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id UUID NOT NULL REFERENCES business_initiatives(id) ON DELETE CASCADE,
  author_user_id UUID REFERENCES users(id),
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_initiative_comments_init
  ON initiative_comments (initiative_id, created_at ASC);

ALTER TABLE initiative_comments ENABLE ROW LEVEL SECURITY;
