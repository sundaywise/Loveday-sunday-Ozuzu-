import { auth } from '../firebase';

async function getAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function translateText(params: {
  text: string;
  targetLanguage: string;
  sourceLanguage?: string;
}): Promise<{ translatedText: string; targetLanguage: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/translate', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    translatedText?: string;
    targetLanguage?: string;
    error?: string;
  };
  if (!res.ok || !data.translatedText) {
    throw new Error(data.error || 'Translation request failed.');
  }
  return {
    translatedText: data.translatedText,
    targetLanguage: data.targetLanguage ?? params.targetLanguage,
  };
}

export async function uploadMediaFile(file: File): Promise<{ url: string; mediaType: 'image' | 'video' | 'audio' }> {
  const headers = await getAuthHeaders();
  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });

  const res = await fetch('/api/media', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mimeType: file.type,
      dataBase64,
    }),
  });
  const data = (await res.json()) as {
    url?: string;
    mediaType?: 'image' | 'video' | 'audio';
    error?: string;
  };
  if (!res.ok || !data.url || !data.mediaType) {
    throw new Error(data.error || 'Media upload failed.');
  }
  return { url: data.url, mediaType: data.mediaType };
}

export async function requestMfaEmailCode(): Promise<{
  sent: boolean;
  expiresAt: number;
  email: string;
  verificationHintCode: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/mfa/send-code', {
    method: 'POST',
    headers,
  });
  const data = (await res.json()) as {
    sent?: boolean;
    expiresAt?: number;
    email?: string;
    verificationHintCode?: string;
    error?: string;
  };
  if (!res.ok || !data.sent) {
    throw new Error(data.error || 'Failed to send verification code.');
  }
  return {
    sent: true,
    expiresAt: data.expiresAt ?? Date.now() + 300000,
    email: data.email ?? '',
    verificationHintCode: data.verificationHintCode ?? '',
  };
}

export async function verifyMfaEmailCode(code: string): Promise<boolean> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/mfa/verify-code', {
    method: 'POST',
    headers,
    body: JSON.stringify({ code }),
  });
  const data = (await res.json()) as { verified?: boolean; error?: string };
  if (!res.ok || !data.verified) {
    throw new Error(data.error || 'Verification failed.');
  }
  return true;
}

import type { SpotifyConnectionStatus } from '../types';

export async function getSpotifyStatus(): Promise<SpotifyConnectionStatus> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/spotify/status', { headers });
  const data = (await res.json()) as SpotifyConnectionStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to check Spotify connection status.');
  }
  return data;
}

export async function getSpotifyAuthUrl(): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/spotify/auth-url', { headers });
  const data = (await res.json()) as { url?: string; error?: string };
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Failed to generate Spotify authorization URL.');
  }
  return data.url;
}

export async function syncPlayToSpotify(params: {
  songId: string;
  title: string;
}): Promise<{
  synced: boolean;
  activePlaybackStarted: boolean;
  spotifyUri?: string | null;
  spotifyTrackUrl: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/spotify/play-sync', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    synced?: boolean;
    activePlaybackStarted?: boolean;
    spotifyUri?: string | null;
    spotifyTrackUrl?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to sync play with Spotify.');
  }
  return {
    synced: Boolean(data.synced),
    activePlaybackStarted: Boolean(data.activePlaybackStarted),
    spotifyUri: data.spotifyUri ?? null,
    spotifyTrackUrl: data.spotifyTrackUrl ?? 'https://open.spotify.com/search/Sundaywise',
  };
}

export async function disconnectSpotify(): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch('/api/spotify/disconnect', {
    method: 'POST',
    headers,
  });
}

