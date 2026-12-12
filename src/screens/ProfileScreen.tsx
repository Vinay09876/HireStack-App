import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useJob } from '../context/JobContext';
import type { RootStackParamList, TabParamList } from '../navigation/types';
import { useAppTheme } from '../context/ThemeContext';
import { ThemeColors } from '../theme';
import { GoogleIcon } from '../components/GoogleIcon';

// Google sign-in needs a standalone dev client (not Expo Go) so the app can
// own its own hirestackmobile:// redirect scheme - hidden until that's built.
const GOOGLE_SIGN_IN_ENABLED = false;

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Profile'>,
  NativeStackScreenProps<RootStackParamList>
>;

export const ProfileScreen: React.FC<Props> = ({ navigation }) => {
  const { currentUser, userProfile, savedJobIds, signIn, signUp, signInWithGoogle, resetPassword, logout } = useJob();
  const { theme, colors, toggleTheme } = useAppTheme();
  const styles = React.useMemo(() => createStyles(colors), [colors]);
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sign-up failed because the email already has an account: offer sign-in
  // and password reset instead of the raw error.
  const [accountExists, setAccountExists] = useState(false);
  // Forgot password: the address a reset link was sent to, and the seconds
  // until another may be requested (Supabase rate-limits these emails).
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const switchMode = (next: 'login' | 'signup' | 'forgot') => {
    setMode(next);
    setError(null);
    setAccountExists(false);
    setResetSentTo(null);
  };

  if (currentUser) {
    return (
      <View style={styles.container}>
        <View style={styles.avatarCircle}>
          <Text style={styles.avatarInitial}>{currentUser.name.charAt(0).toUpperCase()}</Text>
        </View>
        <Text style={styles.name}>{currentUser.name}</Text>
        <Text style={styles.email}>{currentUser.email}</Text>
        {userProfile.title ? <Text style={styles.title}>{userProfile.title}</Text> : null}

        <TouchableOpacity style={styles.savedRow} onPress={() => navigation.navigate('Saved')}>
          <Text style={styles.savedRowText}>★ Saved Jobs ({savedJobIds.length})</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.themeRow} onPress={toggleTheme}>
          <Text style={styles.themeRowText}>{theme === 'dark' ? '☀️ Switch to Light Mode' : '🌙 Switch to Dark Mode'}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.logoutButton} onPress={logout}>
          <Text style={styles.logoutButtonText}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const sendResetLink = async () => {
    setError(null);
    const address = email.trim();
    if (!address) {
      setError('Please enter your email address.');
      return;
    }
    setSubmitting(true);
    const result = await resetPassword(address);
    setSubmitting(false);
    if (result.error) {
      // e.g. "For security purposes, you can only request this after 42 seconds."
      const wait = /after (\d+) seconds?/i.exec(result.error);
      if (wait) setResendIn(Number(wait[1]));
      setError(result.error);
      return;
    }
    setResetSentTo(address);
    setResendIn(60);
  };

  const handleSubmit = async () => {
    setError(null);
    setAccountExists(false);
    if (mode === 'forgot') {
      await sendResetLink();
      return;
    }
    if (!email.trim() || !password.trim() || (mode === 'signup' && !name.trim())) {
      setError('Please fill in all fields.');
      return;
    }
    setSubmitting(true);
    const result =
      mode === 'signup' ? await signUp(email.trim(), password, name.trim()) : await signIn(email.trim(), password);
    setSubmitting(false);
    if (result.error) {
      if (mode === 'signup' && /already registered|already exists/i.test(result.error)) {
        setAccountExists(true);
        setError(
          `An account with ${email.trim()} already exists. Sign in instead, or reset your password if you've forgotten it.`
        );
      } else {
        setError(result.error);
      }
    } else if (mode === 'signup') {
      Alert.alert('Check your email', 'Confirm your email to finish signing up, then sign in.');
      setMode('login');
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleSubmitting(true);
    const result = await signInWithGoogle();
    setGoogleSubmitting(false);
    if (result.error) {
      setError(result.error);
    }
  };

  if (mode === 'forgot') {
    return (
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Text style={styles.formTitle}>{resetSentTo ? 'Check your email' : 'Reset your password'}</Text>
        {resetSentTo ? (
          <Text style={styles.helpText}>
            If an account exists for {resetSentTo}, we've sent a link to reset your password. Open it on this
            phone, choose a new password, then come back and sign in.
          </Text>
        ) : (
          <>
            <Text style={styles.helpText}>Enter your account email and we'll send you a link to set a new password.</Text>
            <TextInput
              style={styles.input}
              placeholder="Email"
              placeholderTextColor={colors.textMuted}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
            />
          </>
        )}

        {error && <Text style={styles.errorText}>{error}</Text>}

        <TouchableOpacity
          style={[styles.submitButton, (submitting || resendIn > 0) && styles.disabledButton]}
          onPress={sendResetLink}
          disabled={submitting || resendIn > 0}
        >
          <Text style={styles.submitButtonText}>
            {submitting
              ? 'Sending...'
              : resendIn > 0
                ? `Resend in ${resendIn}s`
                : resetSentTo
                  ? 'Resend link'
                  : 'Send reset link'}
          </Text>
        </TouchableOpacity>

        {resetSentTo && (
          <TouchableOpacity onPress={() => { setResetSentTo(null); setError(null); }}>
            <Text style={styles.switchModeText}>Use a different email</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={() => switchMode('login')}>
          <Text style={styles.switchModeText}>Back to Sign In</Text>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Text style={styles.formTitle}>{mode === 'login' ? 'Sign In' : 'Create Account'}</Text>

      {mode === 'signup' && (
        <TextInput
          style={styles.input}
          placeholder="Full name"
          placeholderTextColor={colors.textMuted}
          value={name}
          onChangeText={setName}
        />
      )}
      <TextInput
        style={styles.input}
        placeholder="Email"
        placeholderTextColor={colors.textMuted}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        placeholderTextColor={colors.textMuted}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
      />

      {mode === 'login' && (
        <TouchableOpacity onPress={() => switchMode('forgot')} style={styles.forgotLink}>
          <Text style={styles.forgotLinkText}>Forgot password?</Text>
        </TouchableOpacity>
      )}

      {error && <Text style={styles.errorText}>{error}</Text>}

      {accountExists && (
        <View style={styles.accountExistsRow}>
          <TouchableOpacity style={styles.secondaryButton} onPress={() => switchMode('login')}>
            <Text style={styles.secondaryButtonText}>Sign in instead</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryButton} onPress={() => switchMode('forgot')}>
            <Text style={styles.secondaryButtonText}>Reset password</Text>
          </TouchableOpacity>
        </View>
      )}

      <TouchableOpacity style={styles.submitButton} onPress={handleSubmit} disabled={submitting}>
        <Text style={styles.submitButtonText}>
          {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Sign Up'}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity onPress={() => switchMode(mode === 'login' ? 'signup' : 'login')}>
        <Text style={styles.switchModeText}>
          {mode === 'login' ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
        </Text>
      </TouchableOpacity>

      {GOOGLE_SIGN_IN_ENABLED && (
        <>
          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>or</Text>
            <View style={styles.dividerLine} />
          </View>

          <TouchableOpacity
            style={styles.googleButton}
            onPress={handleGoogleSignIn}
            disabled={googleSubmitting}
          >
            {!googleSubmitting && <GoogleIcon size={16} />}
            <Text style={styles.googleButtonText}>
              {googleSubmitting ? 'Opening Google...' : 'Continue with Google'}
            </Text>
          </TouchableOpacity>
        </>
      )}

      <TouchableOpacity style={styles.themeRow} onPress={toggleTheme}>
        <Text style={styles.themeRowText}>{theme === 'dark' ? '☀️ Switch to Light Mode' : '🌙 Switch to Dark Mode'}</Text>
      </TouchableOpacity>
    </KeyboardAvoidingView>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: 24, justifyContent: 'center' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', marginTop: 20, marginBottom: 4 },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.border },
  dividerText: { color: colors.textMuted, fontSize: 12, marginHorizontal: 10 },
  googleButton: {
    marginTop: 12,
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: colors.surface,
  },
  googleButtonText: { color: colors.text, fontWeight: '700', fontSize: 14 },
  savedRow: {
    marginTop: 20,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  savedRowText: { color: colors.text, fontWeight: '600', fontSize: 13 },
  themeRow: {
    marginTop: 16,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  themeRowText: { color: colors.text, fontWeight: '600', fontSize: 13 },
  avatarCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 12,
  },
  avatarInitial: { color: '#fff', fontSize: 28, fontWeight: '700' },
  name: { fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center' },
  email: { fontSize: 13, color: colors.textMuted, textAlign: 'center', marginTop: 2 },
  title: { fontSize: 12, color: colors.textMuted, textAlign: 'center', marginTop: 6 },
  logoutButton: {
    marginTop: 24,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  logoutButtonText: { color: colors.danger, fontWeight: '700', fontSize: 14 },
  formTitle: { fontSize: 20, fontWeight: '800', color: colors.text, marginBottom: 20, textAlign: 'center' },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: colors.text,
    marginBottom: 12,
  },
  errorText: { color: colors.danger, fontSize: 12, marginBottom: 12, textAlign: 'center' },
  submitButton: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  submitButtonText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  switchModeText: { color: colors.primary, fontSize: 12, textAlign: 'center', marginTop: 16 },
  helpText: { color: colors.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center', marginBottom: 16 },
  disabledButton: { opacity: 0.5 },
  forgotLink: { alignSelf: 'flex-end', marginTop: -4, marginBottom: 12 },
  forgotLinkText: { color: colors.primary, fontSize: 12, fontWeight: '600' },
  accountExistsRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  secondaryButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryButtonText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
});
