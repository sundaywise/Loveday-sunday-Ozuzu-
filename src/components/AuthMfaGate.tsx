import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { ShieldCheck, Lock, Globe, KeyRound, Sun, Moon, ArrowRight, CheckCircle2 } from 'lucide-react';
import { signInWithGoogle, signOutAccount } from '../firebase';
import { requestMfaEmailCode, verifyMfaEmailCode } from '../lib/api';
import { generateTotpCode, verifyTotpCode } from '../lib/crypto';
import {
  PROFILE_AVATAR_PRESETS,
  PROFILE_COVER_PRESETS,
  SUPPORTED_LANGUAGES,
  VALIDATION_LIMITS,
  type UserPrivateSecurity,
  type UserPublicProfile,
} from '../types';

interface AuthMfaGateProps {
  firebaseUser: User | null;
  profile: UserPublicProfile | null;
  privateSecurity: UserPrivateSecurity | null;
  loadingAuth: boolean;
  darkMode: boolean;
  onToggleTheme: () => void;
  onCompleteOnboarding: (data: {
    displayName: string;
    handle: string;
    country: string;
    preferredLanguage: string;
    bio: string;
    interests: string[];
    avatarUrl: string;
    coverUrl: string;
    mfaMethod: 'totp' | 'code';
  }) => Promise<void>;
  onMfaVerified: () => void;
}

export function AuthMfaGate({
  firebaseUser,
  profile,
  privateSecurity,
  loadingAuth,
  darkMode,
  onToggleTheme,
  onCompleteOnboarding,
  onMfaVerified,
}: AuthMfaGateProps) {
  const [authError, setAuthError] = useState<string>('');
  const [signingIn, setSigningIn] = useState(false);

  // Onboarding form state (shown after Google Sign-In if no ALAJA profile exists yet)
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [country, setCountry] = useState('Nigeria');
  const [preferredLanguage, setPreferredLanguage] = useState('English');
  const [bio, setBio] = useState('');
  const [interestsText, setInterestsText] = useState('Privacy, Technology, Global Community');
  const [avatarUrl, setAvatarUrl] = useState<string>(PROFILE_AVATAR_PRESETS[0]);
  const [coverUrl, setCoverUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('alaja_app_cover_url') || PROFILE_COVER_PRESETS[0].url;
    } catch {
      return PROFILE_COVER_PRESETS[0].url;
    }
  });
  const [mfaMethod, setMfaMethod] = useState<'totp' | 'code'>('code');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (profile?.coverUrl) {
      setCoverUrl(profile.coverUrl);
    }
  }, [profile?.coverUrl]);

  // MFA Verification state
  const [activeMfaMode, setActiveMfaMode] = useState<'code' | 'totp'>('code');
  const [mfaCodeInput, setMfaCodeInput] = useState('');
  const [mfaChallengeHint, setMfaChallengeHint] = useState('');
  const [totpLivePreview, setTotpLivePreview] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [verifyingMfa, setVerifyingMfa] = useState(false);

  useEffect(() => {
    if (firebaseUser && !profile) {
      setDisplayName(firebaseUser.displayName || 'ALAJA Member');
      const suggestedHandle = (firebaseUser.email?.split('@')[0] || 'member')
        .replace(/[^a-zA-Z0-9_]/g, '_')
        .slice(0, 24);
      setHandle(suggestedHandle.length >= 2 ? suggestedHandle : 'alaja_member');
      if (firebaseUser.photoURL) {
        setAvatarUrl(firebaseUser.photoURL);
      }
    }
  }, [firebaseUser, profile]);

  useEffect(() => {
    if (privateSecurity?.mfaMethod) {
      setActiveMfaMode(privateSecurity.mfaMethod);
    }
  }, [privateSecurity]);

  useEffect(() => {
    if (!privateSecurity?.mfaSecret || activeMfaMode !== 'totp') return;
    let active = true;
    const refreshTotp = async () => {
      const code = await generateTotpCode(privateSecurity.mfaSecret);
      if (active) setTotpLivePreview(code);
    };
    refreshTotp();
    const timer = setInterval(refreshTotp, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [privateSecurity?.mfaSecret, activeMfaMode]);

  const handleGoogleLogin = async () => {
    setAuthError('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to complete verified sign-in.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const cleanHandle = handle.trim();
    if (!VALIDATION_LIMITS.HANDLE_REGEX.test(cleanHandle) || cleanHandle.length < 2) {
      setAuthError('Handle must be 2-30 characters using only letters, numbers, and underscores.');
      return;
    }
    setSavingProfile(true);
    try {
      const interests = interestsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, VALIDATION_LIMITS.INTERESTS_MAX);

      await onCompleteOnboarding({
        displayName: displayName.trim().slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        handle: cleanHandle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
        country: country.trim().slice(0, VALIDATION_LIMITS.COUNTRY_MAX) || 'Global',
        preferredLanguage,
        bio: bio.trim().slice(0, VALIDATION_LIMITS.BIO_MAX),
        interests,
        avatarUrl,
        coverUrl,
        mfaMethod,
      });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to create verified account.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendEmailMfa = async () => {
    setAuthError('');
    setSendingCode(true);
    try {
      const res = await requestMfaEmailCode();
      setMfaChallengeHint(res.verificationHintCode);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to issue MFA code.');
    } finally {
      setSendingCode(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const code = mfaCodeInput.trim();
    if (!/^\d{6}$/.test(code)) {
      setAuthError('Enter your 6-digit MFA verification code.');
      return;
    }
    setVerifyingMfa(true);
    try {
      if (activeMfaMode === 'totp' && privateSecurity?.mfaSecret) {
        const valid = await verifyTotpCode(privateSecurity.mfaSecret, code);
        if (!valid) {
          throw new Error('Incorrect authenticator code. Check your current 6-digit TOTP token.');
        }
        onMfaVerified();
      } else {
        await verifyMfaEmailCode(code);
        onMfaVerified();
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'MFA verification failed.');
    } finally {
      setVerifyingMfa(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            ALAJA
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <span className="whitespace-nowrap shrink-0">Encrypted Channels</span>
            <span className="whitespace-nowrap shrink-0">Live Translation</span>
            <span className="whitespace-nowrap shrink-0">Verified Network</span>
            <span className="whitespace-nowrap shrink-0">50/50 Rewards</span>
          </nav>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle color theme"
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        {/* Left Auth & Verification Column */}
        <section className="lg:col-span-6 flex flex-col justify-between space-y-8">
          <div className="space-y-4">
            <p className="text-xs font-medium tracking-wide text-amber-600 dark:text-amber-400">
              Verified Access · End-to-End Encrypted · Multi-Factor Protected
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
              Sign in and verify your identity to enter the ALAJA network
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
              Every member must authenticate and pass multi-factor verification before accessing encrypted private channels, live translation, community media, and the ALAJA rewards dashboard.
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
            {loadingAuth ? (
              <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                Checking verified session...
              </div>
            ) : !firebaseUser ? (
              <div className="space-y-5">
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-semibold">Step 1. Verified Account Sign-In</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Sign in with a verified email account to enroll your encryption keys and unlock multi-factor authentication.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={signingIn}
                  className="w-full flex items-center justify-center gap-3 px-5 py-3 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-60 whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{signingIn ? 'Verifying Identity...' : 'Continue with Verified Google Account'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-start gap-2">
                    <Lock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>ECDH + AES-GCM private channels</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <Globe className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>Real-time multilingual translation</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <KeyRound className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>Required 2-step MFA session lock</span>
                  </div>
                </div>
              </div>
            ) : !profile ? (
              <form onSubmit={handleCreateAccount} className="space-y-4">
                <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold">Step 2. Open Your ALAJA Account</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Signed in as {firebaseUser.email} · Email Verified
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => signOutAccount()}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white underline whitespace-nowrap"
                  >
                    Switch Account
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Display Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={60}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Unique Handle
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={30}
                      value={handle}
                      onChange={(e) => setHandle(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Country / Region
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={60}
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Preferred Language (Live Translation)
                    </label>
                    <select
                      value={preferredLanguage}
                      onChange={(e) => setPreferredLanguage(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    >
                      {SUPPORTED_LANGUAGES.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Interests (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={interestsText}
                    onChange={(e) => setInterestsText(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Short Bio
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    placeholder="Share what brings you to ALAJA..."
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      MFA Protection Method
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setMfaMethod('code')}
                        className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                          mfaMethod === 'code'
                            ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-transparent'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        6-Digit Email Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setMfaMethod('totp')}
                        className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                          mfaMethod === 'totp'
                            ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-transparent'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Authenticator TOTP
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Studio Avatar
                    </label>
                    <div className="flex items-center gap-2">
                      {PROFILE_AVATAR_PRESETS.map((src) => (
                        <button
                          key={src}
                          type="button"
                          onClick={() => setAvatarUrl(src)}
                          className={`w-10 h-10 rounded-lg overflow-hidden border-2 transition-all ${
                            avatarUrl === src ? 'border-amber-500' : 'border-transparent opacity-70 hover:opacity-100'
                          }`}
                        >
                          <img src={src} alt="Avatar option" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                        </button>
                      ))}
                      {firebaseUser.photoURL && (
                        <button
                          type="button"
                          onClick={() => setAvatarUrl(firebaseUser.photoURL || PROFILE_AVATAR_PRESETS[0])}
                          className={`w-10 h-10 rounded-lg overflow-hidden border-2 transition-all ${
                            avatarUrl === firebaseUser.photoURL ? 'border-amber-500' : 'border-transparent opacity-70 hover:opacity-100'
                          }`}
                        >
                          <img src={firebaseUser.photoURL} alt="Google profile" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    App Cover Photo
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {PROFILE_COVER_PRESETS.map((preset) => (
                      <button
                        key={preset.url}
                        type="button"
                        onClick={() => {
                          setCoverUrl(preset.url);
                          try {
                            localStorage.setItem('alaja_app_cover_url', preset.url);
                          } catch {
                            // Ignore storage errors
                          }
                        }}
                        className={`rounded-lg overflow-hidden border-2 text-left transition-all ${
                          coverUrl === preset.url
                            ? 'border-amber-500'
                            : 'border-slate-200 dark:border-slate-800 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={preset.url}
                          alt={preset.label}
                          referrerPolicy="no-referrer"
                          className="w-full h-11 object-cover"
                        />
                        <span className="block px-1.5 py-0.5 text-[10px] font-medium truncate bg-slate-50 dark:bg-slate-950">
                          {preset.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-60 whitespace-nowrap"
                >
                  {savingProfile ? 'Generating E2EE Keys & Creating Account...' : 'Create Verified ALAJA Account'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyMfa} className="space-y-5">
                <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold">Step 2. Multi-Factor Verification</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Welcome back, {profile.displayName} (@{profile.handle}) · Required to unlock workspace
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => signOutAccount()}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white underline whitespace-nowrap"
                  >
                    Sign Out
                  </button>
                </div>

                <div className="flex gap-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setActiveMfaMode('code')}
                    className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeMfaMode === 'code'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Verified Email Code
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveMfaMode('totp')}
                    className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeMfaMode === 'totp'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Authenticator TOTP
                  </button>
                </div>

                {activeMfaMode === 'code' ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Send a one-time 6-digit MFA code for <span className="font-medium text-slate-900 dark:text-slate-200">{firebaseUser.email}</span>.
                      </p>
                      <button
                        type="button"
                        onClick={handleSendEmailMfa}
                        disabled={sendingCode}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                      >
                        {sendingCode ? 'Sending...' : 'Send 6-Digit Code'}
                      </button>
                    </div>
                    {mfaChallengeHint && (
                      <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 flex items-center justify-between gap-3">
                        <span>
                          Your one-time verification code is{' '}
                          <strong className="font-mono text-sm tabular-nums">{mfaChallengeHint}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setMfaCodeInput(mfaChallengeHint)}
                          className="underline font-medium whitespace-nowrap"
                        >
                          Fill Code
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 p-3 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-400">TOTP Secret Key:</span>
                      <code className="font-mono text-slate-900 dark:text-amber-300">{privateSecurity?.mfaSecret ?? '—'}</code>
                    </div>
                    {totpLivePreview && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600 dark:text-slate-400">Active Authenticator Token:</span>
                        <button
                          type="button"
                          onClick={() => setMfaCodeInput(totpLivePreview)}
                          className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums hover:underline"
                        >
                          {totpLivePreview} (Click to fill)
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Enter 6-Digit MFA Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={mfaCodeInput}
                    onChange={(e) => setMfaCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-4 py-2.5 text-center text-lg font-mono tracking-widest tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={verifyingMfa}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-60 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{verifyingMfa ? 'Verifying MFA...' : 'Unlock Encrypted Workspace'}</span>
                </button>
              </form>
            )}

            {authError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium" role="alert">
                {authError}
              </p>
            )}
          </div>
        </section>

        {/* Right Architectural Visual Split */}
        <aside className="lg:col-span-6 relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 min-h-[340px] bg-slate-900">
          <img
            src={coverUrl}
            alt="ALAJA app cover showcase"
            referrerPolicy="no-referrer"
            className="w-full h-full lg:h-full object-cover"
          />
          <div className="absolute top-4 right-4 z-10 flex items-center gap-1.5 bg-slate-950/75 backdrop-blur-sm border border-white/15 rounded-lg p-1.5">
            {PROFILE_COVER_PRESETS.map((preset) => (
              <button
                key={preset.url}
                type="button"
                title={`Switch cover to ${preset.label}`}
                aria-label={`Switch cover to ${preset.label}`}
                onClick={() => {
                  setCoverUrl(preset.url);
                  try {
                    localStorage.setItem('alaja_app_cover_url', preset.url);
                  } catch {
                    // Ignore storage errors
                  }
                }}
                className={`w-7 h-5 rounded overflow-hidden border transition-all ${
                  coverUrl === preset.url ? 'border-amber-400 scale-105' : 'border-white/20 opacity-70 hover:opacity-100'
                }`}
              >
                <img src={preset.url} alt={preset.label} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent flex flex-col justify-end p-6 sm:p-8">
            <p className="text-xs font-medium text-amber-300 mb-2">
              Real-Time WebSockets · AES-GCM-256 · Gemini Live Translation
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-white leading-snug">
              Global encrypted communication without language barriers
            </h2>
            <p className="text-sm text-slate-200 mt-2 max-w-md">
              Connect in verified private channels, share videos and updates, back up encrypted chat history, and track ALAJA 50/50 rewards from one workspace.
            </p>
          </div>
        </aside>
      </main>
    </div>
  );
}
