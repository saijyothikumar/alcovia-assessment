# Cohort Onboarding & Engagement Engine

An automated onboarding and daily engagement platform for student cohorts—connecting operations teams, advisors, parents, and students from signup through weekly habit building.

## How It Works

1. **Enrollment & Invites:** A payment or trial signup automatically schedules parent welcome invites over WhatsApp, SMS, and email while respecting each family's quiet hours (`8 PM - 8 AM`).
2. **Parent Setup & App Handoff:** Parents confirm details via a secure link, manage guardians, and trigger the student app install handshake.
3. **Personalized Onboarding:** Students complete short branching questions tailored to their goals, study schedule, and project interests.
4. **Daily Momentum:** Students log daily study and health habits, track business ventures, and manage 1:1 mentor sessions while parents and advisors follow progress and alerts.

## Quick Start

```bash
npm install
cp .env.example .env.local   # Add DATABASE_URL (Supabase port 6543) & 32+ char secrets
npm run db:migrate && npm run db:seed
npm run dev                  # Open http://localhost:3000
```

**Demo Logins:** Admin `admin@org-demo.local` (`OrgAdmin!2026`) · Advisor `aarav.cro@org-demo.local` (`OrgAdvisor!2026`) · Student `rohan.student@org-demo.local` (`OrgStudent!2026`) · Parent `neha.parent@org-demo.local` (`OrgParent!2026`)

## Deploy to Vercel

1. **Import Repo:** Connect `saijyothikumar/alcovia-assessment` in Vercel (Next.js preset auto-builds every push to `main`).
2. **Environment Variables:** Set the keys from `.env.example` in Vercel—point `DATABASE_URL` to your Supabase Transaction Pooler (`:6543`), set `APP_BASE_URL` to your `https://<app>.vercel.app` URL, and generate `AUTH_SECRET`, `WEBHOOK_SECRET`, `AUDIT_HMAC_SECRET`, and `CRON_SECRET`.
3. **Database & Scheduler:** Run `npm run db:migrate` (and `npm run db:seed` for demo data) once against your database, then schedule `POST /api/internal/tick` every minute (via Supabase `pg_cron` or a scheduler) with `Authorization: Bearer <CRON_SECRET>`.
