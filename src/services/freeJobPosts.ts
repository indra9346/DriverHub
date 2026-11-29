/**
 * Free job posts (supabase-free-job-posts-2026-11.sql): every employer can
 * post a number of jobs for free (2 to start with). Administrators change the
 * number for everyone or for one employer. The database decides what a
 * publish uses: a paid job credit, then a free plan slot, then a free post.
 */
import { supabase } from './supabaseClient';
import type { EmployerSubscription } from '../types';

export interface FreeJobPostAllowance {
  employerId: string;
  /** The platform number (Admin -> Settings). */
  defaultLimit: number;
  /** This employer's own number, or null when the platform number applies. */
  customLimit: number | null;
  /** The number that applies to this employer. */
  limit: number;
  used: number;
  remaining: number;
}

const toAllowance = (row: any): FreeJobPostAllowance => ({
  employerId: row.employer_id,
  defaultLimit: Number(row.default_limit) || 0,
  customLimit: row.custom_limit === null || row.custom_limit === undefined ? null : Number(row.custom_limit),
  limit: Number(row.free_limit) || 0,
  used: Number(row.used) || 0,
  remaining: Number(row.remaining) || 0,
});

const readableError = (error: { message?: string; code?: string } | null, fallback: string) => {
  if (!error) return fallback;
  // The database change has not been run yet (function missing).
  if (error.code === 'PGRST202' || /could not find the function|does not exist/i.test(error.message || '')) {
    return 'Free job posts are not set up in the database yet. Run supabase-free-job-posts-2026-11.sql in Supabase.';
  }
  return error.message || fallback;
};

/** Employers get their own numbers; administrators get every employer (or one). */
export async function fetchFreeJobPosts(employerId?: string): Promise<FreeJobPostAllowance[]> {
  const { data, error } = await supabase.rpc('get_driverhub_free_job_posts', employerId ? { p_employer_id: employerId } : {});
  if (error) throw new Error(readableError(error, 'Could not load free job posts.'));
  return (data || []).map(toAllowance);
}

/** The platform number, or null when it cannot be read. */
export async function fetchDefaultFreeJobPosts(): Promise<number | null> {
  const { data, error } = await supabase.rpc('driverhub_default_free_job_posts');
  if (error || data === null || data === undefined) return null;
  const value = Number(data);
  return Number.isFinite(value) ? value : null;
}

/** Administrators: one employer's number (null = use the platform number). Returns posts left. */
export async function setEmployerFreeJobPosts(employerId: string, limit: number | null): Promise<number> {
  const { data, error } = await supabase.rpc('set_driverhub_free_job_posts', { p_employer_id: employerId, p_limit: limit });
  if (error) throw new Error(readableError(error, 'Could not save the free job posts.'));
  return Number(data) || 0;
}

/** Administrators: the platform number for every employer without their own number. */
export async function setDefaultFreeJobPosts(limit: number): Promise<number> {
  const { data, error } = await supabase.rpc('set_driverhub_default_free_job_posts', { p_limit: limit });
  if (error) throw new Error(readableError(error, 'Could not save the free job posts.'));
  return Number(data) || 0;
}

/** A whole number from 0 to 1000, or null when the text is not one. */
export function parseFreePostNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,4}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 0 && value <= 1000 ? value : null;
}

// ---------------------------------------------------------------------------
// What publishing one job will use, mirroring the database order.
// ---------------------------------------------------------------------------
export type PublishCost = 'credit' | 'slot' | 'free' | 'none' | 'unknown';

export function planIsActive(subscription: EmployerSubscription): boolean {
  return subscription.status === 'active' && Date.parse(subscription.expiresAt) > Date.now();
}

/** Free job posts left, or null while unknown (not loaded / database not updated). */
export function freePostsLeft(subscription: EmployerSubscription): number | null {
  if (typeof subscription.freePostsLimit !== 'number' || typeof subscription.freePostsUsed !== 'number') return null;
  return Math.max(subscription.freePostsLimit - subscription.freePostsUsed, 0);
}

/** `openJobs`: the employer's live or waiting-for-review jobs (they fill plan slots). */
export function nextPublishCost(subscription: EmployerSubscription, openJobs: number): PublishCost {
  if (planIsActive(subscription)) {
    if (subscription.jobCredits > 0) return 'credit';
    if ((subscription.activeJobSlots || 0) > openJobs) return 'slot';
  }
  const left = freePostsLeft(subscription);
  if (left === null) return 'unknown';
  return left > 0 ? 'free' : 'none';
}

/** Short text for publish buttons, e.g. "uses 1 free post". */
export function publishCostLabel(cost: PublishCost, lang: 'en' | 'kn'): string {
  if (lang === 'kn') {
    switch (cost) {
      case 'credit': return '1 ಕ್ರೆಡಿಟ್ ಬಳಸುತ್ತದೆ';
      case 'slot': return 'ಪ್ಲಾನ್ ಸ್ಲಾಟ್ ಬಳಸುತ್ತದೆ';
      case 'free': return '1 ಉಚಿತ ಪೋಸ್ಟ್ ಬಳಸುತ್ತದೆ';
      case 'none': return 'ಪ್ಲಾನ್ ಬೇಕು';
      default: return '1 ಪೋಸ್ಟ್ ಬಳಸುತ್ತದೆ';
    }
  }
  switch (cost) {
    case 'credit': return 'uses 1 credit';
    case 'slot': return 'uses a plan slot';
    case 'free': return 'uses 1 free post';
    case 'none': return 'needs a plan';
    default: return 'uses 1 post';
  }
}
