# Alcovia Cohort Onboarding & Engagement Engine

Zero-touch student onboarding pipeline, transactional outbox engine (`SKIP LOCKED`), adaptive Stage 5 DAG profiler, Stage 6 engagement hub, and role-partitioned AI Copilot built with **Next.js 15 (App Router, TypeScript)** and **PostgreSQL (Supabase Pooler)**.

- **Core Guarantees:** Atomic stage + outbox commits, `VirtualClock` simulation decoupled from wall-clock auth, per-family timezone quiet hours, deterministic DAG branching, and HMAC-chained `audit_logs`.
- **Portals:** Ops Cockpit (`/`), Rules & Tree Config (`/config`), Webhook Sandbox (`/sandbox`), Diagnostics (`/lab`), Parent Portal (`/parent`), and Student Hub (`/app`).

## Quick Start

```bash
npm install && cp .env.example .env.local   # Configure DATABASE_URL (port 6543) & 32+ char secrets
npm run db:migrate && npm run db:seed       # Apply schema/RLS & seed demo cohort
npm run dev                                 # Start http://localhost:3000 (Turbopack)
```

- **Checks:** `npm run typecheck`, `npm run test` (Vitest), `npm run test:db` (live DB E2E), `npm run verify` (full build).
- **Demo Accounts:** Admin `admin@org-demo.local` / `OrgAdmin!2026` · CRO `aarav.cro@org-demo.local` / `OrgAdvisor!2026` · Student `rohan.student@org-demo.local` / `OrgStudent!2026` · Parent `neha.parent@org-demo.local` / `OrgParent!2026`.
