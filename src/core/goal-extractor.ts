export interface ExtractedGoalTags {
  tracks: string[];
  habits: string[];
  keywords: string[];
  urgency: 'standard' | 'high';
}

export function extractGoalTagsDeterministic(goalText: string): ExtractedGoalTags {
  const lower = goalText.toLowerCase();
  const tracks: string[] = [];
  if (/\b(tech|ai|code|coding|software|app|saas|robot|robotics|ml|engineering|jee|iit)\b/i.test(lower)) {
    tracks.push('tech_ai');
  }
  if (/\b(business|startup|founder|pitch|revenue|ecom|ecommerce|finance|market|marketing)\b/i.test(lower)) {
    tracks.push('business_builder');
  }
  if (/\b(speak|speaking|debate|mun|lead|leader|leadership|club|community|public|mentor)\b/i.test(lower)) {
    tracks.push('leadership');
  }
  if (tracks.length === 0) tracks.push('ambition_general');

  const habits: string[] = [];
  if (/\b(run|running|gym|sport|sports|fit|fitness|workout|yoga|health|walk|10k|5k|sprint)\b/i.test(lower)) {
    habits.push('fitness_daily');
  }
  if (/\b(study|ncert|math|physics|deep|focus|book|exam|rank|practice)\b/i.test(lower)) {
    habits.push('deep_work');
  }
  if (/\b(night|sleep|morning|wake|10:30|routine)\b/i.test(lower)) {
    habits.push('sleep_reset');
  }

  const words = lower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4)
    .slice(0, 6);

  return {
    tracks,
    habits: habits.length > 0 ? habits : ['deep_work'],
    keywords: Array.from(new Set(words)),
    urgency: /\b(jee|neet|boards|board exam|urgent|deadline)\b/i.test(lower) ? 'high' : 'standard',
  };
}
