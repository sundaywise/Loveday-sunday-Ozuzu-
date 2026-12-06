import React, { useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Disc3,
  ExternalLink,
  Headphones,
  ImagePlus,
  Link2,
  Play,
  Radio,
  ShieldCheck,
  Unlink,
  Users,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { disconnectSpotify, getSpotifyAuthUrl, getSpotifyStatus, uploadMediaFile } from '../lib/api';
import {
  PROFILE_COVER_PRESETS,
  VALIDATION_LIMITS,
  type ArtistProfile,
  type SpotifyConnectionStatus,
  type SundaywiseSong,
} from '../types';

interface SundaywiseSpotifyViewProps {
  artistProfile: ArtistProfile | null;
  songs: SundaywiseSong[];
  liveStreamNotice: string;
  isArtistAdmin?: boolean;
  onPlaySong: (songId: string) => void;
}

const DEFAULT_SUNDAYWISE_SONGS: SundaywiseSong[] = [
  {
    songId: 'sundaywise_music',
    artistId: 'sundaywise',
    title: 'Sundaywise Music',
    artist: 'Sundaywise',
    durationSec: 24,
    streamCount: 0,
  },
  {
    songId: 'dangerous_love',
    artistId: 'sundaywise',
    title: 'Dangerous Love',
    artist: 'Sundaywise',
    durationSec: 22,
    streamCount: 0,
  },
  {
    songId: 'peace_of_mind',
    artistId: 'sundaywise',
    title: 'Peace of Mind',
    artist: 'Sundaywise',
    durationSec: 24,
    streamCount: 0,
  },
  {
    songId: 'why',
    artistId: 'sundaywise',
    title: 'Why',
    artist: 'Sundaywise',
    durationSec: 22,
    streamCount: 0,
  },
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SundaywiseSpotifyView({
  artistProfile,
  songs,
  liveStreamNotice,
  isArtistAdmin = false,
  onPlaySong,
}: SundaywiseSpotifyViewProps) {
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyConnectionStatus | null>(null);
  const [loadingSpotify, setLoadingSpotify] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [editingCover, setEditingCover] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);

  const artistCoverInputRef = useRef<HTMLInputElement>(null);

  const refreshSpotifyStatus = async () => {
    try {
      const status = await getSpotifyStatus();
      setSpotifyStatus(status);
    } catch {
      // Non-fatal if Spotify status endpoint temporarily unavailable
    } finally {
      setLoadingSpotify(false);
    }
  };

  useEffect(() => {
    void refreshSpotifyStatus();
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (!origin.endsWith('.run.app') && !origin.includes('localhost')) {
        return;
      }
      if (event.data?.type === 'SPOTIFY_AUTH_SUCCESS') {
        setStatusMessage('Spotify account connected. Plays on ALAJA now sync with Spotify.');
        setConnecting(false);
        void refreshSpotifyStatus();
      } else if (event.data?.type === 'SPOTIFY_AUTH_ERROR') {
        setStatusMessage('Spotify authorization was cancelled.');
        setConnecting(false);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleConnectSpotify = async () => {
    setStatusMessage('');
    setConnecting(true);
    try {
      const url = await getSpotifyAuthUrl();
      const authWindow = window.open(url, 'spotify_oauth_popup', 'width=540,height=720');
      if (!authWindow) {
        setStatusMessage('Please allow popups in your browser to link your Spotify account.');
        setConnecting(false);
      }
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : 'Unable to start Spotify authorization.'
      );
      setConnecting(false);
    }
  };

  const handleDisconnectSpotify = async () => {
    setStatusMessage('');
    await disconnectSpotify();
    await refreshSpotifyStatus();
    setStatusMessage('Spotify account disconnected from this session.');
  };

  const handleSaveArtistCover = async (nextCoverUrl: string) => {
    setStatusMessage('');
    try {
      await updateDoc(doc(db, 'artist_profiles', 'sundaywise'), {
        coverUrl: nextCoverUrl.slice(0, VALIDATION_LIMITS.COVER_URL_MAX),
        updatedAt: serverTimestamp(),
      });
      setStatusMessage('Sundaywise artist cover updated.');
      setEditingCover(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'artist_profiles/sundaywise');
    }
  };

  const handleUploadArtistCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    setStatusMessage('');
    try {
      const res = await uploadMediaFile(file);
      if (res.mediaType !== 'image') {
        throw new Error('Select an image file (JPG, PNG, WebP, or GIF).');
      }
      await handleSaveArtistCover(res.url);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Cover upload failed.');
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const mergedSongs = DEFAULT_SUNDAYWISE_SONGS.map((fallback) => {
    const live = songs.find((s) => s.songId === fallback.songId);
    return live ?? fallback;
  });

  const totalListeners = artistProfile?.totalListeners ?? 0;
  const totalStreams = artistProfile?.totalStreams ?? 0;
  const spotifyConnectedStreams = artistProfile?.spotifyConnectedStreams ?? 0;
  const artistCover = artistProfile?.coverUrl || PROFILE_COVER_PRESETS[2].url;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Artist Hero & Spotify Profile Card */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="relative h-44 bg-slate-900">
          <img
            src={artistCover}
            alt="Sundaywise Artist Cover"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent" />
          {isArtistAdmin && (
            <button
              type="button"
              onClick={() => setEditingCover((prev) => !prev)}
              className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-950/80 text-white border border-white/20 hover:bg-slate-950 transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>{editingCover ? 'Close Cover Picker' : 'Change Artist Cover'}</span>
            </button>
          )}
        </div>

        <div className="p-6 space-y-6">
          {isArtistAdmin && editingCover && (
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold">Select or Upload Artist Profile Cover</p>
                <input
                  ref={artistCoverInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleUploadArtistCover}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => artistCoverInputRef.current?.click()}
                  disabled={uploadingCover}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{uploadingCover ? 'Uploading...' : 'Upload Custom Cover'}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {PROFILE_COVER_PRESETS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => void handleSaveArtistCover(preset.url)}
                    className={`rounded-lg overflow-hidden border-2 text-left transition-all ${
                      artistCover === preset.url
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
                    <span className="block px-2 py-1 text-[11px] font-medium truncate bg-white dark:bg-slate-900">
                      {preset.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-start gap-4">
              <img
                src="/src/assets/images/alaja_network_hero_1795816208900.jpg"
                alt="Sundaywise Artist Profile"
                referrerPolicy="no-referrer"
                className="w-20 h-20 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2">
                  <Disc3 className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    Official Spotify Artist Profile on ALAJA
                  </span>
                </div>
                <h1 className="font-display text-2xl font-bold tracking-tight">
                  {artistProfile?.name ?? 'Sundaywise'}
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
                  {artistProfile?.bio ??
                    'Stream Sundaywise Music, Dangerous Love, Peace of Mind, and Why directly inside ALAJA. Every verified listener play counts toward live artist and Spotify stream totals.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href={artistProfile?.spotifyUrl ?? 'https://open.spotify.com/search/Sundaywise'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open on Spotify</span>
              </a>

              {spotifyStatus?.connected ? (
                <button
                  type="button"
                  onClick={handleDisconnectSpotify}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>
                    Linked: {spotifyStatus.spotifyUser?.displayName ?? 'Spotify'} · Disconnect
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConnectSpotify}
                  disabled={connecting || loadingSpotify}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{connecting ? 'Connecting...' : 'Connect Spotify Account'}</span>
                </button>
              )}
            </div>
          </div>

          {statusMessage && (
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300">
              {statusMessage}
            </div>
          )}

          {!loadingSpotify && spotifyStatus && !spotifyStatus.configured && (
            <div className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/5 text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
              <p className="font-semibold text-amber-700 dark:text-amber-300">
                Spotify OAuth App Credentials Not Configured Yet
              </p>
              <p>
                All Sundaywise tracks play and count live listener streams inside ALAJA right now. To enable real Spotify account playback linking, add{' '}
                <code className="font-mono">SPOTIFY_CLIENT_ID</code> and{' '}
                <code className="font-mono">SPOTIFY_CLIENT_SECRET</code> in Secrets and register these Redirect URIs in your Spotify Developer Dashboard:
              </p>
              <p className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-400">
                {spotifyStatus.callbackUrls.dev}
              </p>
              <p className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-400">
                {spotifyStatus.callbackUrls.shared}
              </p>
            </div>
          )}

          {/* Listener & Stream KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Users className="w-3.5 h-3.5 text-amber-500" />
                <span>Unique Verified Listeners</span>
              </div>
              <p className="font-display text-2xl font-bold tabular-nums">
                {totalListeners.toLocaleString()}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Headphones className="w-3.5 h-3.5 text-emerald-500" />
                <span>Total Sundaywise Streams</span>
              </div>
              <p className="font-display text-2xl font-bold tabular-nums">
                {totalStreams.toLocaleString()}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Radio className="w-3.5 h-3.5 text-sky-500" />
                <span>Spotify-Synced Plays</span>
              </div>
              <p className="font-display text-2xl font-bold tabular-nums">
                {spotifyConnectedStreams.toLocaleString()}
              </p>
            </div>
          </div>

          {liveStreamNotice && (
            <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>{liveStreamNotice}</span>
            </div>
          )}
        </div>
      </section>

      {/* Sundaywise Official Tracklist */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold">Sundaywise Music Catalog</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Press Play on any track to load audio in ALAJA and increment live listener and Spotify stream counts.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            {mergedSongs.length} tracks
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {mergedSongs.map((song, idx) => {
            const matchedSpotify = spotifyStatus?.catalogMatches?.[song.songId];
            const spotifyHref =
              matchedSpotify?.spotifyUrl ??
              `https://open.spotify.com/search/${encodeURIComponent(`Sundaywise ${song.title}`)}`;

            return (
              <div
                key={song.songId}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <span className="w-6 text-xs font-mono tabular-nums text-slate-400 shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{song.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {song.artist} · {formatDuration(song.durationSec)} ·{' '}
                      <span className="tabular-nums font-medium text-slate-700 dark:text-slate-300">
                        {song.streamCount.toLocaleString()} streams
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <a
                    href={spotifyHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Spotify</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => onPlaySong(song.songId)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 transition-opacity whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Play & Count Stream</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
