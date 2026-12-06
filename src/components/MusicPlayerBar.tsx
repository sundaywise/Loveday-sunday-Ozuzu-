import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  ListMusic,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { uploadMediaFile } from '../lib/api';
import { getBuiltInMusicTracks } from '../lib/musicSynth';
import type { MusicTrack, UserPublicProfile } from '../types';

interface MusicPlayerBarProps {
  currentUser: UserPublicProfile;
  uploadedTracks: MusicTrack[];
  autoStart: boolean;
  requestedTrack?: { trackId: string; nonce: number } | null;
  onTrackStreamCounted?: (track: MusicTrack) => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MusicPlayerBar({
  currentUser,
  uploadedTracks,
  autoStart,
  requestedTrack,
  onTrackStreamCounted,
}: MusicPlayerBarProps) {
  const [builtInTracks, setBuiltInTracks] = useState<MusicTrack[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.75);
  const [muted, setMuted] = useState(false);
  const [showPlaylist, setShowPlaylist] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadArtist, setUploadArtist] = useState('');
  const [uploadError, setUploadError] = useState('');

  const audioRef = useRef<HTMLAudioElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoPlayedOnceRef = useRef(false);
  const playSessionIdRef = useRef(1);
  const countedSessionRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    getBuiltInMusicTracks().then((list) => {
      if (active) setBuiltInTracks(list);
    });
    return () => {
      active = false;
    };
  }, []);

  // Sundaywise Music is ALWAYS track #1 in playlist
  const playlist = useMemo(() => {
    return [...builtInTracks, ...uploadedTracks];
  }, [builtInTracks, uploadedTracks]);

  const currentTrack = playlist[currentIndex] ?? playlist[0] ?? null;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = muted ? 0 : volume;
  }, [volume, muted]);

  // Auto-play Sundaywise Music first when workspace unlocks
  useEffect(() => {
    if (!autoStart || autoPlayedOnceRef.current || !currentTrack || !audioRef.current) return;
    autoPlayedOnceRef.current = true;
    const audio = audioRef.current;
    audio
      .play()
      .then(() => {
        setIsPlaying(true);
      })
      .catch(() => {
        // Browser blocked autoplay before direct click on play button
        setIsPlaying(false);
      });
  }, [autoStart, currentTrack]);

  // Handle external play request (e.g., from SundaywiseSpotifyView)
  useEffect(() => {
    if (!requestedTrack || playlist.length === 0) return;
    const idx = playlist.findIndex((t) => t.id === requestedTrack.trackId);
    if (idx === -1) return;
    playSessionIdRef.current += 1;
    setCurrentIndex(idx);
    setIsPlaying(true);
    setTimeout(() => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = 0;
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }, 60);
  }, [requestedTrack, playlist]);

  // Play when switching tracks while active
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    audio.load();
    if (isPlaying) {
      audio.play().catch(() => setIsPlaying(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.id]);

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const handleSelectTrack = (index: number) => {
    playSessionIdRef.current += 1;
    setCurrentIndex(index);
    setIsPlaying(true);
    setTimeout(() => {
      audioRef.current?.play().catch(() => {});
    }, 50);
  };

  const handleNext = () => {
    if (playlist.length === 0) return;
    handleSelectTrack((currentIndex + 1) % playlist.length);
  };

  const handlePrev = () => {
    if (playlist.length === 0) return;
    handleSelectTrack((currentIndex - 1 + playlist.length) % playlist.length);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = Number(e.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  };

  const handleUploadTrack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploading(true);
    try {
      const uploaded = await uploadMediaFile(file);
      if (uploaded.mediaType !== 'audio') {
        throw new Error('Select an audio file (MP3, WAV, OGG, or M4A).');
      }

      // Measure audio duration cleanly
      const measuredDuration = await new Promise<number>((resolve) => {
        const tempAudio = new Audio(uploaded.url);
        tempAudio.onloadedmetadata = () => {
          resolve(Math.max(1, Math.round(tempAudio.duration || 30)));
        };
        tempAudio.onerror = () => resolve(30);
      });

      const cleanTitle = (uploadTitle.trim() || file.name.replace(/\.[^.]+$/, '')).slice(0, 80);
      const cleanArtist = (uploadArtist.trim() || currentUser.displayName).slice(0, 60);

      const trackRef = doc(collection(db, 'tracks'));
      await setDoc(trackRef, {
        title: cleanTitle,
        artist: cleanArtist,
        uploaderId: currentUser.uid,
        uploaderHandle: currentUser.handle,
        audioUrl: uploaded.url,
        durationSec: measuredDuration,
        createdAt: serverTimestamp(),
      });

      setUploadTitle('');
      setUploadArtist('');
    } catch (err) {
      if (err instanceof Error && !err.message.includes('Missing or insufficient')) {
        setUploadError(err.message);
      } else {
        handleFirestoreError(err, OperationType.CREATE, 'tracks');
      }
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <>
      <audio
        ref={audioRef}
        src={currentTrack?.audioUrl}
        onPlay={() => {
          setIsPlaying(true);
          if (currentTrack && countedSessionRef.current !== playSessionIdRef.current) {
            countedSessionRef.current = playSessionIdRef.current;
            onTrackStreamCounted?.(currentTrack);
          }
        }}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime ?? 0)}
        onLoadedMetadata={() =>
          setDuration(audioRef.current?.duration || currentTrack?.durationSec || 0)
        }
        onEnded={handleNext}
      />

      {/* Playlist & Upload Drawer */}
      {showPlaylist && (
        <div className="fixed bottom-16 right-4 z-40 w-[calc(100vw-2rem)] max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ListMusic className="w-4 h-4 text-amber-500" />
              <h3 className="font-display text-sm font-semibold">ALAJA Music Queue</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowPlaylist(false)}
              aria-label="Close music queue"
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {playlist.map((track, idx) => {
              const active = idx === currentIndex;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => handleSelectTrack(idx)}
                  className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left text-xs transition-colors ${
                    active
                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold truncate">
                      {idx + 1}. {track.title}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 truncate">
                      {track.artist} · @{track.uploaderHandle}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {formatDuration(track.durationSec)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2.5">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Add Music Track (MP3, WAV, OGG, M4A)
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                maxLength={80}
                placeholder="Track title"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                maxLength={60}
                placeholder="Artist name"
                value={uploadArtist}
                onChange={(e) => setUploadArtist(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              onChange={handleUploadTrack}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploading ? 'Uploading Audio...' : 'Upload & Add to Playlist'}</span>
            </button>
            {uploadError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{uploadError}</p>
            )}
          </div>
        </div>
      )}

      {/* Compact Sticky Bottom Music Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Track Info */}
          <div className="flex items-center gap-3 min-w-0 max-w-[210px] sm:max-w-xs">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
              <Music className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">
                {currentTrack ? currentTrack.title : 'Sundaywise Music'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {currentTrack ? `${currentTrack.artist} · Track ${currentIndex + 1}` : 'Loading audio...'}
              </p>
            </div>
          </div>

          {/* Playback Controls + Scrubber */}
          <div className="flex-1 max-w-md flex items-center gap-3">
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Previous track"
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pause music' : 'Play music'}
                className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 flex items-center justify-center hover:opacity-90 transition-opacity"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label="Next track"
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            <div className="hidden sm:flex flex-1 items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>{formatDuration(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={currentTime}
                onChange={handleSeek}
                aria-label="Seek audio position"
                className="flex-1 accent-amber-500 h-1 cursor-pointer"
              />
              <span>{formatDuration(duration)}</span>
            </div>
          </div>

          {/* Volume & Playlist Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  setMuted(false);
                  setVolume(Number(e.target.value));
                }}
                aria-label="Volume"
                className="w-16 accent-amber-500 h-1 cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowPlaylist((s) => !s)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <ListMusic className="w-3.5 h-3.5" />
              <span className="tabular-nums">Queue ({playlist.length})</span>
            </button>
          </div>
        </div>
      </footer>
    </>
  );
}
