import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useJob } from '../context/JobContext';
import { useAppTheme } from '../context/ThemeContext';
import { ThemeColors } from '../theme';
import type { RootStackParamList, TabParamList } from '../navigation/types';
import type { ExperienceLevel, JobAlert } from '../types';
import { AlertMatch, fetchAlertMatches } from '../lib/jobsApi';

// Same options and suggestions as the website's Job Alerts page.
const EXPERIENCE_OPTIONS: { value: ExperienceLevel; label: string }[] = [
  { value: 'Entry', label: 'Entry (0-2 yrs)' },
  { value: 'Mid', label: 'Mid (2-5 yrs)' },
  { value: 'Senior', label: 'Senior (5-9 yrs)' },
  { value: 'Lead', label: 'Lead (8+ yrs)' },
];

const SKILL_SUGGESTIONS = [
  'React.js', 'Next.js', 'Node.js', 'TypeScript', 'JavaScript', 'Python', 'Java', 'Spring Boot', 'AWS', 'Docker',
  'Kubernetes', 'SQL', 'MongoDB', 'GraphQL', 'Angular', 'Vue.js', 'Go', 'Rust', 'CI/CD', 'Machine Learning',
];

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Alerts'>,
  NativeStackScreenProps<RootStackParamList>
>;

export const JobAlertsScreen: React.FC<Props> = ({ navigation }) => {
  const { currentUser, jobAlert, saveJobAlert, deleteJobAlert } = useJob();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [role, setRole] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState('');
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>('Mid');
  const [saving, setSaving] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Fill the form from the saved alert (and clear it when the alert goes away).
  useEffect(() => {
    setRole(jobAlert?.role ?? '');
    setSkills(jobAlert?.skills ?? []);
    setExperienceLevel(jobAlert?.experienceLevel ?? 'Mid');
  }, [jobAlert]);

  if (!currentUser) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.signedOutContent}>
        <View style={styles.iconCircle}>
          <Text style={styles.iconText}>🔔</Text>
        </View>
        <Text style={styles.heroTitle}>Never miss a role that's right for you</Text>
        <Text style={styles.heroBody}>
          Tell us the role, skills, and experience level you're targeting. Every day we scan newly posted openings
          from 75+ top tech companies and email you only the ones that genuinely match.
        </Text>
        <View style={styles.featureCard}>
          <Text style={styles.featureTitle}>✓ Smart matching</Text>
          <Text style={styles.featureBody}>Matched on role, skills and experience, so you only see relevant openings.</Text>
        </View>
        <View style={styles.featureCard}>
          <Text style={styles.featureTitle}>✉ Daily digest</Text>
          <Text style={styles.featureBody}>One email a day with new matches, never a flood of notifications.</Text>
        </View>
        <TouchableOpacity style={styles.primaryButton} onPress={() => navigation.navigate('Profile')}>
          <Text style={styles.primaryButtonText}>Sign in to set up alerts</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  const addSkill = (skill: string) => {
    const trimmed = skill.trim().replace(/,+$/, '').trim();
    setSkillInput('');
    if (!trimmed) return;
    if (skills.some((s) => s.toLowerCase() === trimmed.toLowerCase())) return;
    setSkills((prev) => [...prev, trimmed]);
  };

  const canSubmit = role.trim().length > 0 && skills.length >= 3 && !saving;

  const handleSave = async () => {
    setError(null);
    setSuccess(false);
    if (!role.trim()) {
      setError('Please enter a target role.');
      return;
    }
    if (skills.length < 3) {
      setError('Please add at least 3 skills so we can match you accurately.');
      return;
    }
    setSaving(true);
    const { error: saveError } = await saveJobAlert({ role: role.trim(), skills, experienceLevel });
    setSaving(false);
    if (saveError) setError(saveError);
    else setSuccess(true);
  };

  const handleTurnOff = () => {
    Alert.alert('Turn off job alerts?', 'You will stop receiving the daily email.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Turn off',
        style: 'destructive',
        onPress: async () => {
          setError(null);
          setSuccess(false);
          setTurningOff(true);
          const { error: deleteError } = await deleteJobAlert();
          setTurningOff(false);
          if (deleteError) setError(deleteError);
        },
      },
    ]);
  };

  const suggestions = SKILL_SUGGESTIONS.filter((s) => !skills.some((sk) => sk.toLowerCase() === s.toLowerCase()));

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.pageTitle}>{jobAlert ? 'Update your alert' : 'Set up your job alert'}</Text>
        <Text style={styles.pageSubtitle}>
          We'll email <Text style={styles.bold}>{currentUser.email}</Text> once a day with new openings that match.
        </Text>

        <View style={styles.card}>
          <Text style={styles.label}>TARGET ROLE</Text>
          <TextInput
            style={styles.input}
            value={role}
            onChangeText={setRole}
            placeholder="e.g. Frontend Developer"
            placeholderTextColor={colors.textMuted}
          />

          <Text style={styles.label}>
            SKILLS <Text style={styles.labelHint}>(add at least 3)</Text>
          </Text>
          {skills.length > 0 && (
            <View style={styles.chipRow}>
              {skills.map((skill) => (
                <TouchableOpacity
                  key={skill}
                  style={styles.chip}
                  onPress={() => setSkills((prev) => prev.filter((s) => s !== skill))}
                  accessibilityLabel={`Remove ${skill}`}
                >
                  <Text style={styles.chipText}>{skill}  ✕</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <TextInput
            style={styles.input}
            value={skillInput}
            onChangeText={(text) => (text.endsWith(',') ? addSkill(text) : setSkillInput(text))}
            onSubmitEditing={() => addSkill(skillInput)}
            onBlur={() => {
              if (skillInput.trim()) addSkill(skillInput);
            }}
            placeholder="Type a skill and press Enter"
            placeholderTextColor={colors.textMuted}
            returnKeyType="done"
            submitBehavior="submit"
            autoCapitalize="none"
          />
          <View style={styles.chipRow}>
            {suggestions.map((s) => (
              <TouchableOpacity key={s} style={styles.suggestion} onPress={() => addSkill(s)}>
                <Text style={styles.suggestionText}>+ {s}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>EXPERIENCE LEVEL</Text>
          <View style={styles.chipRow}>
            {EXPERIENCE_OPTIONS.map((opt) => {
              const selected = experienceLevel === opt.value;
              return (
                <TouchableOpacity
                  key={opt.value}
                  style={[styles.levelOption, selected && styles.levelOptionSelected]}
                  onPress={() => setExperienceLevel(opt.value)}
                >
                  <Text style={[styles.levelText, selected && styles.levelTextSelected]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {error && <Text style={styles.errorText}>{error}</Text>}
          {success && (
            <Text style={styles.successText}>
              ✓ Your job alert is saved. We'll email you once a day when new matching jobs are posted.
            </Text>
          )}

          <TouchableOpacity
            style={[styles.primaryButton, !canSubmit && styles.disabledButton]}
            onPress={handleSave}
            disabled={!canSubmit}
          >
            <Text style={styles.primaryButtonText}>
              {saving ? 'Saving...' : jobAlert ? 'Update Alert' : 'Save Alert'}
            </Text>
          </TouchableOpacity>

          {jobAlert && (
            <TouchableOpacity style={styles.turnOffButton} onPress={handleTurnOff} disabled={turningOff}>
              <Text style={styles.turnOffText}>{turningOff ? 'Turning off...' : 'Turn off job alerts'}</Text>
            </TouchableOpacity>
          )}
        </View>

        {jobAlert && (
          <AlertMatches
            alert={jobAlert}
            styles={styles}
            colors={colors}
            onOpenJob={(jobId) => navigation.navigate('JobDetail', { jobId })}
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

// The open jobs the saved alert matches right now (same rules as the email).
const AlertMatches: React.FC<{
  alert: JobAlert;
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
  onOpenJob: (jobId: string) => void;
}> = ({ alert, styles, colors, onOpenJob }) => {
  type State =
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'done'; matches: AlertMatch[]; total: number };
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reloadToken, setReloadToken] = useState(0);
  const alertKey = JSON.stringify(alert);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    fetchAlertMatches(alert)
      .then(({ matches, total }) => {
        if (!cancelled) setState({ status: 'done', matches, total });
      })
      .catch((err) => {
        if (!cancelled) setState({ status: 'error', message: err instanceof Error ? err.message : 'Failed to load matches.' });
      });
    return () => {
      cancelled = true;
    };
    // alertKey covers every field of `alert`.
  }, [alertKey, reloadToken]);

  return (
    <View style={styles.matchesSection}>
      <Text style={styles.sectionTitle}>Jobs matching your alert right now</Text>
      <Text style={styles.sectionSubtitle}>The daily email only includes ones posted since your last email.</Text>

      {state.status === 'loading' && <ActivityIndicator style={styles.loader} color={colors.primary} />}

      {state.status === 'error' && (
        <View style={styles.emptyCard}>
          <Text style={styles.errorText}>{state.message}</Text>
          <TouchableOpacity onPress={() => setReloadToken((t) => t + 1)}>
            <Text style={styles.linkText}>Try again</Text>
          </TouchableOpacity>
        </View>
      )}

      {state.status === 'done' && state.matches.length === 0 && (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No open jobs match yet</Text>
          <Text style={styles.emptyBody}>
            We'll email you as soon as one is posted. A broader role (e.g. "Software Engineer") or more skills will
            match more jobs.
          </Text>
        </View>
      )}

      {state.status === 'done' && state.matches.length > 0 && (
        <>
          <Text style={styles.matchCount}>
            {state.total} matching job{state.total === 1 ? '' : 's'}
            {state.total > state.matches.length ? ` · showing the best ${state.matches.length}` : ''}
          </Text>
          {state.matches.map((m) => (
            <TouchableOpacity key={m.job.id} style={styles.jobCard} onPress={() => onOpenJob(m.job.id)}>
              <Text style={styles.jobTitle}>{m.job.title}</Text>
              <Text style={styles.companyName}>{m.job.companyName}</Text>
              <Text style={styles.metaText}>
                {m.job.location} • {m.job.experienceLevel}
              </Text>
              <Text style={styles.matchReason}>
                {m.roleInTitle ? 'Matches your role' : 'Matches your skills'} · {m.matchedSkills.join(', ')}
              </Text>
            </TouchableOpacity>
          ))}
        </>
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 40 },
    signedOutContent: { padding: 24, alignItems: 'center' },
    iconCircle: {
      width: 56,
      height: 56,
      borderRadius: 18,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 16,
      marginBottom: 20,
    },
    iconText: { fontSize: 24 },
    heroTitle: { fontSize: 22, fontWeight: '800', color: colors.text, textAlign: 'center', marginBottom: 10 },
    heroBody: { fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 20, marginBottom: 20 },
    featureCard: {
      alignSelf: 'stretch',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 14,
      marginBottom: 10,
    },
    featureTitle: { fontSize: 13, fontWeight: '700', color: colors.text, marginBottom: 4 },
    featureBody: { fontSize: 12, color: colors.textMuted, lineHeight: 18 },
    pageTitle: { fontSize: 20, fontWeight: '800', color: colors.text },
    pageSubtitle: { fontSize: 13, color: colors.textMuted, marginTop: 4, marginBottom: 16, lineHeight: 19 },
    bold: { fontWeight: '700', color: colors.text },
    card: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 16,
      padding: 16,
    },
    label: { fontSize: 11, fontWeight: '800', color: colors.textMuted, letterSpacing: 0.6, marginBottom: 8, marginTop: 4 },
    labelHint: { fontWeight: '500', letterSpacing: 0 },
    input: {
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 14,
      color: colors.text,
      marginBottom: 12,
    },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
    chip: { backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
    chipText: { color: '#fff', fontSize: 12, fontWeight: '700' },
    suggestion: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 5 },
    suggestionText: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
    levelOption: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
    levelOptionSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
    levelText: { color: colors.text, fontSize: 12, fontWeight: '600' },
    levelTextSelected: { color: '#fff' },
    errorText: { color: colors.danger, fontSize: 12, marginBottom: 12, textAlign: 'center' },
    successText: { color: colors.success, fontSize: 12, marginBottom: 12, textAlign: 'center', lineHeight: 18 },
    primaryButton: {
      alignSelf: 'stretch',
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: 'center',
      marginTop: 8,
    },
    primaryButtonText: { color: '#fff', fontWeight: '700', fontSize: 14 },
    disabledButton: { opacity: 0.45 },
    turnOffButton: { paddingVertical: 12, alignItems: 'center', marginTop: 4 },
    turnOffText: { color: colors.danger, fontWeight: '600', fontSize: 12 },
    matchesSection: { marginTop: 24 },
    sectionTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
    sectionSubtitle: { fontSize: 12, color: colors.textMuted, marginTop: 4, marginBottom: 12, lineHeight: 17 },
    loader: { marginVertical: 24 },
    emptyCard: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 18,
      alignItems: 'center',
    },
    emptyTitle: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: 4 },
    emptyBody: { fontSize: 12, color: colors.textMuted, textAlign: 'center', lineHeight: 18 },
    linkText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
    matchCount: { fontSize: 12, fontWeight: '700', color: colors.textMuted, marginBottom: 10 },
    jobCard: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 14,
      marginBottom: 10,
      borderWidth: 1,
      borderColor: colors.border,
    },
    jobTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 2 },
    companyName: { fontSize: 13, color: colors.primary, fontWeight: '600', marginBottom: 4 },
    metaText: { fontSize: 12, color: colors.textMuted },
    matchReason: { fontSize: 11, color: colors.textMuted, marginTop: 6, fontStyle: 'italic' },
  });
