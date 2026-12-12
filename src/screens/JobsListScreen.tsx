import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useJob } from '../context/JobContext';
import type { RootStackParamList, TabParamList } from '../navigation/types';
import { useAppTheme } from '../context/ThemeContext';
import { ThemeColors } from '../theme';
import { emptyFilters, hasActiveFilters, JobFilters } from '../filters';
import { FilterModal } from '../components/FilterModal';
import { fetchJobLocations, fetchJobsPage } from '../lib/jobsApi';
import type { Job } from '../types';

// Jobs are loaded from the database a page at a time as the list scrolls.
const PAGE_SIZE = 20;
// Wait for a pause in typing before querying the database for a keyword.
const SEARCH_DEBOUNCE_MS = 300;

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'JobsList'>,
  NativeStackScreenProps<RootStackParamList>
>;

export const JobsListScreen: React.FC<Props> = ({ navigation }) => {
  const {
    companies,
    getOpenRoleCount,
    loadError: companiesError,
    retryLoad: retryCompanies,
  } = useJob();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<JobFilters>(emptyFilters);
  const [filterModalVisible, setFilterModalVisible] = useState(false);

  // Distinct locations for the picker (from the job_locations view)
  const [availableLocations, setAvailableLocations] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetchJobLocations()
      .then((locations) => {
        if (!cancelled) setAvailableLocations(locations);
      })
      .catch((err) => console.error(err));
    return () => {
      cancelled = true;
    };
  }, []);

  // Distinct companies (that actually have jobs) for the picker
  const availableCompanies = useMemo(() => {
    const names = Array.from(
      new Set(companies.filter((c) => getOpenRoleCount(c.id) > 0).map((c) => c.name))
    );
    return names.sort();
  }, [companies, getOpenRoleCount]);

  const [debouncedQuery, setDebouncedQuery] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // Filtering and pagination run in the database.
  const [jobs, setJobs] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  // For a keyword search: how many results match in the title (listed
  // first), and the keyword the loaded results are for.
  const [titleMatches, setTitleMatches] = useState(0);
  const [resultQuery, setResultQuery] = useState('');
  const [pagesLoaded, setPagesLoaded] = useState(0);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  // Only responses for the latest search/filters may update the list, so a
  // slow earlier response can never overwrite a newer one.
  const latestRequest = useRef(0);

  // First page whenever the search or filters change.
  useEffect(() => {
    const requestId = ++latestRequest.current;
    setPageError(null);
    setLoadingMore(false);
    fetchJobsPage({ query: debouncedQuery, filters, page: 1, pageSize: PAGE_SIZE })
      .then((result) => {
        if (requestId !== latestRequest.current) return;
        setJobs(result.jobs);
        setTotal(result.total);
        setTitleMatches(result.titleMatches);
        setResultQuery(debouncedQuery.trim());
        setPagesLoaded(1);
        setHasLoaded(true);
      })
      .catch((err) => {
        if (requestId !== latestRequest.current) return;
        setPageError(err instanceof Error ? err.message : 'Failed to load jobs.');
      });
  }, [debouncedQuery, filters, reloadToken]);

  // Next page when the list is scrolled near its end.
  const loadMore = () => {
    if (!hasLoaded || loadingMore || pageError || jobs.length >= total) return;
    const requestId = latestRequest.current;
    setLoadingMore(true);
    fetchJobsPage({ query: debouncedQuery, filters, page: pagesLoaded + 1, pageSize: PAGE_SIZE })
      .then((result) => {
        if (requestId !== latestRequest.current) return;
        // De-duplicate in case rows shifted between page requests.
        setJobs((prev) => {
          const seen = new Set(prev.map((j) => j.id));
          return [...prev, ...result.jobs.filter((j) => !seen.has(j.id))];
        });
        setTotal(result.total);
        setPagesLoaded((p) => p + 1);
      })
      // Not shown as a full-screen error: the loaded jobs stay usable and
      // scrolling to the end again retries.
      .catch((err) => console.error(err))
      .finally(() => {
        if (requestId === latestRequest.current) setLoadingMore(false);
      });
  };

  const loading = !hasLoaded && !pageError;
  const loadError = pageError || companiesError;
  const retryLoad = () => {
    if (pageError) setReloadToken((t) => t + 1);
    if (companiesError) retryCompanies();
  };

  if (loadError) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>{loadError}</Text>
        <TouchableOpacity style={styles.retryButton} onPress={retryLoad}>
          <Text style={styles.retryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Loading jobs...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.searchBar}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search title, skill or company"
          placeholderTextColor={colors.textMuted}
          value={query}
          onChangeText={setQuery}
        />
      </View>

      <View style={styles.summaryRow}>
        <Text style={styles.resultCount} numberOfLines={2}>
          {total} jobs found
          {resultQuery && total > 0 ? ` · ${titleMatches} with "${resultQuery}" in the title` : ''}
        </Text>
        <TouchableOpacity style={styles.filterButton} onPress={() => setFilterModalVisible(true)}>
          <Text style={styles.filterButtonText}>
            Filters{hasActiveFilters(filters) ? ' •' : ''}
          </Text>
        </TouchableOpacity>
      </View>

      {jobs.length === 0 ? (
        <View style={styles.centered}>
          <Text style={styles.emptyTitle}>No matching jobs found</Text>
          <Text style={styles.emptyText}>Try broadening your search or resetting filters.</Text>
          {hasActiveFilters(filters) && (
            <TouchableOpacity style={styles.retryButton} onPress={() => setFilters(emptyFilters)}>
              <Text style={styles.retryButtonText}>Reset all filters</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <FlatList
          data={jobs}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            loadingMore ? <ActivityIndicator style={styles.listFooter} color={colors.primary} /> : null
          }
          renderItem={({ item, index }) => (
            <>
            {/* Title matches come first; mark where the rest begin. */}
            {resultQuery !== '' && index === titleMatches && titleMatches < total && (
              <View style={styles.dividerRow}>
                <Text style={styles.dividerText}>
                  {titleMatches === 0
                    ? `No job titles match "${resultQuery}" - these jobs mention it in the description`
                    : `Other jobs that mention "${resultQuery}" in the description`}
                </Text>
                <View style={styles.dividerLine} />
              </View>
            )}
            <TouchableOpacity
              style={styles.card}
              onPress={() => navigation.navigate('JobDetail', { jobId: item.id })}
            >
              <Text style={styles.jobTitle}>{item.title}</Text>
              <Text style={styles.companyName}>{item.companyName}</Text>
              <View style={styles.metaRow}>
                <Text style={styles.metaText}>{item.location}</Text>
                <Text style={styles.metaDot}>•</Text>
                <Text style={styles.metaText}>{item.jobType}</Text>
                <Text style={styles.metaDot}>•</Text>
                <Text style={styles.metaText}>{item.experienceLevel}</Text>
              </View>
            </TouchableOpacity>
            </>
          )}
        />
      )}

      <FilterModal
        visible={filterModalVisible}
        onClose={() => setFilterModalVisible(false)}
        filters={filters}
        onFilterChange={setFilters}
        availableLocations={availableLocations}
        availableCompanies={availableCompanies}
        resultCount={total}
      />
    </View>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  loadingText: { marginTop: 12, color: colors.textMuted, fontSize: 14 },
  errorText: { color: colors.danger, fontSize: 14, marginBottom: 16, textAlign: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 6 },
  emptyText: { fontSize: 13, color: colors.textMuted, textAlign: 'center', marginBottom: 16 },
  retryButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  retryButtonText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  searchBar: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  searchInput: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.border,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  resultCount: { fontSize: 12, color: colors.textMuted, flex: 1, marginRight: 10 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, marginBottom: 10 },
  dividerText: { fontSize: 12, fontWeight: '700', color: colors.textMuted, flexShrink: 1 },
  dividerLine: { flex: 1, minWidth: 20, height: 1, backgroundColor: colors.border },
  filterButton: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.surface,
  },
  filterButtonText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  listContent: { paddingHorizontal: 16, paddingBottom: 24 },
  listFooter: { marginVertical: 16 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  jobTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 2 },
  companyName: { fontSize: 13, color: colors.primary, fontWeight: '600', marginBottom: 6 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  metaText: { fontSize: 12, color: colors.textMuted },
  metaDot: { fontSize: 12, color: colors.textMuted, marginHorizontal: 6 },
});
