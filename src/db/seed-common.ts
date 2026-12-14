import type { EngineConfigJson } from './config-repo';

export const BASELINE_CONFIG_V1: EngineConfigJson = {
  reminderIntervalHours: 4,
  quietHours: {
    startHour: 20,
    startMinute: 0,
    endHour: 8,
    endMinute: 0,
    timezone: 'Asia/Kolkata',
  },
  maxReminders: 5,
  ivrTriggerAfterAttempt: 3,
  escalationAction: 'ESCALATE_TO_CRO_AND_PAUSE_PARENT',
  channelFallbackChain: ['whatsapp', 'sms', 'email'],
  tokenTtlHours: 72,
  plaqueNotice: {
    enabled: true,
    tone: 'info',
    audience: 'both',
    displayMode: 'banner',
    title: 'Cohort Check-In Window',
    message:
      'Daily reminders pause between 8:00 PM and 8:00 AM IST. Log your check-in before bedtime to maintain your streak.',
    ctaLabel: 'Open Check-In',
    ctaHref: '/app#daily-log',
  },
  resources: [
    {
      id: 'res_ai_skills_harnesses',
      title: 'Agent Skills & Harnesses Explained',
      description: 'How modern AI coding agents stay deterministic using modular skills, rules, and verification harnesses.',
      category: 'blog',
      audience: 'both',
      href: 'https://www.anthropic.com/engineering/building-effective-agents',
      imageUrl: '/images/guides/ai-skills-harnesses.png',
      ctaLabel: 'Read AI Blog',
    },
    {
      id: 'res_local_vs_frontier',
      title: 'Local AI vs. Frontier Models: Speed, Cost & Privacy',
      description: 'When compact System 1 models on your laptop beat giant cloud models—and when frontier reasoning wins.',
      category: 'blog',
      audience: 'student',
      href: 'https://ollama.com/blog',
      imageUrl: '/images/guides/local-vs-frontier.png',
      ctaLabel: 'Compare Models',
    },
    {
      id: 'res_build_local_ai',
      title: 'Start Your Own Local AI Stack in 10 Minutes',
      description: 'Hands-on guide to running open-weight models locally on Windows/Mac with zero API bills.',
      category: 'project',
      audience: 'student',
      href: 'https://github.com/ollama/ollama',
      imageUrl: '/images/guides/start-local-ai.png',
      ctaLabel: 'Build Now',
    },
    {
      id: 'res_parent_partner',
      title: 'Supporting Student Weekly Focus & Rest',
      description: 'Evidence-backed family routines for balancing deep schoolwork, project sprints, and mentorship.',
      category: 'guide',
      audience: 'parent',
      href: 'https://ocw.mit.edu/',
      imageUrl: '/images/guides/family-focus.png',
      ctaLabel: 'View Guide',
    },
  ],
  templates: {
    parent_onboarding_link:
      'Hi {{parent_name}}, welcome! Complete onboarding for {{student_name}} (ID #{{student_code}}) here: {{link}}',
    parent_reminder:
      'Reminder #{{attempt}} for {{student_name}} (#{{student_code}}): please complete onboarding here: {{link}}',
    apk_install_link:
      'Great news! Download and sign in to the Student App to unlock onboarding: {{apk_link}}',
    cro_escalation:
      'Escalation: {{student_name}} (#{{student_code}}) reached {{max_reminders}} reminders in {{stage}}. Contact {{parent_name}} ({{parent_phone}}).',
  },
};

export const BASELINE_TREE_V1 = {
  startNodeId: 'q_track',
  nodes: [
    {
      id: 'q_track',
      prompt: 'Which track matches your primary focus right now?',
      type: 'single_select',
      allowOther: false,
      allowSkip: false,
      options: [
        { value: 'business_builder', label: 'Launch a Venture', nextNodeId: 'q_venture_stage' },
        { value: 'tech_ai', label: 'Build AI & Software', nextNodeId: 'q_coding_exp' },
        { value: 'exam_projects', label: 'Balance Exams + Projects', nextNodeId: 'q_exam_load' },
      ],
      visibilityRule: null,
      nextNodeId: 'q_venture_stage',
    },
    // Branch 1: Venture (Layer 2 -> Layer 3)
    {
      id: 'q_venture_stage',
      prompt: 'Where is your venture idea right now?',
      type: 'single_select',
      allowOther: false,
      allowSkip: false,
      options: [
        { value: 'idea_discovery', label: 'Idea & Discovery', nextNodeId: 'q_venture_blocker' },
        { value: 'mvp_live', label: 'Prototype / Early Users', nextNodeId: 'q_venture_metric' },
      ],
      visibilityRule: {
        all: [{ field: 'q_track', op: 'eq', value: 'business_builder' }],
      },
      nextNodeId: 'q_venture_blocker',
    },
    {
      id: 'q_venture_blocker',
      prompt: 'At idea stage, what would unblock you fastest?',
      type: 'single_select',
      allowOther: true,
      allowSkip: true,
      options: [
        { value: 'problem_pick', label: 'Picking one real problem to solve' },
        { value: 'customer_calls', label: 'Validating with 5 real users' },
      ],
      visibilityRule: {
        all: [
          { field: 'q_track', op: 'eq', value: 'business_builder' },
          { field: 'q_venture_stage', op: 'eq', value: 'idea_discovery' },
        ],
      },
      nextNodeId: 'q_weekly_hours',
    },
    {
      id: 'q_venture_metric',
      prompt: 'For your active build, which milestone comes next?',
      type: 'single_select',
      allowOther: true,
      allowSkip: true,
      options: [
        { value: 'first_10_users', label: 'First 10 active users or pilots' },
        { value: 'ship_v1', label: 'Finishing v1 launch reliability' },
      ],
      visibilityRule: {
        all: [
          { field: 'q_track', op: 'eq', value: 'business_builder' },
          { field: 'q_venture_stage', op: 'eq', value: 'mvp_live' },
        ],
      },
      nextNodeId: 'q_weekly_hours',
    },
    // Branch 2: Tech & AI (Layer 2 -> Layer 3)
    {
      id: 'q_coding_exp',
      prompt: 'Are you already writing code or scripts on your own?',
      type: 'boolean',
      options: [
        { value: true, label: 'Yes, I already write code', nextNodeId: 'q_ai_stack' },
        { value: false, label: 'No, starting from scratch', nextNodeId: 'q_ai_starter' },
      ],
      visibilityRule: {
        all: [{ field: 'q_track', op: 'eq', value: 'tech_ai' }],
      },
      nextNodeId: 'q_ai_stack',
    },
    {
      id: 'q_ai_stack',
      prompt: 'Pick the engineering track you want to build first:',
      type: 'single_select',
      allowOther: true,
      allowSkip: true,
      options: [
        { value: 'ai_agents', label: 'AI Assistants & Agent Harnesses' },
        { value: 'local_models', label: 'Running Local Models on My Laptop' },
        { value: 'web_apps', label: 'Full-Stack Web Apps' },
      ],
      visibilityRule: {
        all: [
          { field: 'q_track', op: 'eq', value: 'tech_ai' },
          { field: 'q_coding_exp', op: 'eq', value: true },
        ],
      },
      nextNodeId: 'q_weekly_hours',
    },
    {
      id: 'q_ai_starter',
      prompt: 'How would you prefer to ship your first AI build?',
      type: 'single_select',
      allowOther: true,
      allowSkip: true,
      options: [
        { value: 'nocode_workflows', label: 'Guided Prompt & Workflow Lab' },
        { value: 'python_starter', label: 'Step-by-Step Python First App' },
      ],
      visibilityRule: {
        all: [
          { field: 'q_track', op: 'eq', value: 'tech_ai' },
          { field: 'q_coding_exp', op: 'eq', value: false },
        ],
      },
      nextNodeId: 'q_weekly_hours',
    },
    // Branch 3: Exams + Projects (Layer 2 -> Layer 3)
    {
      id: 'q_exam_load',
      prompt: 'How intense is your weekly exam or board prep load?',
      type: 'single_select',
      allowOther: false,
      allowSkip: false,
      options: [
        { value: 'heavy_10h', label: 'Heavy (10+ hrs/wk)', nextNodeId: 'q_weekend_only' },
        { value: 'balanced_light', label: 'Balanced (< 8 hrs/wk)', nextNodeId: 'q_drive_goal' },
      ],
      visibilityRule: {
        all: [{ field: 'q_track', op: 'eq', value: 'exam_projects' }],
      },
      nextNodeId: 'q_weekend_only',
    },
    {
      id: 'q_weekend_only',
      prompt: 'With heavy exam prep, should we schedule venture sprints strictly on weekends?',
      type: 'boolean',
      options: [
        { value: true, label: 'Yes, weekends only', nextNodeId: 'q_weekly_hours' },
        { value: false, label: 'No, light weekday blocks work', nextNodeId: 'q_weekly_hours' },
      ],
      visibilityRule: {
        all: [
          { field: 'q_track', op: 'eq', value: 'exam_projects' },
          { field: 'q_exam_load', op: 'eq', value: 'heavy_10h' },
        ],
      },
      nextNodeId: 'q_weekly_hours',
    },
    {
      id: 'q_drive_goal',
      prompt: 'Pick one daily habit to anchor alongside school:',
      type: 'single_select',
      allowOther: true,
      allowSkip: true,
      options: [
        { value: 'fitness_daily', label: '30m Movement & Sports' },
        { value: 'deep_work', label: '45m Phone-Free Study Block' },
        { value: 'sleep_reset', label: 'Consistent Sleep Routine' },
      ],
      visibilityRule: {
        all: [
          { field: 'q_track', op: 'eq', value: 'exam_projects' },
          { field: 'q_exam_load', op: 'eq', value: 'balanced_light' },
        ],
      },
      nextNodeId: 'q_weekly_hours',
    },
    // Convergence nodes
    {
      id: 'q_weekly_hours',
      prompt: 'Which weekly window works best for 1:1 mentor syncs & sprints?',
      type: 'single_select',
      allowSkip: true,
      options: [
        { value: 'weekday_evenings_4_6h', label: 'Weekday Evenings (4-6 hrs/wk)' },
        { value: 'weekend_blocks_5_8h', label: 'Weekend Deep Sprints (5-8 hrs/wk)' },
        { value: 'hybrid_flexible_6h', label: 'Mixed Evenings + Saturday (6+ hrs/wk)' },
      ],
      visibilityRule: null,
      nextNodeId: 'q_vision_pitch',
    },
    {
      id: 'q_vision_pitch',
      prompt: 'What 90-day milestone or project would make you proud?',
      type: 'short_text',
      minLength: 10,
      maxLength: 240,
      allowSkip: false,
      visibilityRule: null,
      nextNodeId: null,
    },
  ],
};

export const ROHAN_DEMO_BASELINE = {
  email: 'rohan.student@org-demo.local',
  baseDateIso: '2026-12-12T10:00:00.000Z',
  answers: [
    ['q_track', { value: 'tech_ai' }],
    ['q_coding_exp', { value: true }],
    ['q_ai_stack', { value: 'ai_agents' }],
    ['q_weekly_hours', { value: 'weekday_evenings_4_6h' }],
    ['q_vision_pitch', { value: 'Ship an AI study buddy for my school science club.' }],
  ] as ReadonlyArray<readonly [string, { value: string | boolean }]>,
  historyEntries: [
    { date: '2026-12-05', status: 'submitted', payload: { studyMinutes: 45, healthActivity: '20m Walk or Run' } },
    { date: '2026-12-06', status: 'submitted', payload: { studyMinutes: 60, healthActivity: '30m Sport or Gym' } },
    { date: '2026-12-07', status: 'streak_frozen', payload: { protectedStreakDays: 2 } },
    { date: '2026-12-08', status: 'submitted', payload: { studyMinutes: 45, healthActivity: '20m Yoga or Mobility' } },
    { date: '2026-12-09', status: 'submitted', payload: { studyMinutes: 90, healthActivity: '30m Sport or Gym' } },
    { date: '2026-12-10', status: 'submitted', payload: { studyMinutes: 60, healthActivity: '20m Walk or Run' } },
    { date: '2026-12-11', status: 'submitted', payload: { studyMinutes: 45, healthActivity: '20m Yoga or Mobility' } },
    { date: '2026-12-12', status: 'submitted', payload: { studyMinutes: 60, healthActivity: '30m Sport or Gym' } },
  ] as const,
  mentorSessions: [
    {
      mentorName: 'Aarav Mehta',
      topic: 'Q1 Project Kickoff & Study Rhythm',
      scheduledAtIso: '2026-12-10T11:30:00.000Z',
      status: 'completed',
      notes: 'Aligned on 45m daily deep work block.',
      meetUrl: 'https://meet.jit.si/cohort-rohan-kickoff',
    },
    {
      mentorName: 'Aarav Mehta',
      topic: 'Weekly Milestone Review',
      scheduledAtIso: '2026-12-15T11:30:00.000Z',
      status: 'scheduled',
      notes: 'Demo prototype walkthrough.',
      meetUrl: 'https://meet.jit.si/cohort-rohan-review',
    },
  ] as const,
  initiative: {
    title: 'Campus AI Study Companion',
    summary: 'Helping Grade 9-11 students generate focused 25-minute revision plans from class notes.',
    currentPhase: 'prototype',
    mentorFeedback: 'Strong initial scope. Focus this week on interviewing 3 classmates before polishing UI.',
    achievements: ['Validated problem with 5 peers', 'Built first prompt workflow prototype'],
    tasks: [
      { phase: 'discovery', title: 'Interview 5 classmates on study pain points', status: 'done', dueLabel: 'Week 1' },
      { phase: 'prototype', title: 'Ship clickable 25m sprint generator', status: 'in_progress', dueLabel: 'Dec 16' },
      { phase: 'launch', title: 'Run pilot with 10 school club members', status: 'todo', dueLabel: 'Dec 22' },
    ],
  },
};
