import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Download,
  Lock,
  Save,
  Trash2,
  Unlock,
  Bell,
  CheckCheck,
  Database,
  Camera,
  ImagePlus,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { uploadMediaFile } from '../lib/api';
import {
  computeKeyFingerprint,
  decryptBackupArchive,
  encryptBackupArchive,
} from '../lib/crypto';
import { BankAccountPanel } from './BankAccountPanel';
import {
  PROFILE_AVATAR_PRESETS,
  PROFILE_COVER_PRESETS,
  SUPPORTED_LANGUAGES,
  VALIDATION_LIMITS,
  type ActivitySession,
  type AlajaWallet,
  type Channel,
  type ChannelMessage,
  type LinkedBankAccount,
  type MessageBackup,
  type NotificationItem,
  type UserPublicProfile,
} from '../types';

interface DashboardViewProps {
  currentUser: UserPublicProfile;
  verifiedUsersCount: number;
  wallet: AlajaWallet | null;
  bankAccount: LinkedBankAccount | null;
  activitySession: ActivitySession | null;
  notifications: NotificationItem[];
}

export function DashboardView({
  currentUser,
  verifiedUsersCount,
  wallet,
  bankAccount,
  activitySession,
  notifications,
}: DashboardViewProps) {
  // Profile edit state
  const [displayName, setDisplayName] = useState(currentUser.displayName);
  const [country, setCountry] = useState(currentUser.country);
  const [preferredLanguage, setPreferredLanguage] = useState(currentUser.preferredLanguage);
  const [bio, setBio] = useState(currentUser.bio ?? '');
  const [interestsText, setInterestsText] = useState((currentUser.interests ?? []).join(', '));
  const [avatarUrl, setAvatarUrl] = useState(currentUser.avatarUrl ?? PROFILE_AVATAR_PRESETS[0]);
  const [coverUrl, setCoverUrl] = useState(
    currentUser.coverUrl || PROFILE_COVER_PRESETS[0].url
  );
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileStatus, setProfileStatus] = useState('');
  const [profileError, setProfileError] = useState('');
  const [fingerprint, setFingerprint] = useState('...');

  const coverInputRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Secure Backup state
  const [backups, setBackups] = useState<MessageBackup[]>([]);
  const [backupTitle, setBackupTitle] = useState(
    `ALAJA History Backup (${new Date().toISOString().slice(0, 10)})`
  );
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backupStatus, setBackupStatus] = useState('');

  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoredData, setRestoredData] = useState<{
    exportedAt: string;
    channelsCount: number;
    messages: Array<{ channelName: string; senderHandle: string; text: string; createdAt: string }>;
  } | null>(null);
  const [restoreError, setRestoreError] = useState('');

  useEffect(() => {
    computeKeyFingerprint(currentUser.publicKeyJwk).then(setFingerprint);
  }, [currentUser.publicKeyJwk]);

  useEffect(() => {
    if (currentUser.coverUrl) {
      setCoverUrl(currentUser.coverUrl);
    }
    if (currentUser.avatarUrl) {
      setAvatarUrl(currentUser.avatarUrl);
    }
  }, [currentUser.coverUrl, currentUser.avatarUrl]);

  useEffect(() => {
    const q = query(
      collection(db, 'users', currentUser.uid, 'backups'),
      where('ownerId', '==', currentUser.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MessageBackup, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setBackups(list);
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${currentUser.uid}/backups`)
    );
    return () => unsub();
  }, [currentUser.uid]);

  const persistCoverSelection = async (nextCoverUrl: string) => {
    const safeCover = nextCoverUrl.slice(0, VALIDATION_LIMITS.COVER_URL_MAX);
    setCoverUrl(safeCover);
    setProfileError('');
    setProfileStatus('');
    try {
      await updateDoc(doc(db, 'users', currentUser.uid), {
        coverUrl: safeCover,
        updatedAt: serverTimestamp(),
      });
      localStorage.setItem('alaja_app_cover_url', safeCover);
      setProfileStatus('App cover profile updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${currentUser.uid}`);
    }
  };

  const handleUploadImageAsset = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'cover' | 'avatar'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProfileError('');
    setProfileStatus('');
    if (target === 'cover') setUploadingCover(true);
    else setUploadingAvatar(true);

    try {
      const uploaded = await uploadMediaFile(file);
      if (uploaded.mediaType !== 'image') {
        throw new Error('Please choose an image file (JPG, PNG, WebP, or GIF).');
      }
      const nextUrl = uploaded.url.slice(0, VALIDATION_LIMITS.COVER_URL_MAX);
      if (target === 'cover') {
        await persistCoverSelection(nextUrl);
      } else {
        setAvatarUrl(nextUrl);
        await updateDoc(doc(db, 'users', currentUser.uid), {
          avatarUrl: nextUrl,
          updatedAt: serverTimestamp(),
        });
        setProfileStatus('Profile photo updated.');
      }
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      if (target === 'cover') setUploadingCover(false);
      else setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileStatus('');
    setProfileError('');
    try {
      const interests = interestsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, VALIDATION_LIMITS.INTERESTS_MAX);

      const safeCover = coverUrl.slice(0, VALIDATION_LIMITS.COVER_URL_MAX);
      await updateDoc(doc(db, 'users', currentUser.uid), {
        displayName: displayName.trim().slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        country: country.trim().slice(0, VALIDATION_LIMITS.COUNTRY_MAX) || 'Global',
        preferredLanguage,
        bio: bio.trim().slice(0, VALIDATION_LIMITS.BIO_MAX),
        interests,
        avatarUrl,
        coverUrl: safeCover,
        updatedAt: serverTimestamp(),
      });
      localStorage.setItem('alaja_app_cover_url', safeCover);
      setProfileStatus('App cover and profile preferences saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${currentUser.uid}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBackupStatus('');
    if (backupPassphrase.trim().length < 6) {
      setBackupStatus('Use a backup encryption passphrase of at least 6 characters.');
      return;
    }

    setCreatingBackup(true);
    try {
      const channelsSnap = await getDocs(
        query(collection(db, 'channels'), where('memberIds', 'array-contains', currentUser.uid))
      );
      const exportMessages: Array<{
        channelName: string;
        senderHandle: string;
        text: string;
        createdAt: string;
      }> = [];

      for (const chDoc of channelsSnap.docs) {
        const ch = chDoc.data() as Omit<Channel, 'id'>;
        const msgSnap = await getDocs(
          query(
            collection(db, 'channels', chDoc.id, 'messages'),
            where('visibleTo', 'array-contains', currentUser.uid)
          )
        );
        for (const mDoc of msgSnap.docs) {
          const m = mDoc.data() as Omit<ChannelMessage, 'id'>;
          exportMessages.push({
            channelName: ch.name,
            senderHandle: m.senderHandle,
            text: m.senderPlaintext ?? m.ciphertext,
            createdAt: m.createdAt?.toDate ? m.createdAt.toDate().toISOString() : new Date().toISOString(),
          });
        }
      }

      const archiveObj = {
        ownerUid: currentUser.uid,
        ownerHandle: currentUser.handle,
        exportedAt: new Date().toISOString(),
        channelsCount: channelsSnap.size,
        messages: exportMessages,
      };

      const { encryptedPayload, checksum } = await encryptBackupArchive(
        archiveObj,
        backupPassphrase.trim()
      );

      if (encryptedPayload.length > VALIDATION_LIMITS.BACKUP_PAYLOAD_MAX) {
        throw new Error('Archive exceeds maximum cloud backup size.');
      }

      const backupRef = doc(collection(db, 'users', currentUser.uid, 'backups'));
      await setDoc(backupRef, {
        ownerId: currentUser.uid,
        title: backupTitle.trim().slice(0, VALIDATION_LIMITS.BACKUP_TITLE_MAX) || 'Encrypted Backup',
        messageCount: exportMessages.length,
        encryptedPayload,
        checksum,
        createdAt: serverTimestamp(),
      });

      // Trigger local encrypted file download
      const blob = new Blob([encryptedPayload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alaja-backup-${currentUser.handle}-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);

      setBackupStatus(
        `Encrypted backup saved (${exportMessages.length} messages · SHA-256 ${checksum.slice(0, 10)}).`
      );
      setBackupPassphrase('');
    } catch (err) {
      if (err instanceof Error && err.message.includes('Archive exceeds')) {
        setBackupStatus(err.message);
      } else {
        handleFirestoreError(err, OperationType.CREATE, `users/${currentUser.uid}/backups`);
      }
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDecryptBackup = async (backup: MessageBackup) => {
    setRestoreError('');
    if (!restorePassphrase.trim()) {
      setRestoreError('Enter your backup passphrase to decrypt and view this snapshot.');
      return;
    }
    try {
      const decoded = (await decryptBackupArchive(
        backup.encryptedPayload,
        restorePassphrase.trim()
      )) as {
        exportedAt: string;
        channelsCount: number;
        messages: Array<{ channelName: string; senderHandle: string; text: string; createdAt: string }>;
      };
      setRestoredData(decoded);
    } catch {
      setRestoreError('Incorrect passphrase or corrupted backup snapshot.');
    }
  };

  const handleDeleteBackup = async (backupId: string) => {
    try {
      await deleteDoc(doc(db, 'users', currentUser.uid, 'backups', backupId));
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `users/${currentUser.uid}/backups/${backupId}`
      );
    }
  };

  const handleMarkNotificationRead = async (notifId: string) => {
    try {
      await updateDoc(doc(db, 'notifications', notifId), { read: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${notifId}`);
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      {/* KPI Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Verified Network</p>
          <p className="font-display text-2xl font-bold tabular-nums mt-1">
            {verifiedUsersCount} Members
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">MFA Protected Access</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Encrypted Backups</p>
          <p className="font-display text-2xl font-bold tabular-nums mt-1">{backups.length}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            AES-GCM-256 Snapshots
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Notifications</p>
          <p className="font-display text-2xl font-bold tabular-nums mt-1">
            {unreadCount} Unread
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Tags, Updates & Alerts
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">ALAJA 50/50 Earnings</p>
          <p className="font-display text-2xl font-bold tabular-nums mt-1 text-amber-600 dark:text-amber-400">
            ${(wallet?.memberEarningsUsd ?? 0).toFixed(2)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-1 truncate">
            {bankAccount
              ? `${bankAccount.bankName} ••••${bankAccount.accountLast4} · ${activitySession?.rewardsClaimed ?? 0} × 20m rewards`
              : `${wallet?.mangoesCut ?? 0} mangoes · ${activitySession?.rewardsClaimed ?? 0} × 20m rewards`}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Personalized Profile & App Cover Editor */}
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {/* Interactive App Cover Banner */}
          <div className="relative h-44 bg-slate-900">
            <img
              src={coverUrl}
              alt="Your ALAJA app cover"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent" />

            <input
              ref={coverInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => handleUploadImageAsset(e, 'cover')}
              className="hidden"
            />
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => handleUploadImageAsset(e, 'avatar')}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              disabled={uploadingCover}
              className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-950/80 text-white border border-white/20 hover:bg-slate-950 transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>{uploadingCover ? 'Uploading Cover...' : 'Upload Cover Photo'}</span>
            </button>

            <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative shrink-0">
                  <img
                    src={avatarUrl}
                    alt={currentUser.displayName}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-xl object-cover border-2 border-white/80 dark:border-slate-800 bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    aria-label="Upload custom profile photo"
                    title="Upload custom profile photo"
                    className="absolute -bottom-1 -right-1 w-6 h-6 rounded-md bg-amber-500 text-slate-950 flex items-center justify-center shadow hover:opacity-90 disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="min-w-0 text-white">
                  <h2 className="font-display text-base font-semibold truncate">
                    {displayName || currentUser.displayName}
                  </h2>
                  <p className="text-xs text-slate-200 truncate">
                    @{currentUser.handle} · Key <span className="font-mono">{fingerprint}</span>
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="p-6 space-y-5">
            {/* App Cover Preset Switcher */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  App Cover Theme
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any cover or upload your own
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {PROFILE_COVER_PRESETS.map((preset) => {
                  const selected = coverUrl === preset.url;
                  return (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => void persistCoverSelection(preset.url)}
                      className={`group text-left rounded-lg overflow-hidden border-2 transition-all ${
                        selected
                          ? 'border-amber-500'
                          : 'border-slate-200 dark:border-slate-800 opacity-80 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={preset.url}
                        alt={preset.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-12 object-cover"
                      />
                      <span className="block px-2 py-1 text-[11px] font-medium truncate bg-slate-50 dark:bg-slate-950">
                        {preset.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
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
                    Country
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
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Preferred Translation Language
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
                  Bio
                </label>
                <textarea
                  rows={3}
                  maxLength={300}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500 resize-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex items-center gap-2">
                  {PROFILE_AVATAR_PRESETS.map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setAvatarUrl(src)}
                      className={`w-9 h-9 rounded-lg overflow-hidden border-2 ${
                        avatarUrl === src ? 'border-amber-500' : 'border-transparent opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img src={src} alt="Avatar preset" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{uploadingAvatar ? 'Uploading...' : 'Custom Photo'}</span>
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
                </button>
              </div>
              {profileStatus && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">{profileStatus}</p>
              )}
              {profileError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{profileError}</p>
              )}
            </form>
          </div>
        </section>

        {/* Secure Messaging History Backup & Restore */}
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="font-display text-base font-semibold">
                Secure Messaging History Backup
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                PBKDF2 + AES-GCM-256 encrypted archive stored in your private vault and exported locally
              </p>
            </div>
            <Database className="w-5 h-5 text-amber-500 shrink-0" />
          </div>

          <form onSubmit={handleCreateBackup} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Snapshot Label
              </label>
              <input
                type="text"
                maxLength={100}
                value={backupTitle}
                onChange={(e) => setBackupTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Backup Encryption Passphrase (min 6 chars)
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Enter private recovery passphrase"
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="submit"
                  disabled={creatingBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{creatingBackup ? 'Encrypting...' : 'Create Backup'}</span>
                </button>
              </div>
            </div>

            {backupStatus && (
              <p className="text-xs text-amber-600 dark:text-amber-400">{backupStatus}</p>
            )}
          </form>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Saved Cloud Backups ({backups.length})
              </h3>
              <input
                type="password"
                placeholder="Passphrase to inspect"
                value={restorePassphrase}
                onChange={(e) => setRestorePassphrase(e.target.value)}
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            {restoreError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{restoreError}</p>
            )}

            <div className="space-y-2 max-h-48 overflow-y-auto">
              {backups.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No encrypted backups created yet.
                </p>
              ) : (
                backups.map((b) => (
                  <div
                    key={b.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span>{b.title}</span>
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {b.messageCount} messages · SHA {b.checksum.slice(0, 8)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDecryptBackup(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800"
                      >
                        <Unlock className="w-3 h-3" />
                        <span>Decrypt</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBackup(b.id)}
                        aria-label="Delete backup"
                        className="p-1.5 rounded text-slate-500 hover:text-rose-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {restoredData && (
              <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 text-xs space-y-2 max-h-48 overflow-y-auto">
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    Decrypted Snapshot · {restoredData.messages.length} messages across{' '}
                    {restoredData.channelsCount} channels
                  </span>
                  <button
                    type="button"
                    onClick={() => setRestoredData(null)}
                    className="underline"
                  >
                    Close
                  </button>
                </div>
                {restoredData.messages.map((m, idx) => (
                  <div key={idx} className="border-t border-slate-200 dark:border-slate-800 pt-1.5">
                    <span className="font-medium">{m.channelName}</span> · @{m.senderHandle}:{' '}
                    {m.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Linked Payout Bank Account */}
      <BankAccountPanel currentUser={currentUser} bankAccount={bankAccount} />

      {/* Notifications & Activity Log */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-500" />
            <h2 className="font-display text-base font-semibold">
              Activity & Friend Tag Notifications
            </h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {notifications.length} total
          </span>
        </div>

        {notifications.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No notifications yet. Notifications appear here when friends tag you, send private messages, or when ALAJA payouts complete.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {notifications.map((n) => (
              <div key={n.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <p className={`font-medium ${n.read ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                    {n.title}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 truncate mt-0.5">{n.body}</p>
                </div>
                {!n.read && (
                  <button
                    type="button"
                    onClick={() => handleMarkNotificationRead(n.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Mark Read</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
