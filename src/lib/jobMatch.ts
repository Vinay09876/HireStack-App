// Keyword and job-alert matching rules. A copy of the website's
// shared/job-match.mjs (hirestack-web repo), which the daily alert email also
// uses - keep the two in sync so the app, the website and the email agree on
// what a search or an alert matches.
//
// Pattern bodies use only syntax that means the same in JavaScript and
// Postgres regexes ((?:...), \s, [\s-], escapes), so the database search in
// jobsApi.ts builds on them too.

import type { ExperienceLevel } from '../types';

/** Escapes every regex metacharacter so `text` matches literally. */
export function escapeRegex(text: string): string {
  return text.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&');
}

// Spellings treated as the same thing: any of `words` typed as one search
// word matches `pattern`. `[\s-]?` allows "front end", "front-end" and
// "frontend".
const SYNONYMS: { words: string[]; pattern: string }[] = [
  { words: ['.net', 'dotnet'], pattern: '(?:\\.net|dotnet)' },
  { words: ['k8s', 'kubernetes'], pattern: '(?:k8s|kubernetes)' },
  { words: ['golang'], pattern: '(?:golang|go\\s+lang)' },
  { words: ['js', 'javascript'], pattern: '(?:js|javascript)' },
  { words: ['ts', 'typescript'], pattern: '(?:ts|typescript)' },
  { words: ['c#', 'csharp'], pattern: '(?:c#|csharp|c\\s+sharp)' },
  { words: ['ml'], pattern: '(?:ml|machine\\s+learning)' },
  { words: ['ai'], pattern: '(?:ai|artificial\\s+intelligence)' },
  { words: ['sde'], pattern: '(?:sde|software\\s+development\\s+engineer)' },
  { words: ['sdet'], pattern: '(?:sdet|software\\s+development\\s+engineer\\s+in\\s+test)' },
  { words: ['qa'], pattern: '(?:qa|quality\\s+assurance)' },
  { words: ['frontend', 'front-end'], pattern: 'front[\\s-]?end' },
  { words: ['backend', 'back-end'], pattern: 'back[\\s-]?end' },
  { words: ['fullstack', 'full-stack'], pattern: 'full[\\s-]?stack' },
  { words: ['devops', 'dev-ops'], pattern: 'dev[\\s-]?ops' },
  { words: ['microservice', 'microservices'], pattern: 'micro[\\s-]?services?' },
  { words: ['ci/cd', 'cicd'], pattern: '(?:ci\\s*/\\s*cd|cicd|ci-cd)' },
];
const SYNONYM_BY_WORD = new Map(SYNONYMS.flatMap((s) => s.words.map((w) => [w, s.pattern] as const)));

/** Regex body for one search word, without word boundaries. */
export function termPattern(term: string): string {
  const synonym = SYNONYM_BY_WORD.get(term);
  if (synonym) return synonym;

  // "react.js" / "reactjs" -> "react" followed by an optional ".js"/"js"/" js".
  const js = /^([a-z0-9][a-z0-9+#-]*?)\.?js$/.exec(term);
  if (js && js[1].length >= 2) {
    return `${escapeRegex(js[1])}(?:\\.?\\s?js)?`;
  }

  // Optional plural for plain words: "engineer" <-> "engineers".
  if (/^[a-z]{3,}$/.test(term)) {
    const singular = term.length > 3 && term.endsWith('s') && !term.endsWith('ss') ? term.slice(0, -1) : term;
    return `${escapeRegex(singular)}s?`;
  }

  return escapeRegex(term);
}

/** Splits text into lowercase search words, joining "react js" into "react.js". */
export function searchTerms(query: string): string[] {
  const normalized = (query || '')
    .toLowerCase()
    .replace(/[,;"'()[\]{}]+/g, ' ')
    .replace(/([a-z0-9])\s+js\b/g, '$1.js')
    .trim();
  if (!normalized) return [];
  // Drop separators typed on their own ("java / spring", "react - node").
  return Array.from(new Set(normalized.split(/\s+/).filter((t) => /[a-z0-9#+]/.test(t))));
}

// --- Job alerts --------------------------------------------------------------

// Approximate year ranges for the experience levels the scraper assigns.
// Neighbouring levels overlap, so e.g. a Mid alert also gets Entry and
// Senior roles at the boundary.
export const EXPERIENCE_RANGES: Record<ExperienceLevel, [number, number]> = {
  Entry: [0, 2],
  Mid: [2, 5],
  Senior: [5, 9],
  Lead: [8, 99],
};

// In a target role, these words all mean "the person who builds it":
// a "Frontend Developer" alert matches "Frontend Engineer".
const ROLE_NOUN = '(?:developers?|engineers?|programmers?|sde|swe)';
const ROLE_NOUNS = new Set(['developer', 'developers', 'engineer', 'engineers', 'programmer', 'programmers', 'swe']);
// Words that carry no meaning in a target role.
const ROLE_FILLER = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'for', 'with', 'role', 'job', '-', '/', '&']);

// Whole-word JavaScript regex (case-insensitive) for a pattern body.
const wholeWord = (body: string) => new RegExp(`(?:^|[^a-z0-9])${body}(?:$|[^a-z0-9])`, 'i');

export interface AlertCriteria {
  role: string;
  skills: string[];
  experienceLevel: ExperienceLevel;
}

/**
 * Regex bodies (no word boundaries) for an alert: one per target-role word
 * (all must be in the title) and one per skill (a multi-word skill such as
 * "Spring Boot" is one phrase). jobsApi.ts wraps them in Postgres word
 * boundaries to pre-filter jobs in the database.
 */
export function alertPatternBodies(alert: AlertCriteria): { role: string[]; skills: { name: string; body: string }[] } {
  const role = searchTerms(alert.role)
    .filter((t) => !ROLE_FILLER.has(t))
    .map((t) => (ROLE_NOUNS.has(t) ? ROLE_NOUN : termPattern(t)));
  const skills = (alert.skills || []).flatMap((skill) => {
    const terms = searchTerms(skill);
    return terms.length === 0 ? [] : [{ name: skill, body: terms.map(termPattern).join('[\\s-]+') }];
  });
  return { role, skills };
}

export interface MatchableJob {
  title: string;
  experience_level: ExperienceLevel;
  /** Everything searchable about the job (title, description, requirements ...). */
  text: string;
}

export interface AlertMatchResult<J> {
  job: J;
  roleInTitle: boolean;
  matchedSkills: string[];
  score: number;
}

/**
 * Jobs matching `alert`, best first. A job matches when its experience level
 * overlaps the alert's, and either
 *   - the target role is in the job title and at least 1 skill appears, or
 *   - at least 3 skills appear, at least one of them in the title.
 * Results with the role in the title rank first, then by skills matched.
 */
export function matchJobsToAlert<J extends MatchableJob>(alert: AlertCriteria, jobs: J[]): AlertMatchResult<J>[] {
  const { role, skills } = alertPatternBodies(alert);
  const roleRegexes = role.map(wholeWord);
  const skillRegexes = skills.map((s) => ({ name: s.name, regex: wholeWord(s.body) }));
  const range = EXPERIENCE_RANGES[alert.experienceLevel];

  const results: AlertMatchResult<J>[] = [];
  for (const job of jobs) {
    const jobRange = EXPERIENCE_RANGES[job.experience_level];
    if (!range || !jobRange || range[0] > jobRange[1] || jobRange[0] > range[1]) continue;

    const title = job.title || '';
    const text = `${title}\n${job.text || ''}`;
    const roleInTitle = roleRegexes.length > 0 && roleRegexes.every((r) => r.test(title));
    const matchedSkills = skillRegexes.filter((s) => s.regex.test(text)).map((s) => s.name);
    const skillInTitle = skillRegexes.some((s) => s.regex.test(title));

    const matches = roleInTitle ? matchedSkills.length >= 1 : matchedSkills.length >= 3 && skillInTitle;
    if (matches) results.push({ job, roleInTitle, matchedSkills, score: (roleInTitle ? 100 : 0) + matchedSkills.length });
  }
  return results.sort((a, b) => b.score - a.score);
}

/** Experience levels whose range overlaps the given one (for pre-filtering in the database). */
export function compatibleExperienceLevels(level: ExperienceLevel): ExperienceLevel[] {
  const range = EXPERIENCE_RANGES[level];
  if (!range) return [];
  return (Object.keys(EXPERIENCE_RANGES) as ExperienceLevel[]).filter((name) => {
    const r = EXPERIENCE_RANGES[name];
    return range[0] <= r[1] && r[0] <= range[1];
  });
}
