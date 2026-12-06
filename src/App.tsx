import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  MessageSquare,
  Globe,
  Building2,
  Disc3,
  LayoutDashboard,
  Gamepad2,
  Settings,
  LogOut,
  Bell,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType, signOutAccount } from './firebase';
import { syncPlayToSpotify } from './lib/api';
import { playPayoutChime } from './lib/audio';
import { ensureUserKeyPair, generateTotpSecret } from './lib/crypto';
import { AuthMfaGate } from './components/AuthMfaGate';
import { MessagesView } from './components/MessagesView';
import { CommunityFeedView } from './components/CommunityFeedView';
import { CompaniesView } from './components/CompaniesView';
import { SundaywiseSpotifyView } from './components/SundaywiseSpotifyView';
import { DashboardView } from './components/DashboardView';
import { AlajaArenaView } from './components/AlajaArenaView';
import { SettingsPrivacyView } from './components/SettingsPrivacyView';
import { MusicPlayerBar } from './components/MusicPlayerBar';
import { ActivityRewardBar } from './components/ActivityRewardBar';
import {
  ACTIVITY_REWARD_CONSTANTS,
  type ActiveTab,
  type ActivityReward,
  type ActivitySession,
  type AlajaWallet,
  type ArtistProfile,
  type LinkedBankAccount,
  type MusicTrack,
  type NotificationItem,
  type SundaywiseSong,
  type UserPrivateSecurity,
  type UserPublicProfile,
} from './types';

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);

  const [profile, setProfile] = useState<UserPublicProfile | null>(null);
  const [privateSecurity, setPrivateSecurity] = useState<UserPrivateSecurity | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);

  const [mfaVerified, setMfaVerified] = useState(false);
  const [myPrivateKeyJwk, setMyPrivateKeyJwk] = useState<JsonWebKey | null>(null);

  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('messages');

  const [verifiedUsers, setVerifiedUsers] = useState<UserPublicProfile[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [wallet, setWallet] = useState<AlajaWallet | null>(null);
  const [bankAccount, setBankAccount] = useState<LinkedBankAccount | null>(null);
  const [activitySession, setActivitySession] = useState<ActivitySession | null>(null);
  const [activityRewards, setActivityRewards] = useState<ActivityReward[]>([]);
  const [activeSeconds, setActiveSeconds] = useState(0);
  const [isActiveNow, setIsActiveNow] = useState(true);
  const [claimingActivity, setClaimingActivity] = useState(false);
  const [rewardNotice, setRewardNotice] = useState('');

  const [uploadedTracks, setUploadedTracks] = useState<MusicTrack[]>([]);
  const [artistProfile, setArtistProfile] = useState<ArtistProfile | null>(null);
  const [sundaywiseSongs, setSundaywiseSongs] = useState<SundaywiseSong[]>([]);
  const [requestedTrack, setRequestedTrack] = useState<{ trackId: string; nonce: number } | null>(null);
  const [requestedChannelId, setRequestedChannelId] = useState('');
  const [liveStreamNotice, setLiveStreamNotice] = useState('');

  const [ws, setWs] = useState<WebSocket | null>(null);
  const [onlineUids, setOnlineUids] = useState<string[]>([]);

  const lastInteractionAtRef = useRef<number>(Date.now());
  const claimingActivityRef = useRef(false);
  const initActivitySessionRef = useRef(false);
  const autoClaimedCycleRef = useRef<number>(0);

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setPrivateSecurity(null);
        setProfileLoaded(false);
        setMfaVerified(false);
        setMyPrivateKeyJwk(null);
        setBankAccount(null);
        setActivitySession(null);
        setActivityRewards([]);
        setActiveSeconds(0);
        initActivitySessionRef.current = false;
      }
      setLoadingAuth(false);
    });
    return () => unsub();
  }, []);

  // Load user's public profile & private security once authenticated
  useEffect(() => {
    if (!firebaseUser) return;
    setProfileLoaded(false);

    const unsubPublic = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          const userData = snap.data() as UserPublicProfile;
          setProfile(userData);
          if (userData.coverUrl) {
            try {
              localStorage.setItem('alaja_app_cover_url', userData.coverUrl);
            } catch {
              // Ignore storage errors
            }
          }
        } else {
          setProfile(null);
        }
        setProfileLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`)
    );

    const unsubPrivate = onSnapshot(
      doc(db, 'users', firebaseUser.uid, 'private', 'security'),
      (snap) => {
        if (snap.exists()) {
          const sec = snap.data() as UserPrivateSecurity;
          setPrivateSecurity(sec);
          setDarkMode(sec.darkMode);
        } else {
          setPrivateSecurity(null);
        }
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.GET,
          `users/${firebaseUser.uid}/private/security`
        )
    );

    return () => {
      unsubPublic();
      unsubPrivate();
    };
  }, [firebaseUser]);

  // Ensure local E2EE keypair exists when profile is unlocked
  useEffect(() => {
    if (!firebaseUser || !profile || !mfaVerified) return;
    ensureUserKeyPair(firebaseUser.uid).then(({ privateKeyJwk }) => {
      setMyPrivateKeyJwk(privateKeyJwk);
    });
  }, [firebaseUser, profile, mfaVerified]);

  // Load verified directory, notifications, and ALAJA wallet ONLY after MFA unlock
  useEffect(() => {
    if (!firebaseUser || !profile || !mfaVerified) return;

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), where('verified', '==', true)),
      (snap) => {
        setVerifiedUsers(snap.docs.map((d) => d.data() as UserPublicProfile));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('recipientId', '==', firebaseUser.uid)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    const unsubWallet = onSnapshot(
      doc(db, 'wallets', firebaseUser.uid),
      (snap) => {
        setWallet(snap.exists() ? (snap.data() as AlajaWallet) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `wallets/${firebaseUser.uid}`)
    );

    const unsubBank = onSnapshot(
      doc(db, 'users', firebaseUser.uid, 'private', 'bank_account'),
      (snap) => {
        setBankAccount(snap.exists() ? (snap.data() as LinkedBankAccount) : null);
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.GET,
          `users/${firebaseUser.uid}/private/bank_account`
        )
    );

    const unsubActivitySession = onSnapshot(
      doc(db, 'activity_sessions', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          const sess = snap.data() as ActivitySession;
          setActivitySession(sess);
          const cycleMs = sess.cycleStartedAt?.toMillis?.() ?? 0;
          if (cycleMs > 0) {
            try {
              const savedRaw = localStorage.getItem(`alaja_active_sec_${firebaseUser.uid}`);
              if (savedRaw) {
                const parsed = JSON.parse(savedRaw) as { cycleMs?: number; sec?: number };
                if (parsed.cycleMs === cycleMs && typeof parsed.sec === 'number') {
                  setActiveSeconds(parsed.sec);
                } else {
                  setActiveSeconds(0);
                }
              }
            } catch {
              // Ignore localStorage parse error
            }
          }
        } else {
          setActivitySession(null);
          if (!initActivitySessionRef.current) {
            initActivitySessionRef.current = true;
            void setDoc(doc(db, 'activity_sessions', firebaseUser.uid), {
              uid: firebaseUser.uid,
              cycleStartedAt: serverTimestamp(),
              rewardsClaimed: 0,
              totalRewardedMinutes: 0,
              memberEarnedUsd: 0,
              ownerShareUsd: 0,
              updatedAt: serverTimestamp(),
            }).catch((err) =>
              handleFirestoreError(err, OperationType.CREATE, `activity_sessions/${firebaseUser.uid}`)
            );
          }
        }
      },
      (err) =>
        handleFirestoreError(err, OperationType.GET, `activity_sessions/${firebaseUser.uid}`)
    );

    const unsubActivityRewards = onSnapshot(
      query(collection(db, 'activity_rewards'), where('userId', '==', firebaseUser.uid)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityReward, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setActivityRewards(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'activity_rewards')
    );

    const unsubTracks = onSnapshot(
      query(collection(db, 'tracks'), where('durationSec', '>=', 1)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MusicTrack, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return ta - tb;
          });
        setUploadedTracks(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'tracks')
    );

    const unsubArtist = onSnapshot(
      doc(db, 'artist_profiles', 'sundaywise'),
      (snap) => {
        setArtistProfile(snap.exists() ? (snap.data() as ArtistProfile) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'artist_profiles/sundaywise')
    );

    const unsubSundaywiseSongs = onSnapshot(
      query(collection(db, 'sundaywise_songs'), where('artistId', '==', 'sundaywise')),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as SundaywiseSong);
        setSundaywiseSongs(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'sundaywise_songs')
    );

    const seedSundaywiseCatalog = async () => {
      try {
        const artistRef = doc(db, 'artist_profiles', 'sundaywise');
        const artistSnap = await getDoc(artistRef);
        const batch = writeBatch(db);
        let hasWrites = false;

        if (!artistSnap.exists()) {
          batch.set(artistRef, {
            artistId: 'sundaywise',
            name: 'Sundaywise',
            spotifyUrl: 'https://open.spotify.com/search/Sundaywise',
            bio: 'Official Spotify Artist Profile on ALAJA featuring Sundaywise Music, Dangerous Love, Peace of Mind, and Why.',
            totalListeners: 0,
            totalStreams: 0,
            spotifyConnectedStreams: 0,
            updatedAt: serverTimestamp(),
          });
          hasWrites = true;
        }

        const initialSongs = [
          { songId: 'sundaywise_music', title: 'Sundaywise Music', durationSec: 24 },
          { songId: 'dangerous_love', title: 'Dangerous Love', durationSec: 22 },
          { songId: 'peace_of_mind', title: 'Peace of Mind', durationSec: 24 },
          { songId: 'why', title: 'Why', durationSec: 22 },
        ];

        for (const item of initialSongs) {
          const songRef = doc(db, 'sundaywise_songs', item.songId);
          const songSnap = await getDoc(songRef);
          if (!songSnap.exists()) {
            batch.set(songRef, {
              songId: item.songId,
              artistId: 'sundaywise',
              title: item.title,
              artist: 'Sundaywise',
              durationSec: item.durationSec,
              streamCount: 0,
              updatedAt: serverTimestamp(),
            });
            hasWrites = true;
          }
        }

        if (hasWrites) {
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'artist_profiles/sundaywise');
      }
    };

    void seedSundaywiseCatalog();

    return () => {
      unsubUsers();
      unsubNotifs();
      unsubWallet();
      unsubBank();
      unsubActivitySession();
      unsubActivityRewards();
      unsubTracks();
      unsubArtist();
      unsubSundaywiseSongs();
    };
  }, [firebaseUser, profile, mfaVerified]);

  // Real-time WebSocket connection once MFA is verified
  useEffect(() => {
    if (!firebaseUser || !profile || !mfaVerified) {
      if (ws) {
        ws.close();
        setWs(null);
      }
      return;
    }

    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closedByCleanup = false;

    const connectWs = async () => {
      try {
        const token = await firebaseUser.getIdToken();
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
        socket = new WebSocket(url);

        socket.onopen = () => {
          setWs(socket);
        };

        socket.onmessage = (event) => {
          try {
            const payload = JSON.parse(String(event.data)) as {
              type?: string;
              onlineUids?: string[];
              listenerHandle?: string;
              songId?: string;
              totalStreams?: number;
            };
            if (payload.type === 'presence:update' && Array.isArray(payload.onlineUids)) {
              setOnlineUids(payload.onlineUids);
            } else if (payload.type === 'spotify:stream' && payload.songId) {
              const handleLabel = payload.listenerHandle ? `@${payload.listenerHandle}` : 'a verified listener';
              setLiveStreamNotice(`Live play counted by ${handleLabel} (${payload.totalStreams ?? ''} total streams)`);
            }
          } catch {
            // Ignore malformed socket frames
          }
        };

        socket.onclose = () => {
          setWs(null);
          if (!closedByCleanup) {
            reconnectTimer = window.setTimeout(connectWs, 3500);
          }
        };
      } catch {
        // Retry on transient error
      }
    };

    connectWs();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (socket) socket.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser, profile?.uid, mfaVerified]);

  const handleCompleteOnboarding = async (form: {
    displayName: string;
    handle: string;
    country: string;
    preferredLanguage: string;
    bio: string;
    interests: string[];
    avatarUrl: string;
    coverUrl: string;
    mfaMethod: 'totp' | 'code';
  }) => {
    if (!firebaseUser) return;
    const { publicKeyJwk, privateKeyJwk } = await ensureUserKeyPair(firebaseUser.uid);
    const totpSecret = generateTotpSecret();

    const batch = writeBatch(db);
    const userRef = doc(db, 'users', firebaseUser.uid);
    const secRef = doc(db, 'users', firebaseUser.uid, 'private', 'security');
    const walletRef = doc(db, 'wallets', firebaseUser.uid);

    batch.set(userRef, {
      uid: firebaseUser.uid,
      displayName: form.displayName,
      handle: form.handle,
      country: form.country,
      preferredLanguage: form.preferredLanguage,
      bio: form.bio,
      interests: form.interests,
      avatarUrl: form.avatarUrl,
      coverUrl: form.coverUrl,
      publicKeyJwk,
      verified: true,
      mfaEnabled: true,
      online: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(secRef, {
      uid: firebaseUser.uid,
      email: firebaseUser.email ?? 'verified@alaja.app',
      mfaSecret: totpSecret,
      mfaMethod: form.mfaMethod,
      autoTranslate: true,
      showPresence: true,
      allowDirectMessages: true,
      darkMode,
      updatedAt: serverTimestamp(),
    });

    batch.set(walletRef, {
      userId: firebaseUser.uid,
      mangoesCut: 0,
      totalBatchesCompleted: 0,
      memberEarningsUsd: 0,
      platformShareUsd: 0,
      availablePayoutUsd: 0,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    setMyPrivateKeyJwk(privateKeyJwk);
    setMfaVerified(true);
  };

  const handleToggleTheme = async (nextDark?: boolean) => {
    const targetDark = typeof nextDark === 'boolean' ? nextDark : !darkMode;
    setDarkMode(targetDark);
    if (firebaseUser && privateSecurity) {
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid, 'private', 'security'), {
          darkMode: targetDark,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(
          err,
          OperationType.UPDATE,
          `users/${firebaseUser.uid}/private/security`
        );
      }
    }
  };

  const handleCreateNotification = useCallback(
    async (params: {
      recipientId: string;
      type: 'tag' | 'message' | 'update' | 'payout';
      title: string;
      body: string;
    }) => {
      if (!profile) return;
      try {
        const batch = writeBatch(db);
        const notifRef = doc(collection(db, 'notifications'));
        batch.set(notifRef, {
          recipientId: params.recipientId,
          senderId: profile.uid,
          senderHandle: profile.handle,
          type: params.type,
          title: params.title.slice(0, 120),
          body: params.body.slice(0, 400),
          read: false,
          createdAt: serverTimestamp(),
        });
        await batch.commit();

        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'notification:push',
              recipientId: params.recipientId,
              title: params.title,
            })
          );
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'notifications');
      }
    },
    [profile, ws]
  );

  const handleRecordTrackStream = useCallback(
    async (track: MusicTrack) => {
      const sundaywiseSongIds = ['sundaywise_music', 'dangerous_love', 'peace_of_mind', 'why'];
      const isSundaywiseTrack =
        track.artistId === 'sundaywise' || sundaywiseSongIds.includes(track.id);
      if (!firebaseUser || !profile || !isSundaywiseTrack) return;

      let spotifySynced = false;
      try {
        const syncRes = await syncPlayToSpotify({ songId: track.id, title: track.title });
        spotifySynced = syncRes.synced;
      } catch {
        spotifySynced = false;
      }

      try {
        const artistRef = doc(db, 'artist_profiles', 'sundaywise');
        const listenerRef = doc(db, 'artist_profiles', 'sundaywise', 'listeners', firebaseUser.uid);
        const songRef = doc(db, 'sundaywise_songs', track.id);

        // Ensure artist doc exists before transaction creates listener subdoc (rule requires exists(artist_profiles/sundaywise))
        const preArtist = await getDoc(artistRef);
        if (!preArtist.exists()) {
          const seedBatch = writeBatch(db);
          seedBatch.set(artistRef, {
            artistId: 'sundaywise',
            name: 'Sundaywise',
            spotifyUrl: 'https://open.spotify.com/search/Sundaywise',
            bio: 'Official Spotify Artist Profile on ALAJA featuring Sundaywise Music, Dangerous Love, Peace of Mind, and Why.',
            totalListeners: 0,
            totalStreams: 0,
            spotifyConnectedStreams: 0,
            updatedAt: serverTimestamp(),
          });
          await seedBatch.commit();
        }

        const preSong = await getDoc(songRef);
        if (!preSong.exists()) {
          const songSeed = writeBatch(db);
          songSeed.set(songRef, {
            songId: track.id,
            artistId: 'sundaywise',
            title: track.title,
            artist: 'Sundaywise',
            durationSec: Math.max(1, Math.round(track.durationSec || 22)),
            streamCount: 0,
            updatedAt: serverTimestamp(),
          });
          await songSeed.commit();
        }

        const result = await runTransaction(db, async (tx) => {
          const artistSnap = await tx.get(artistRef);
          const listenerSnap = await tx.get(listenerRef);
          const songSnap = await tx.get(songRef);

          const artistData = artistSnap.data() as ArtistProfile;
          const isNewListener = !listenerSnap.exists();
          const nextStreams = (artistData.totalStreams ?? 0) + 1;
          const nextListeners = (artistData.totalListeners ?? 0) + (isNewListener ? 1 : 0);
          const nextSpotifyStreams =
            (artistData.spotifyConnectedStreams ?? 0) + (spotifySynced ? 1 : 0);

          tx.update(artistRef, {
            totalStreams: nextStreams,
            totalListeners: nextListeners,
            spotifyConnectedStreams: nextSpotifyStreams,
            updatedAt: serverTimestamp(),
          });

          if (isNewListener) {
            tx.set(listenerRef, {
              uid: firebaseUser.uid,
              playCount: 1,
              lastTrackId: track.id,
              updatedAt: serverTimestamp(),
            });
          } else {
            const prevPlayCount = Number((listenerSnap.data() as { playCount?: number }).playCount ?? 0);
            tx.update(listenerRef, {
              playCount: prevPlayCount + 1,
              lastTrackId: track.id,
              updatedAt: serverTimestamp(),
            });
          }

          const songData = songSnap.data() as SundaywiseSong;
          tx.update(songRef, {
            streamCount: (songData.streamCount ?? 0) + 1,
            updatedAt: serverTimestamp(),
          });

          return { nextStreams, nextListeners };
        });

        setLiveStreamNotice(
          spotifySynced
            ? `Counted stream for "${track.title}" (${result.nextStreams.toLocaleString()} total plays · Synced to Spotify)`
            : `Counted stream for "${track.title}" (${result.nextStreams.toLocaleString()} total plays)`
        );

        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'spotify:stream',
              songId: track.id,
              totalStreams: result.nextStreams,
              totalListeners: result.nextListeners,
              senderHandle: profile.handle,
            })
          );
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'artist_profiles/sundaywise');
      }
    },
    [firebaseUser, profile, ws]
  );

  const handleMessageCompanyPartner = useCallback(
    async (partnerUid: string, companyName: string) => {
      if (!profile || partnerUid === profile.uid) return;
      try {
        const snap = await getDocs(
          query(collection(db, 'channels'), where('memberIds', 'array-contains', profile.uid))
        );
        const existingChannel = snap.docs.find((d) => {
          const data = d.data() as { type?: string; memberIds?: string[] };
          return (
            data.type === 'direct' &&
            Array.isArray(data.memberIds) &&
            data.memberIds.length === 2 &&
            data.memberIds.includes(partnerUid)
          );
        });

        if (existingChannel) {
          setRequestedChannelId(existingChannel.id);
          setActiveTab('messages');
          return;
        }

        const batch = writeBatch(db);
        const channelRef = doc(collection(db, 'channels'));
        const members = [profile.uid, partnerUid];

        batch.set(channelRef, {
          name: `Partner · ${companyName}`.slice(0, 80),
          type: 'direct',
          createdBy: profile.uid,
          memberIds: members,
          isEncrypted: true,
          lastMessagePreview: 'End-to-end encrypted partner channel created',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        for (const uid of members) {
          batch.set(doc(db, 'channels', channelRef.id, 'members', uid), {
            uid,
            role: uid === profile.uid ? 'owner' : 'member',
            joinedAt: serverTimestamp(),
          });
        }

        await batch.commit();
        setRequestedChannelId(channelRef.id);
        setActiveTab('messages');
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'channels');
      }
    },
    [profile]
  );

  const handleClaimActivityReward = useCallback(async () => {
    if (!firebaseUser || !profile || !activitySession || claimingActivityRef.current) return;
    const cycleMs = activitySession.cycleStartedAt?.toMillis?.() ?? 0;
    if (!cycleMs || Date.now() - cycleMs < ACTIVITY_REWARD_CONSTANTS.TARGET_SECONDS * 1000) {
      return;
    }

    claimingActivityRef.current = true;
    setClaimingActivity(true);
    setRewardNotice('');

    try {
      const batch = writeBatch(db);
      const sessionRef = doc(db, 'activity_sessions', firebaseUser.uid);
      const rewardRef = doc(collection(db, 'activity_rewards'));
      const walletRef = doc(db, 'wallets', firebaseUser.uid);

      batch.update(sessionRef, {
        cycleStartedAt: serverTimestamp(),
        rewardsClaimed: (activitySession.rewardsClaimed ?? 0) + 1,
        totalRewardedMinutes: (activitySession.totalRewardedMinutes ?? 0) + 20,
        memberEarnedUsd:
          (activitySession.memberEarnedUsd ?? 0) + ACTIVITY_REWARD_CONSTANTS.MEMBER_USD_PER_20M,
        ownerShareUsd:
          (activitySession.ownerShareUsd ?? 0) + ACTIVITY_REWARD_CONSTANTS.OWNER_USD_PER_20M,
        updatedAt: serverTimestamp(),
      });

      batch.set(rewardRef, {
        userId: firebaseUser.uid,
        minutesCompleted: 20,
        grossAmountUsd: ACTIVITY_REWARD_CONSTANTS.GROSS_USD_PER_20M,
        memberAmountUsd: ACTIVITY_REWARD_CONSTANTS.MEMBER_USD_PER_20M,
        platformShareUsd: ACTIVITY_REWARD_CONSTANTS.OWNER_USD_PER_20M,
        activitySummary: '20m active play & engagement on ALAJA',
        createdAt: serverTimestamp(),
      });

      if (wallet) {
        batch.update(walletRef, {
          memberEarningsUsd: increment(ACTIVITY_REWARD_CONSTANTS.MEMBER_USD_PER_20M),
          platformShareUsd: increment(ACTIVITY_REWARD_CONSTANTS.OWNER_USD_PER_20M),
          availablePayoutUsd: increment(ACTIVITY_REWARD_CONSTANTS.MEMBER_USD_PER_20M),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(walletRef, {
          userId: firebaseUser.uid,
          mangoesCut: 0,
          totalBatchesCompleted: 0,
          memberEarningsUsd: ACTIVITY_REWARD_CONSTANTS.MEMBER_USD_PER_20M,
          platformShareUsd: ACTIVITY_REWARD_CONSTANTS.OWNER_USD_PER_20M,
          availablePayoutUsd: ACTIVITY_REWARD_CONSTANTS.MEMBER_USD_PER_20M,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      setActiveSeconds(0);
      try {
        localStorage.removeItem(`alaja_active_sec_${firebaseUser.uid}`);
      } catch {
        // Ignore storage errors
      }
      playPayoutChime();
      setRewardNotice('+$10.00 credited to your dashboard for 20 minutes of activity!');

      void handleCreateNotification({
        recipientId: firebaseUser.uid,
        type: 'payout',
        title: '20-Minute Game Reward Credited ($10.00)',
        body: 'Completed 20 active minutes on ALAJA · $20.00 gross split 50/50 ($10.00 yours + $10.00 owner).',
      });
    } catch (err) {
      autoClaimedCycleRef.current = 0;
      handleFirestoreError(err, OperationType.WRITE, `activity_sessions/${firebaseUser.uid}`);
    } finally {
      claimingActivityRef.current = false;
      setClaimingActivity(false);
    }
  }, [firebaseUser, profile, activitySession, wallet, handleCreateNotification]);

  // Track active user engagement across all views every second (local state only, zero DB polling)
  useEffect(() => {
    if (!firebaseUser || !profile || !mfaVerified) return;

    const markInteraction = () => {
      lastInteractionAtRef.current = Date.now();
      setIsActiveNow(true);
    };

    markInteraction();
    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'mousemove',
      'scroll',
      'touchstart',
    ];
    for (const evt of events) {
      window.addEventListener(evt, markInteraction, { passive: true });
    }

    const timer = window.setInterval(() => {
      const visible = document.visibilityState === 'visible';
      const recentlyInteracted = Date.now() - lastInteractionAtRef.current < 90_000;
      const engaged = visible && recentlyInteracted;
      setIsActiveNow(engaged);

      if (engaged) {
        setActiveSeconds((prev) => {
          const next = prev + 1;
          const cycleMs = activitySession?.cycleStartedAt?.toMillis?.() ?? 0;
          if (cycleMs > 0 && next % 5 === 0) {
            try {
              localStorage.setItem(
                `alaja_active_sec_${firebaseUser.uid}`,
                JSON.stringify({ cycleMs, sec: next })
              );
            } catch {
              // Ignore storage quota errors
            }
          }
          return next;
        });
      }
    }, 1000);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, markInteraction);
      }
      window.clearInterval(timer);
    };
  }, [firebaseUser, profile, mfaVerified, activitySession?.cycleStartedAt]);

  // Mark tab switches as engagement too
  useEffect(() => {
    lastInteractionAtRef.current = Date.now();
    setIsActiveNow(true);
  }, [activeTab]);

  // Auto-settle reward as soon as both activeSeconds >= 20m AND Firestore cycleStartedAt >= 20m
  useEffect(() => {
    if (!firebaseUser || !profile || !mfaVerified || !activitySession) return;
    const cycleMs = activitySession.cycleStartedAt?.toMillis?.() ?? 0;
    if (!cycleMs) return;

    const serverElapsedMs = Date.now() - cycleMs;
    const targetMs = ACTIVITY_REWARD_CONSTANTS.TARGET_SECONDS * 1000;

    if (
      activeSeconds >= ACTIVITY_REWARD_CONSTANTS.TARGET_SECONDS &&
      serverElapsedMs >= targetMs &&
      autoClaimedCycleRef.current !== cycleMs &&
      !claimingActivityRef.current
    ) {
      autoClaimedCycleRef.current = cycleMs;
      void handleClaimActivityReward();
    }
  }, [firebaseUser, profile, mfaVerified, activitySession, activeSeconds, handleClaimActivityReward]);

  // Enforce strict login + verification + MFA gate
  if (loadingAuth || (firebaseUser && !profileLoaded) || !firebaseUser || !profile || !privateSecurity || !mfaVerified) {
    return (
      <AuthMfaGate
        firebaseUser={firebaseUser}
        profile={profile}
        privateSecurity={privateSecurity}
        loadingAuth={loadingAuth || (Boolean(firebaseUser) && !profileLoaded)}
        darkMode={darkMode}
        onToggleTheme={() => void handleToggleTheme()}
        onCompleteOnboarding={handleCompleteOnboarding}
        onMfaVerified={() => setMfaVerified(true)}
      />
    );
  }

  const unreadNotifications = notifications.filter((n) => !n.read).length;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            ALAJA
          </span>

          <nav className="flex items-center gap-5 overflow-x-auto text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('messages')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'messages'
                  ? 'border-amber-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Messages</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('community')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'community'
                  ? 'border-amber-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Globe className="w-4 h-4" />
              <span>Community</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('companies')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'companies'
                  ? 'border-amber-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Building2 className="w-4 h-4" />
              <span>Companies</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('music')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'music'
                  ? 'border-amber-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Disc3 className="w-4 h-4" />
              <span>Music & Spotify</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'dashboard'
                  ? 'border-amber-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>Dashboard</span>
              {unreadNotifications > 0 && (
                <span className="inline-flex items-center gap-0.5 text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  <Bell className="w-3 h-3" />
                  {unreadNotifications}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('arena')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'arena'
                  ? 'border-amber-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Gamepad2 className="w-4 h-4" />
              <span>Mango Cut</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`inline-flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'settings'
                  ? 'border-amber-500 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>Settings</span>
            </button>
          </nav>

          <button
            type="button"
            onClick={() => {
              setMfaVerified(false);
              void signOutAccount();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Live 20-Minute App Engagement Reward Progress */}
      <ActivityRewardBar
        activeSeconds={activeSeconds}
        isActiveNow={isActiveNow}
        claiming={claimingActivity}
        readyToClaim={
          activeSeconds >= ACTIVITY_REWARD_CONSTANTS.TARGET_SECONDS &&
          Boolean(activitySession?.cycleStartedAt) &&
          Date.now() - (activitySession?.cycleStartedAt?.toMillis?.() ?? Date.now()) >=
            ACTIVITY_REWARD_CONSTANTS.TARGET_SECONDS * 1000
        }
        activitySession={activitySession}
        rewardNotice={rewardNotice}
        onClaimReward={() => void handleClaimActivityReward()}
        onOpenEarnings={() => setActiveTab('arena')}
      />

      {/* Main Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 pb-20">
        {activeTab === 'messages' && (
          <MessagesView
            currentUser={profile}
            privateSecurity={privateSecurity}
            myPrivateKeyJwk={myPrivateKeyJwk}
            verifiedUsers={verifiedUsers}
            onlineUids={onlineUids}
            ws={ws}
            initialChannelId={requestedChannelId}
            onCreateNotification={handleCreateNotification}
          />
        )}

        {activeTab === 'community' && (
          <CommunityFeedView
            currentUser={profile}
            verifiedUsers={verifiedUsers}
            ws={ws}
            onCreateNotification={handleCreateNotification}
          />
        )}

        {activeTab === 'companies' && (
          <CompaniesView
            currentUser={profile}
            onMessagePartner={handleMessageCompanyPartner}
            onCreateNotification={handleCreateNotification}
          />
        )}

        {activeTab === 'music' && (
          <SundaywiseSpotifyView
            artistProfile={artistProfile}
            songs={sundaywiseSongs}
            liveStreamNotice={liveStreamNotice}
            isArtistAdmin={firebaseUser?.email === 'sundaywisezuzu@gmail.com'}
            onPlaySong={(songId) => setRequestedTrack({ trackId: songId, nonce: Date.now() })}
          />
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            currentUser={profile}
            verifiedUsersCount={verifiedUsers.length}
            wallet={wallet}
            bankAccount={bankAccount}
            activitySession={activitySession}
            notifications={notifications}
          />
        )}

        {activeTab === 'arena' && (
          <AlajaArenaView
            currentUser={profile}
            wallet={wallet}
            bankAccount={bankAccount}
            activitySession={activitySession}
            activityRewards={activityRewards}
            activeSeconds={activeSeconds}
            onCreateNotification={handleCreateNotification}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsPrivacyView
            currentUser={profile}
            privateSecurity={privateSecurity}
            darkMode={darkMode}
            onToggleTheme={handleToggleTheme}
            onKeyRotated={(newKey) => setMyPrivateKeyJwk(newKey)}
          />
        )}
      </main>

      <MusicPlayerBar
        currentUser={profile}
        uploadedTracks={uploadedTracks}
        autoStart={mfaVerified}
        requestedTrack={requestedTrack}
        onTrackStreamCounted={handleRecordTrackStream}
      />
    </div>
  );
}
