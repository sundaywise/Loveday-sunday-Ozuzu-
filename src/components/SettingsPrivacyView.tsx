import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Moon, Sun, ShieldCheck, KeyRound, RefreshCw, Lock } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { computeKeyFingerprint, rotateUserKeyPair } from '../lib/crypto';
import type { UserPrivateSecurity, UserPublicProfile } from '../types';

interface SettingsPrivacyViewProps {
  currentUser: UserPublicProfile;
  privateSecurity: UserPrivateSecurity;
  darkMode: boolean;
  onToggleTheme: (nextDark: boolean) => Promise<void>;
  onKeyRotated: (newPrivateJwk: JsonWebKey) => void;
}

export function SettingsPrivacyView({
  currentUser,
  privateSecurity,
  darkMode,
  onToggleTheme,
  onKeyRotated,
}: SettingsPrivacyViewProps) {
  const [autoTranslate, setAutoTranslate] = useState(privateSecurity.autoTranslate);
  const [showPresence, setShowPresence] = useState(privateSecurity.showPresence);
  const [allowDirectMessages, setAllowDirectMessages] = useState(
    privateSecurity.allowDirectMessages
  );
  const [mfaMethod, setMfaMethod] = useState<'totp' | 'code'>(privateSecurity.mfaMethod);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [fingerprint, setFingerprint] = useState('...');

  useEffect(() => {
    computeKeyFingerprint(currentUser.publicKeyJwk).then(setFingerprint);
  }, [currentUser.publicKeyJwk]);

  const handleSavePrivacy = async (
    overrides?: Partial<{
      autoTranslate: boolean;
      showPresence: boolean;
      allowDirectMessages: boolean;
      mfaMethod: 'totp' | 'code';
    }>
  ) => {
    setSaving(true);
    setStatusMsg('');
    const nextAuto = overrides?.autoTranslate ?? autoTranslate;
    const nextPresence = overrides?.showPresence ?? showPresence;
    const nextDm = overrides?.allowDirectMessages ?? allowDirectMessages;
    const nextMfa = overrides?.mfaMethod ?? mfaMethod;

    try {
      await updateDoc(doc(db, 'users', currentUser.uid, 'private', 'security'), {
        autoTranslate: nextAuto,
        showPresence: nextPresence,
        allowDirectMessages: nextDm,
        mfaMethod: nextMfa,
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'users', currentUser.uid), {
        online: nextPresence,
        updatedAt: serverTimestamp(),
      });
      setStatusMsg('Settings and privacy preferences updated.');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `users/${currentUser.uid}/private/security`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRotateE2eeKeys = async () => {
    setRotating(true);
    setStatusMsg('');
    try {
      const { publicKeyJwk, privateKeyJwk } = await rotateUserKeyPair(currentUser.uid);
      await updateDoc(doc(db, 'users', currentUser.uid), {
        publicKeyJwk,
        updatedAt: serverTimestamp(),
      });
      onKeyRotated(privateKeyJwk);
      setStatusMsg('ECDH P-256 identity keypair rotated and published.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${currentUser.uid}`);
    } finally {
      setRotating(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Dark Mode Priority Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {darkMode ? <Moon className="w-4 h-4 text-amber-500" /> : <Sun className="w-4 h-4 text-amber-500" />}
            <h2 className="font-display text-base font-semibold">Appearance & Dark Mode</h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Switch between high-contrast Dark Mode and crisp Light Mode across all encrypted views.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onToggleTheme(false)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              !darkMode
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            <span>Light</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleTheme(true)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              darkMode
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            <span>Dark Mode</span>
          </button>
        </div>
      </section>

      {/* Privacy Controls */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
          <ShieldCheck className="w-4 h-4 text-amber-500" />
          <h2 className="font-display text-base font-semibold">Privacy & Translation Preferences</h2>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Auto-Translate Incoming Messages</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automatically translate messages from other countries into {currentUser.preferredLanguage}.
              </p>
            </div>
            <input
              type="checkbox"
              checked={autoTranslate}
              onChange={(e) => {
                const v = e.target.checked;
                setAutoTranslate(v);
                void handleSavePrivacy({ autoTranslate: v });
              }}
              className="w-4 h-4 accent-amber-500"
            />
          </label>

          <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Show Online Presence</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Allow verified channel members to see when you are actively connected.
              </p>
            </div>
            <input
              type="checkbox"
              checked={showPresence}
              onChange={(e) => {
                const v = e.target.checked;
                setShowPresence(v);
                void handleSavePrivacy({ showPresence: v });
              }}
              className="w-4 h-4 accent-amber-500"
            />
          </label>

          <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Allow Direct Encrypted Channels</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Allow verified members to initiate private 1-on-1 encrypted channels with you.
              </p>
            </div>
            <input
              type="checkbox"
              checked={allowDirectMessages}
              onChange={(e) => {
                const v = e.target.checked;
                setAllowDirectMessages(v);
                void handleSavePrivacy({ allowDirectMessages: v });
              }}
              className="w-4 h-4 accent-amber-500"
            />
          </label>
        </div>
      </section>

      {/* Cryptography & MFA Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
          <KeyRound className="w-4 h-4 text-amber-500" />
          <h2 className="font-display text-base font-semibold">
            Multi-Factor Security & Encryption Keys
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              ECDH P-256 Public Key Fingerprint
            </p>
            <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">{fingerprint}</span>
            </div>
            <button
              type="button"
              onClick={handleRotateE2eeKeys}
              disabled={rotating}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{rotating ? 'Rotating Keys...' : 'Rotate E2EE Keypair'}</span>
            </button>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Default MFA Challenge Method
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setMfaMethod('code');
                  void handleSavePrivacy({ mfaMethod: 'code' });
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border ${
                  mfaMethod === 'code'
                    ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-transparent'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              >
                Verified Email Code
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setMfaMethod('totp');
                  void handleSavePrivacy({ mfaMethod: 'totp' });
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border ${
                  mfaMethod === 'totp'
                    ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-transparent'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              >
                Authenticator TOTP
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Authenticator TOTP Secret: <code className="font-mono">{privateSecurity.mfaSecret}</code>
            </p>
          </div>
        </div>

        {statusMsg && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400">{statusMsg}</p>
        )}
      </section>
    </div>
  );
}
