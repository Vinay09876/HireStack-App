// Database-side job queries. All reads go through the read-only views from the
// web repo's supabase/migrations/002_p0_job_listing_views.sql (security_invoker,
// so the jobs/companies RLS policies apply as for direct table reads), and
// every multi-row query has a deterministic order ending in `id`.
import { supabase } from './supabase';
import type { JobFilters } from '../filters';
import type { ExperienceLevel, Job, JobType } from '../types';
import {
  AlertCriteria,
  alertPatternBodies,
  compatibleExperienceLevels,
  matchJobsToAlert,
  searchTerms,
  termPattern,
} from './jobMatch';

// Columns needed to render a job card / list row.
const LIST_COLUMNS =
  'id, title, company_id, company_name, company_logo, location, job_type, experience_level, ' +
  'description, salary_range, application_url, posted_date, department, is_remote';
// Job detail additionally needs the structured sections.
const DETAIL_COLUMNS = `${LIST_COLUMNS}, responsibilities, requirements, qualifications`;

// PostgREST caps a single response at 1000 rows.
const MAX_PAGE = 1000;
// Keeps `id=in.(...)` URLs well under request-line limits.
const ID_BATCH_SIZE = 100;

interface JobListingRow {
  id: string;
  title: string;
  company_id: string;
  company_name: string;
  company_logo: string;
  location: string;
  job_type: JobType;
  experience_level: ExperienceLevel;
  description: string;
  salary_range: string | null;
  application_url: string;
  posted_date: string | null;
  department: string | null;
  is_remote: boolean;
  responsibilities?: string[] | null;
  requirements?: string[] | null;
  qualifications?: string[] | null;
}

export function mapJobListingRow(row: JobListingRow): Job {
  return {
    id: row.id,
    title: row.title,
    companyId: row.company_id,
    companyName: row.company_name,
    companyLogo: row.company_logo || '',
    location: row.location,
    jobType: row.job_type,
    experienceLevel: row.experience_level,
    description: row.description,
    // Only present on detail queries; list rows render without them.
    responsibilities: row.responsibilities || [],
    requirements: row.requirements || [],
    qualifications: row.qualifications || [],
    salaryRange: row.salary_range,
    applicationUrl: row.application_url,
    postedDate: row.posted_date ?? null,
    // job_listings only contains active jobs.
    isActive: true,
    department: row.department ?? undefined,
    isRemote: row.is_remote,
  };
}

const toJobs = (data: unknown): Job[] => ((data ?? []) as JobListingRow[]).map(mapJobListingRow);

function fail(context: string, error: { message: string }): never {
  throw new Error(`${context}: ${error.message}`);
}

/**
 * Turns user text into a Postgres regex (PostgREST `imatch`, i.e. `~*`) that
 * matches it as a literal, case-insensitive substring - the same semantics as
 * the previous client-side `toLowerCase().includes()`.
 *
 * Every regex metacharacter is backslash-escaped. `imatch` is used instead of
 * `ilike` because PostgREST rewrites every `*` in a like/ilike pattern to `%`,
 * so a literal `*` can't be expressed there; `%` and `_` have no special
 * meaning in a regex at all.
 */
export function toLiteralRegex(text: string): string {
  return text.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&');
}

/**
 * Quotes a value for use inside a PostgREST `or=(...)` logic tree, where `,`
 * `(` `)` `.` `:` are syntax: wrap in double quotes and backslash-escape any
 * `\` or `"` inside.
 */
export function quoteLogicTreeValue(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

// Postgres word boundaries that also work around symbols such as ".net",
// "c++", "c#". [[:alnum:]] covers both cases, so it's safe with imatch.
const pgWholeWord = (body: string) => `(?:^|[^[:alnum:]])${body}(?:$|[^[:alnum:]])`;

/**
 * The search box, same rules as the website (see jobMatch.ts): one regex per
 * word, each matched as a whole word, with common spellings treated alike
 * ("react.js" = "ReactJS" = "React"). A job matches when every word appears
 * in its title, company, description, requirements or department.
 *
 * Words are separate filters rather than one regex with lookaheads: a
 * lookahead regex over long job descriptions hits the database statement
 * timeout.
 */
export function keywordPatterns(query: string): string[] {
  return searchTerms(query).map((t) => pgWholeWord(termPattern(t)));
}

// Jobs whose title, or whose company name, contains every keyword word.
const titleOrCompanyMatch = (patterns: string[]) =>
  ['title', 'company_name']
    .map((column) => `and(${patterns.map((p) => `${column}.imatch.${quoteLogicTreeValue(p)}`).join(',')})`)
    .join(',');

// The exact complement of titleOrCompanyMatch (both columns are non-null).
const notTitleOrCompanyMatch = (patterns: string[]) =>
  `and(${['title', 'company_name']
    .map((column) => `or(${patterns.map((p) => `${column}.not.imatch.${quoteLogicTreeValue(p)}`).join(',')})`)
    .join(',')})`;

function filteredListings(
  columns: string,
  query: string,
  filters: JobFilters,
  options?: { count?: 'exact'; head?: boolean }
) {
  let request = supabase.from('job_listings').select(columns, options);

  for (const pattern of keywordPatterns(query)) {
    request = request.regexIMatch('search_text', pattern);
  }

  // Location: substring match.
  if (filters.location) request = request.regexIMatch('location', toLiteralRegex(filters.location));

  // Company: exact name, case-insensitive.
  if (filters.company) request = request.regexIMatch('company_name', `^${toLiteralRegex(filters.company)}$`);

  if (filters.jobTypes.length > 0) request = request.in('job_type', filters.jobTypes);
  if (filters.experienceLevels.length > 0) request = request.in('experience_level', filters.experienceLevels);

  return request;
}

// Newest posting first, unknown dates last, id as the deterministic tie-break.
// (The list previously had no ordering at all, so it followed whatever order
// the database returned.)
function newestFirst<Q extends { order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => Q }>(
  request: Q
): Q {
  return request.order('posted_date', { ascending: false, nullsFirst: false }).order('id', { ascending: true });
}

export interface JobsPageResult {
  jobs: Job[];
  total: number;
  /**
   * With a keyword: how many results have it in the job title or company
   * name. They come first; the rest only mention it in the description or
   * requirements. Without a keyword this equals `total`.
   */
  titleMatches: number;
}

/**
 * A page of jobs, newest first. With a keyword, jobs whose title (or
 * company) matches it come first, then jobs that only mention it elsewhere.
 */
export async function fetchJobsPage({
  query,
  filters,
  page,
  pageSize,
}: {
  query: string;
  filters: JobFilters;
  page: number;
  pageSize: number;
}): Promise<JobsPageResult> {
  const from = (page - 1) * pageSize;
  const patterns = keywordPatterns(query);

  if (patterns.length === 0) {
    const { data, error, count } = await newestFirst(
      filteredListings(LIST_COLUMNS, query, filters, { count: 'exact' })
    ).range(from, from + pageSize - 1);
    if (error) {
      // Page is past the end (e.g. jobs were deactivated since the total was
      // shown): no more rows, but return the real total.
      if (error.code === 'PGRST103') {
        const total = await countJobs(query, filters);
        return { jobs: [], total, titleMatches: total };
      }
      fail('Failed to load jobs', error);
    }
    return { jobs: toJobs(data), total: count ?? 0, titleMatches: count ?? 0 };
  }

  const primary = (columns: string, options?: { count?: 'exact'; head?: boolean }) =>
    filteredListings(columns, query, filters, options).or(titleOrCompanyMatch(patterns));
  const secondary = (columns: string, options?: { count?: 'exact'; head?: boolean }) =>
    filteredListings(columns, query, filters, options).or(notTitleOrCompanyMatch(patterns));

  const [primaryCount, secondaryCount] = await Promise.all([
    primary('id', { count: 'exact', head: true }),
    secondary('id', { count: 'exact', head: true }),
  ]);
  if (primaryCount.error) fail('Failed to load jobs', primaryCount.error);
  if (secondaryCount.error) fail('Failed to load jobs', secondaryCount.error);
  const titleMatches = primaryCount.count ?? 0;
  const otherMatches = secondaryCount.count ?? 0;

  // This page's slice of [title matches..., other matches...]. Ranges are
  // only requested when non-empty: PostgREST rejects an offset past the end.
  const to = from + pageSize; // exclusive
  const primaryRange: [number, number] = [Math.min(from, titleMatches), Math.min(to, titleMatches)];
  const secondaryRange: [number, number] = [
    Math.min(Math.max(from - titleMatches, 0), otherMatches),
    Math.min(Math.max(to - titleMatches, 0), otherMatches),
  ];
  const fetchRange = async (build: typeof primary, [start, end]: [number, number]): Promise<Job[]> => {
    if (start >= end) return [];
    const { data, error } = await newestFirst(build(LIST_COLUMNS)).range(start, end - 1);
    if (error) fail('Failed to load jobs', error);
    return toJobs(data);
  };
  const [primaryJobs, secondaryJobs] = await Promise.all([
    fetchRange(primary, primaryRange),
    fetchRange(secondary, secondaryRange),
  ]);
  return { jobs: [...primaryJobs, ...secondaryJobs], total: titleMatches + otherMatches, titleMatches };
}

export async function countJobs(query: string, filters: JobFilters): Promise<number> {
  const { count, error } = await filteredListings('id', query, filters, { count: 'exact', head: true });
  if (error) fail('Failed to count jobs', error);
  return count ?? 0;
}

/** Returns null when the job doesn't exist or is no longer active. */
export async function fetchJobById(id: string): Promise<Job | null> {
  const { data, error } = await supabase.from('job_listings').select(DETAIL_COLUMNS).eq('id', id).maybeSingle();
  if (error) fail('Failed to load job', error);
  return data ? mapJobListingRow(data as unknown as JobListingRow) : null;
}

/** All of a company's active jobs, newest first. */
export async function fetchJobsByCompany(companyId: string): Promise<Job[]> {
  const jobs: Job[] = [];
  for (let from = 0; ; from += MAX_PAGE) {
    const { data, error } = await newestFirst(
      supabase.from('job_listings').select(LIST_COLUMNS).eq('company_id', companyId)
    ).range(from, from + MAX_PAGE - 1);
    if (error) fail('Failed to load company jobs', error);
    const batch = toJobs(data);
    jobs.push(...batch);
    if (batch.length < MAX_PAGE) break;
  }
  return jobs;
}

/** Active jobs for the given ids, returned in the order of `ids`. */
export async function fetchJobsByIds(ids: string[]): Promise<Job[]> {
  const unique = Array.from(new Set(ids));
  const byId = new Map<string, Job>();
  for (let i = 0; i < unique.length; i += ID_BATCH_SIZE) {
    const batch = unique.slice(i, i + ID_BATCH_SIZE);
    const { data, error } = await supabase.from('job_listings').select(LIST_COLUMNS).in('id', batch).order('id');
    if (error) fail('Failed to load saved jobs', error);
    for (const job of toJobs(data)) byId.set(job.id, job);
  }
  return unique.map((id) => byId.get(id)).filter((job): job is Job => job !== undefined);
}

/** Open-role count per company id. Companies with no active jobs are absent. */
export async function fetchCompanyJobCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (let from = 0; ; from += MAX_PAGE) {
    const { data, error } = await supabase
      .from('company_job_counts')
      .select('company_id, open_roles')
      .order('company_id')
      .range(from, from + MAX_PAGE - 1);
    if (error) fail('Failed to load company job counts', error);
    const rows = (data ?? []) as { company_id: string; open_roles: number }[];
    for (const row of rows) counts[row.company_id] = row.open_roles;
    if (rows.length < MAX_PAGE) break;
  }
  return counts;
}

/** Distinct job locations for the filter picker, sorted like before. */
export async function fetchJobLocations(): Promise<string[]> {
  const locations: string[] = [];
  for (let from = 0; ; from += MAX_PAGE) {
    const { data, error } = await supabase
      .from('job_locations')
      .select('location')
      .order('location')
      .range(from, from + MAX_PAGE - 1);
    if (error) fail('Failed to load job locations', error);
    const rows = (data ?? []) as { location: string }[];
    locations.push(...rows.map((r) => r.location));
    if (rows.length < MAX_PAGE) break;
  }
  // Same ordering as the previous client-side Array.prototype.sort().
  return locations.sort();
}

export interface AlertMatch {
  job: Job;
  roleInTitle: boolean;
  matchedSkills: string[];
}

/**
 * Open jobs that match a job alert, best first - the same rules as the
 * website and the daily alert email (jobMatch.ts). A match needs the target
 * role or a skill in the job title, so the database pre-filters on titles
 * (cheap) and the full rules then run on that short list.
 */
export async function fetchAlertMatches(
  alert: AlertCriteria,
  limit = 50
): Promise<{ matches: AlertMatch[]; total: number }> {
  const { role, skills } = alertPatternBodies(alert);
  const titleConditions = [
    ...(role.length > 0
      ? [`and(${role.map((b) => `title.imatch.${quoteLogicTreeValue(pgWholeWord(b))}`).join(',')})`]
      : []),
    ...skills.map((s) => `title.imatch.${quoteLogicTreeValue(pgWholeWord(s.body))}`),
  ];
  const levels = compatibleExperienceLevels(alert.experienceLevel);
  if (titleConditions.length === 0 || levels.length === 0) return { matches: [], total: 0 };

  type CandidateRow = JobListingRow & { search_text: string };
  const candidates: CandidateRow[] = [];
  for (let from = 0; ; from += MAX_PAGE) {
    const { data, error } = await newestFirst(
      supabase
        .from('job_listings')
        .select(`${LIST_COLUMNS}, search_text`)
        .in('experience_level', levels)
        .or(titleConditions.join(','))
    ).range(from, from + MAX_PAGE - 1);
    if (error) fail('Failed to load matching jobs', error);
    const rows = (data ?? []) as unknown as CandidateRow[];
    candidates.push(...rows);
    if (rows.length < MAX_PAGE) break;
  }

  const ranked = matchJobsToAlert(
    alert,
    candidates.map((row) => ({ ...row, text: row.search_text }))
  );
  return {
    total: ranked.length,
    matches: ranked.slice(0, limit).map((m) => ({
      job: mapJobListingRow(m.job),
      roleInTitle: m.roleInTitle,
      matchedSkills: m.matchedSkills,
    })),
  };
}
