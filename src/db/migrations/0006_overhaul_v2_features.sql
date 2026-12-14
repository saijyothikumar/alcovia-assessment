-- 0006_overhaul_v2_features.sql
-- Adds:
-- 1. Readable CRO/Parent IDs (CRO-001, PAR-001), CRO capacity & work-shift hours
-- 2. Parent preferred channel & companion passkey
-- 3. Student buyer_role (parent/teen), targeted config_version_pinned, weekly_availability_json, device_precheck_json
-- 4. User phone & accessibility_json preferences
-- 5. IVR simulated voice call channel on notification_attempts
-- 6. Mentor session Meet links, broken-link reports, reschedule reason, post-session issue feedback
-- 7. Student Parent-Change Approval Requests (CRO/Admin)
-- 8. In-app Help / Support Tickets
-- 9. Business Initiative Roadmap & Action Items

-- 1. CRO codes, capacity, and work-shift quiet hours
ALTER TABLE cros
  ADD COLUMN IF NOT EXISTS cro_code TEXT,
  ADD COLUMN IF NOT EXISTS max_capacity INT NOT NULL DEFAULT 25,
  ADD COLUMN IF NOT EXISTS shift_start_hour INT NOT NULL DEFAULT 9,
  ADD COLUMN IF NOT EXISTS shift_end_hour INT NOT NULL DEFAULT 19;

WITH numbered_cros AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS rn
  FROM cros
  WHERE cro_code IS NULL
)
UPDATE cros c
SET cro_code = 'CRO-' || LPAD(nc.rn::text, 3, '0')
FROM numbered_cros nc
WHERE c.id = nc.id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cros_code ON cros (cro_code) WHERE cro_code IS NOT NULL;

-- 2. Parent codes, preferred channel, and companion passkey
ALTER TABLE parents
  ADD COLUMN IF NOT EXISTS parent_code TEXT,
  ADD COLUMN IF NOT EXISTS preferred_channel TEXT NOT NULL DEFAULT 'whatsapp',
  ADD COLUMN IF NOT EXISTS companion_passkey TEXT;

ALTER TABLE parents DROP CONSTRAINT IF EXISTS parents_preferred_channel_check;
ALTER TABLE parents
  ADD CONSTRAINT parents_preferred_channel_check
  CHECK (preferred_channel IN ('whatsapp', 'sms', 'email'));

WITH numbered_parents AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS rn
  FROM parents
  WHERE parent_code IS NULL
)
UPDATE parents p
SET parent_code = 'PAR-' || LPAD(np.rn::text, 3, '0'),
    companion_passkey = COALESCE(p.companion_passkey, UPPER(SUBSTRING(ENCODE(extensions.gen_random_bytes(4), 'hex') FROM 1 FOR 6)))
FROM numbered_parents np
WHERE p.id = np.id;

-- Fallback companion_passkey without pgcrypto extensions schema dependency if any rows remained null
UPDATE parents
SET companion_passkey = UPPER(SUBSTRING(REPLACE(id::text, '-', '') FROM 1 FOR 6))
WHERE companion_passkey IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_parents_code ON parents (parent_code) WHERE parent_code IS NOT NULL;

-- 3. Student buyer_role, targeted config pinning, weekly availability, device precheck
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS buyer_role TEXT NOT NULL DEFAULT 'parent',
  ADD COLUMN IF NOT EXISTS config_version_pinned INT,
  ADD COLUMN IF NOT EXISTS weekly_availability_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS device_precheck_json JSONB;

ALTER TABLE students DROP CONSTRAINT IF EXISTS students_buyer_role_check;
ALTER TABLE students
  ADD CONSTRAINT students_buyer_role_check CHECK (buyer_role IN ('parent', 'teen'));

-- 4. User phone & accessibility preferences
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS accessibility_json JSONB NOT NULL DEFAULT '{"highContrast":false,"largeText":false,"reducedMotion":false}'::jsonb;

-- 5. Allow simulated IVR voice call channel in notification_attempts
ALTER TABLE notification_attempts DROP CONSTRAINT IF EXISTS notification_attempts_channel_check;
ALTER TABLE notification_attempts
  ADD CONSTRAINT notification_attempts_channel_check
  CHECK (channel IN ('whatsapp', 'sms', 'email', 'ivr_call', 'cro_inbox', 'in_app'));

-- 6. Mentor Sessions extensions (Meet links, issue feedback, broken link report, 2-day reschedule)
ALTER TABLE mentor_sessions
  ADD COLUMN IF NOT EXISTS meet_url TEXT,
  ADD COLUMN IF NOT EXISTS assigned_by TEXT NOT NULL DEFAULT 'mentor',
  ADD COLUMN IF NOT EXISTS reschedule_reason TEXT,
  ADD COLUMN IF NOT EXISTS rescheduled_from TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS feedback_issue TEXT,
  ADD COLUMN IF NOT EXISTS broken_link_reported_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS broken_link_note TEXT;

-- 7. Student Parent-Change Approval Requests
CREATE TABLE IF NOT EXISTS parent_change_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  requested_by_user_id UUID NOT NULL REFERENCES users(id),
  proposed_parent_name TEXT NOT NULL,
  proposed_parent_phone TEXT NOT NULL,
  proposed_parent_email TEXT NOT NULL,
  relationship TEXT NOT NULL DEFAULT 'parent' CHECK (relationship IN ('parent', 'guardian')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by_user_id UUID REFERENCES users(id),
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_parent_change_requests_status
  ON parent_change_requests (status, created_at DESC);
ALTER TABLE parent_change_requests ENABLE ROW LEVEL SECURITY;

-- 8. In-App Help / Support Tickets
CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  requester_name TEXT NOT NULL,
  requester_email TEXT NOT NULL,
  requester_role TEXT NOT NULL DEFAULT 'GUEST',
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status
  ON support_tickets (status, created_at DESC);
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;

-- 9. Business Initiative Roadmap & Action Items
CREATE TABLE IF NOT EXISTS business_initiatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  current_phase TEXT NOT NULL DEFAULT 'discovery' CHECK (current_phase IN ('discovery', 'prototype', 'launch', 'growth')),
  mentor_feedback TEXT,
  achievements_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE business_initiatives ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS initiative_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id UUID NOT NULL REFERENCES business_initiatives(id) ON DELETE CASCADE,
  phase TEXT NOT NULL CHECK (phase IN ('discovery', 'prototype', 'launch', 'growth')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  due_label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_initiative_tasks_init
  ON initiative_tasks (initiative_id, phase, created_at ASC);
ALTER TABLE initiative_tasks ENABLE ROW LEVEL SECURITY;
