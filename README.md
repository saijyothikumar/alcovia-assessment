# Cohort Onboarding & Engagement Engine

An automated onboarding and daily engagement platform connecting operations teams, advisors, parents, and students across the full cohort lifecycle.

## Overview

- **Automated Onboarding:** Payment or trial signups schedule WhatsApp, SMS, and email invites while respecting family quiet hours.
- **Parent & App Setup:** Guardians confirm details through a secure link and trigger the student app install handshake.
- **Adaptive Student Hub:** Students answer branching onboarding questions, log daily study/health habits, track business ventures, and manage 1:1 mentor sessions.
- **Operations & Sandbox:** Advisors track cohort progress, resolve alerts, edit question trees, and test webhook workflows safely.

## Quick Start

```bash
npm install
cp .env.example .env.local   # Set DATABASE_URL and 32+ char secrets
npm run db:migrate && npm run db:seed
npm run dev                  # Open http://localhost:3000
```

- **Scripts:** `npm run typecheck` · `npm test` · `npm run build` · `npm run verify`
- **Demo Accounts:** Admin `admin@org-demo.local` (`OrgAdmin!2026`) · Advisor `aarav.cro@org-demo.local` (`OrgAdvisor!2026`) · Student `rohan.student@org-demo.local` (`OrgStudent!2026`) · Parent `neha.parent@org-demo.local` (`OrgParent!2026`)
