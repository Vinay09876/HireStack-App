import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { supabase } from '../lib/supabase';
import { fetchCompanyJobCounts } from '../lib/jobsApi';
import { Company, JobAlert, UserProfile } from '../types';

// Password reset happens on the website: the emailed link opens its reset page
// in the phone's browser, then the user signs in here with the new password.
// (Must be in Supabase Auth's allowed redirect URLs.)
const PASSWORD_RESET_URL = 'https://hirestack.vinaycode.com/reset-password';

WebBrowser.maybeCompleteAuthSession();

interface AuthUser {
  id: string;
  name: string;
  email: string;
  title: string;
}

interface JobContextType {
  companies: Company[];
  // Active-job count per company id. Jobs themselves are queried per screen
  // via src/lib/jobsApi.ts.
  getOpenRoleCount: (companyId: string) => number;
  loading: boolean;
  loadError: string | null;
  retryLoad: () => void;
  savedJobIds: string[];
  toggleSaveJob: (id: string) => void;
  isJobSaved: (id: string) => boolean;
  getCompanyById: (id: string) => Company | undefined;
  userProfile: UserProfile;
  currentUser: AuthUser | null;
  signUp: (email: string, password: string, name: string) => Promise<{ error?: string }>;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signInWithGoogle: () => Promise<{ error?: string }>;
  resetPassword: (email: string) => Promise<{ error?: string }>;
  logout: () => void;
  jobAlert: JobAlert | null;
  saveJobAlert: (alert: JobAlert) => Promise<{ error?: string }>;
  deleteJobAlert: () => Promise<{ error?: string }>;
}

const emptyProfile: UserProfile = {
  name: '',
  email: '',
  title: '',
  preferredRoles: [],
  preferredLocations: [],
  bio: '',
  notificationsEnabled: true,
};

function mapCompanyRow(row: any): Company {
  return {
    id: row.id,
    name: row.name,
    logoUrl: row.logo_url,
    about: row.about,
    websiteUrl: row.website_url,
    headquarters: row.headquarters,
    founded: row.founded,
    employees: row.employees,
    bannerGradient: row.banner_gradient,
  };
}

function mapProfileRow(row: any): UserProfile {
  return {
    name: row.name || '',
    email: row.email || '',
    title: row.title || '',
    preferredRoles: row.preferred_roles || [],
    preferredLocations: row.preferred_locations || [],
    bio: row.bio || '',
    notificationsEnabled: row.notifications_enabled ?? true,
  };
}

function mapJobAlertRow(row: any): JobAlert {
  return {
    role: row.role || '',
    skills: row.skills || [],
    experienceLevel: row.experience_level,
  };
}

const JobContext = createContext<JobContextType | undefined>(undefined);

export const JobProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyJobCounts, setCompanyJobCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [savedJobIds, setSavedJobIds] = useState<string[]>([]);
  const [userProfile, setUserProfile] = useState<UserProfile>(emptyProfile);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [jobAlert, setJobAlert] = useState<JobAlert | null>(null);

  // Load companies + their open-role counts on mount (and whenever retryLoad()
  // is called). Both are small (one row per company); job rows themselves are
  // never loaded wholesale.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    const timeoutId = setTimeout(() => {
      if (!cancelled) {
        cancelled = true;
        setLoadError('Loading is taking longer than expected. Please try again.');
        setLoading(false);
      }
    }, 20000);

    (async () => {
      try {
        const [{ data: companyRows, error: companyError }, counts] = await Promise.all([
          // Insertion order (the order companies were first scraped), made
          // deterministic with id as tie-breaker.
          supabase.from('companies').select('*').order('created_at').order('id'),
          fetchCompanyJobCounts(),
        ]);
        if (companyError) throw new Error(companyError.message);

        if (cancelled) return;

        setCompanies((companyRows || []).map(mapCompanyRow));
        setCompanyJobCounts(counts);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        console.error('Failed to load companies:', err);
        setLoadError(err instanceof Error ? err.message : 'Failed to load jobs.');
        setLoading(false);
      } finally {
        clearTimeout(timeoutId);
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [reloadToken]);

  const retryLoad = useCallback(() => setReloadToken((t: number) => t + 1), []);

  // Load the user's saved jobs + profile whenever their session changes
  const loadUserData = useCallback(async (userId: string) => {
    const [{ data: savedRows }, { data: profileRow }, { data: alertRow }] = await Promise.all([
      // Most recently saved first (deterministic Saved Jobs order).
      supabase
        .from('saved_jobs')
        .select('job_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .order('job_id'),
      supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
      supabase.from('job_alerts').select('*').eq('user_id', userId).maybeSingle(),
    ]);

    setSavedJobIds((savedRows || []).map((r: any) => r.job_id));
    if (profileRow) {
      setUserProfile(mapProfileRow(profileRow));
    } else {
      // The profile row is normally created by a database trigger at sign-up,
      // but it can go missing (e.g. profiles rows deleted by hand while the
      // auth account remains), so recreate it from the auth user.
      // ignoreDuplicates makes this a no-op if a row appeared in the meantime.
      // Needs the web repo's migration 004 insert policy.
      const { data: { user } } = await supabase.auth.getUser();
      if (user && user.id === userId) {
        const { data: created, error } = await supabase
          .from('profiles')
          .upsert(
            {
              id: user.id,
              name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
              email: user.email || '',
            },
            { onConflict: 'id', ignoreDuplicates: true }
          )
          .select()
          .maybeSingle();
        if (error) console.error('Failed to recreate missing profile:', error.message);
        if (created) setUserProfile(mapProfileRow(created));
      }
    }
    setJobAlert(alertRow ? mapJobAlertRow(alertRow) : null);
  }, []);

  // Auth session bootstrap + listener
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const user = session?.user;
    if (user) {
      setCurrentUser({
        id: user.id,
        name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
        email: user.email || '',
        title: 'Tech Professional',
      });
      loadUserData(user.id);
    } else {
      setCurrentUser(null);
      setSavedJobIds([]);
      setUserProfile(emptyProfile);
      setJobAlert(null);
    }
  }, [session, loadUserData]);

  const toggleSaveJob = async (id: string) => {
    if (!currentUser) return;
    const isSaved = savedJobIds.includes(id);

    // Optimistic update
    setSavedJobIds((prev) => (isSaved ? prev.filter((item) => item !== id) : [...prev, id]));

    if (isSaved) {
      const { error } = await supabase
        .from('saved_jobs')
        .delete()
        .eq('user_id', currentUser.id)
        .eq('job_id', id);
      if (error) {
        console.error('Failed to unsave job:', error.message);
        setSavedJobIds((prev) => [...prev, id]);
      }
    } else {
      const { error } = await supabase
        .from('saved_jobs')
        .insert({ user_id: currentUser.id, job_id: id });
      if (error) {
        console.error('Failed to save job:', error.message);
        setSavedJobIds((prev) => prev.filter((item) => item !== id));
      }
    }
  };

  const isJobSaved = (id: string) => savedJobIds.includes(id);

  const getCompanyById = (id: string) => companies.find((c) => c.id === id);

  const getOpenRoleCount = (companyId: string) => companyJobCounts[companyId] ?? 0;

  const signUp = async (email: string, password: string, name: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: name } },
    });
    if (error) return { error: error.message };
    // With email confirmation on, Supabase doesn't reveal an existing account
    // as an error: it returns a user with no identities instead.
    if (data.user && data.user.identities?.length === 0) return { error: 'User already registered' };
    return {};
  };

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: PASSWORD_RESET_URL });
    return { error: error?.message };
  };

  const saveJobAlert = async (alert: JobAlert) => {
    if (!currentUser) return { error: 'You must be signed in to save a job alert.' };
    const previous = jobAlert;
    setJobAlert(alert);
    const { error } = await supabase.from('job_alerts').upsert({
      user_id: currentUser.id,
      role: alert.role,
      skills: alert.skills,
      experience_level: alert.experienceLevel,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      console.error('Failed to save job alert:', error.message);
      setJobAlert(previous);
      return { error: error.message };
    }
    return {};
  };

  // Turns alerts off: with no job_alerts row the daily email skips the user.
  const deleteJobAlert = async () => {
    if (!currentUser) return { error: 'You must be signed in.' };
    const previous = jobAlert;
    setJobAlert(null);
    const { error } = await supabase.from('job_alerts').delete().eq('user_id', currentUser.id);
    if (error) {
      console.error('Failed to delete job alert:', error.message);
      setJobAlert(previous);
      return { error: error.message };
    }
    return {};
  };

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message };
  };

  const signInWithGoogle = async () => {
    // Supabase can't redirect straight into the app, so it lands on this
    // deep link (registered as a redirect URL in the Supabase dashboard),
    // which the OS hands back to the in-app browser session below.
    const redirectTo = Linking.createURL('/auth/callback');

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true },
    });
    if (error || !data?.url) {
      return { error: error?.message || 'Could not start Google sign-in.' };
    }

    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (result.type !== 'success' || !result.url) {
      return result.type === 'cancel' || result.type === 'dismiss'
        ? {}
        : { error: 'Google sign-in did not complete.' };
    }

    const url = new URL(result.url.replace('#', '?'));
    const accessToken = url.searchParams.get('access_token');
    const refreshToken = url.searchParams.get('refresh_token');
    if (!accessToken || !refreshToken) {
      return { error: 'Google sign-in did not return a valid session.' };
    }

    const { error: sessionError } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    return { error: sessionError?.message };
  };

  const logout = () => {
    supabase.auth.signOut();
  };

  return (
    <JobContext.Provider
      value={{
        companies,
        getOpenRoleCount,
        loading,
        loadError,
        retryLoad,
        savedJobIds,
        toggleSaveJob,
        isJobSaved,
        getCompanyById,
        userProfile,
        currentUser,
        signUp,
        signIn,
        signInWithGoogle,
        resetPassword,
        logout,
        jobAlert,
        saveJobAlert,
        deleteJobAlert,
      }}
    >
      {children}
    </JobContext.Provider>
  );
};

export const useJob = (): JobContextType => {
  const context = useContext(JobContext);
  if (!context) {
    throw new Error('useJob must be used within a JobProvider');
  }
  return context;
};
