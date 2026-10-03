import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useJob } from '../context/JobContext';
import type { RootStackParamList } from '../navigation/types';
import { useAppTheme } from '../context/ThemeContext';
import { ThemeColors } from '../theme';
import { fetchJobsByIds } from '../lib/jobsApi';
import type { Job } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Saved'>;

export const SavedJobsScreen: React.FC<Props> = ({ navigation }) => {
  const { savedJobIds, currentUser } = useJob();
  const { colors } = useAppTheme();
  const styles = React.useMemo(() => createStyles(colors), [colors]);

  // Saved jobs are fetched by id; only ids not fetched yet trigger a request,
  // so un-saving a job (which only removes an id) needs no network round trip.
  const [savedJobsById, setSavedJobsById] = useState<Map<string, Job>>(new Map());
  const [requestedIds, setRequestedIds] = useState<Set<string>>(new Set());
  const [fetching, setFetching] = useState(false);

  useEffect(() => {
    const missing = savedJobIds.filter((jobId) => !requestedIds.has(jobId));
    if (missing.length === 0) return;
    setRequestedIds((prev) => new Set([...prev, ...missing]));
    setFetching(true);
    fetchJobsByIds(missing)
      .then((fetched) => {
        setSavedJobsById((prev) => {
          const next = new Map(prev);
          for (const job of fetched) next.set(job.id, job);
          return next;
        });
      })
      // Not retried automatically (that would loop on a persistent error);
      // reopening the screen retries.
      .catch((err) => console.error(err))
      .finally(() => setFetching(false));
  }, [savedJobIds, requestedIds]);

  // Only active jobs come back from the database, as before; in saved order.
  const savedJobs = useMemo(
    () => savedJobIds.map((jobId) => savedJobsById.get(jobId)).filter((job): job is Job => job !== undefined),
    [savedJobIds, savedJobsById]
  );

  if (!currentUser) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyTitle}>Sign in to save jobs</Text>
        <Text style={styles.emptyText}>Create an account to bookmark jobs and find them here later.</Text>
      </View>
    );
  }

  if (fetching && savedJobs.length === 0) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (savedJobs.length === 0) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyTitle}>No saved jobs yet</Text>
        <Text style={styles.emptyText}>Tap the star on any job to save it here.</Text>
      </View>
    );
  }

  return (
    <FlatList
      style={styles.container}
      data={savedJobs}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.listContent}
      renderItem={({ item }) => (
        <TouchableOpacity
          style={styles.card}
          onPress={() => navigation.navigate('JobDetail', { jobId: item.id })}
        >
          <Text style={styles.jobTitle}>{item.title}</Text>
          <Text style={styles.companyName}>{item.companyName}</Text>
          <Text style={styles.metaText}>{item.location}</Text>
        </TouchableOpacity>
      )}
    />
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 6 },
  emptyText: { fontSize: 13, color: colors.textMuted, textAlign: 'center' },
  listContent: { padding: 16 },
  card: {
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
});
