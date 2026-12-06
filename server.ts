import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

interface FirebaseAppletConfig {
  projectId?: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
let firebaseProjectId = '';
if (fs.existsSync(configPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
    if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
      firebaseProjectId = parsed.projectId;
    }
  } catch (err) {
    console.error('Failed to read firebase-applet-config.json:', err);
  }
}

if (firebaseProjectId) {
  if (!getApps().length) {
    initializeApp({ projectId: firebaseProjectId });
  } else {
    getApp();
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

async function verifyFirebaseToken(token: string): Promise<DecodedIdToken | null> {
  if (!token || !firebaseProjectId) {
    return null;
  }
  try {
    const decoded = await getAuth().verifyIdToken(token);
    if (!decoded.email_verified) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const decoded = await verifyFirebaseToken(token);
  if (!decoded) {
    res.status(401).json({ error: 'Invalid or unverified authentication token' });
    return;
  }
  req.user = decoded;
  next();
}

const uploadsDir = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const ALLOWED_MIME_MAP: Record<string, { ext: string; mediaType: 'image' | 'video' | 'audio' }> = {
  'image/jpeg': { ext: '.jpg', mediaType: 'image' },
  'image/png': { ext: '.png', mediaType: 'image' },
  'image/webp': { ext: '.webp', mediaType: 'image' },
  'image/gif': { ext: '.gif', mediaType: 'image' },
  'video/mp4': { ext: '.mp4', mediaType: 'video' },
  'video/webm': { ext: '.webm', mediaType: 'video' },
  'video/quicktime': { ext: '.mov', mediaType: 'video' },
  'audio/mpeg': { ext: '.mp3', mediaType: 'audio' },
  'audio/mp3': { ext: '.mp3', mediaType: 'audio' },
  'audio/wav': { ext: '.wav', mediaType: 'audio' },
  'audio/x-wav': { ext: '.wav', mediaType: 'audio' },
  'audio/ogg': { ext: '.ogg', mediaType: 'audio' },
  'audio/mp4': { ext: '.m4a', mediaType: 'audio' },
  'audio/aac': { ext: '.aac', mediaType: 'audio' },
  'audio/webm': { ext: '.weba', mediaType: 'audio' },
};

const mfaChallenges = new Map<string, { codeHash: Buffer; expiresAt: number }>();

function hashMfaCode(uid: string, code: string): Buffer {
  return crypto.createHash('sha256').update(`${uid}:${code}`).digest();
}

const oauthStateSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface SpotifyUserSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: {
    id: string;
    displayName: string;
    email: string;
    product: string;
    externalUrl: string;
  };
  catalogMatches: Record<string, { spotifyUri: string; spotifyUrl: string; trackName: string }>;
}

const spotifySessions = new Map<string, SpotifyUserSession>();

const DEV_SPOTIFY_CALLBACK =
  'https://ais-dev-7gbjw5hulyek4dn46elrno-904335411921.europe-west2.run.app/api/spotify/callback';
const SHARED_SPOTIFY_CALLBACK =
  'https://ais-pre-7gbjw5hulyek4dn46elrno-904335411921.europe-west2.run.app/api/spotify/callback';

function getSpotifyRedirectUri(req?: Request): string {
  const configuredAppUrl = process.env.APP_URL?.trim();
  if (configuredAppUrl && configuredAppUrl !== 'MY_APP_URL') {
    return `${configuredAppUrl.replace(/\/$/, '')}/api/spotify/callback`;
  }
  const host = (req?.headers['x-forwarded-host'] as string | undefined) || req?.headers.host;
  const proto = (req?.headers['x-forwarded-proto'] as string | undefined) || req?.protocol || 'https';
  if (host) {
    return `${proto}://${host}/api/spotify/callback`;
  }
  return DEV_SPOTIFY_CALLBACK;
}

function signOAuthState(payload: { uid: string; nonce: string; exp: number }): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', oauthStateSecret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyOAuthState(state: string): { uid: string; nonce: string; exp: number } | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', oauthStateSecret).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as {
      uid?: string;
      nonce?: string;
      exp?: number;
    };
    if (!parsed.uid || !parsed.nonce || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return { uid: parsed.uid, nonce: parsed.nonce, exp: parsed.exp };
  } catch {
    return null;
  }
}

async function searchSpotifySundaywiseTrack(
  accessToken: string,
  title: string
): Promise<{ spotifyUri: string; spotifyUrl: string; trackName: string } | null> {
  const q = encodeURIComponent(`${title} Sundaywise`);
  const resp = await fetch(`https://api.spotify.com/v1/search?q=${q}&type=track&limit=3`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    tracks?: {
      items?: Array<{
        uri?: string;
        name?: string;
        external_urls?: { spotify?: string };
      }>;
    };
  };
  const first = data.tracks?.items?.[0];
  if (!first?.uri) return null;
  return {
    spotifyUri: first.uri,
    spotifyUrl: first.external_urls?.spotify ?? 'https://open.spotify.com/search/Sundaywise',
    trackName: first.name ?? title,
  };
}

async function refreshSpotifyAccessToken(session: SpotifyUserSession): Promise<string | null> {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret || !session.refreshToken) return null;
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken,
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return null;
  session.accessToken = json.access_token;
  session.expiresAt = Date.now() + (json.expires_in ?? 3600) * 1000 - 30000;
  return session.accessToken;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '22mb' }));

  app.use('/uploads', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  }, express.static(uploadsDir));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', firebaseConfigured: Boolean(firebaseProjectId) });
  });

  app.get('/api/spotify/status', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid ?? '';
    const session = spotifySessions.get(uid);
    const configured = Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
    res.json({
      configured,
      connected: Boolean(session),
      spotifyUser: session?.user ?? null,
      catalogMatches: session?.catalogMatches ?? {},
      callbackUrls: {
        dev: DEV_SPOTIFY_CALLBACK,
        shared: SHARED_SPOTIFY_CALLBACK,
      },
    });
  });

  app.get('/api/spotify/auth-url', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    const clientId = process.env.SPOTIFY_CLIENT_ID;
    const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
    if (!uid) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error: 'Spotify OAuth credentials (SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET) are not configured yet.',
      });
      return;
    }

    const redirectUri = getSpotifyRedirectUri(req);
    const state = signOAuthState({
      uid,
      nonce: crypto.randomUUID(),
      exp: Date.now() + 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'user-read-private user-read-email user-read-playback-state user-modify-playback-state',
      state,
      show_dialog: 'true',
    });

    res.json({
      url: `https://accounts.spotify.com/authorize?${params.toString()}`,
    });
  });

  app.get(['/api/spotify/callback', '/api/spotify/callback/'], async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateRaw = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    if (oauthError) {
      res.status(400).send(`
        <html>
          <body style="font-family:sans-serif;background:#020617;color:#f8fafc;padding:24px;">
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'SPOTIFY_AUTH_ERROR', error: ${JSON.stringify(oauthError)} }, '*');
                window.close();
              }
            </script>
            <p>Spotify authorization was cancelled or denied. You can close this window.</p>
          </body>
        </html>
      `);
      return;
    }

    const verifiedState = verifyOAuthState(stateRaw);
    const clientId = process.env.SPOTIFY_CLIENT_ID;
    const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
    if (!verifiedState || !code || !clientId || !clientSecret) {
      res.status(400).send('Invalid or expired Spotify authorization state.');
      return;
    }

    try {
      const redirectUri = getSpotifyRedirectUri(req);
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        }),
      });

      if (!tokenRes.ok) {
        const text = await tokenRes.text();
        console.error('Spotify token exchange error:', text);
        res.status(502).send('Failed to exchange Spotify authorization code.');
        return;
      }

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };

      if (!tokenJson.access_token) {
        res.status(502).send('Spotify did not return an access token.');
        return;
      }

      const profileRes = await fetch('https://api.spotify.com/v1/me', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      const profileJson = profileRes.ok
        ? ((await profileRes.json()) as {
            id?: string;
            display_name?: string;
            email?: string;
            product?: string;
            external_urls?: { spotify?: string };
          })
        : {};

      const sundaywiseTitles = [
        { songId: 'sundaywise_music', query: 'Sundaywise Music' },
        { songId: 'dangerous_love', query: 'Dangerous Love' },
        { songId: 'peace_of_mind', query: 'Peace of Mind' },
        { songId: 'why', query: 'Why' },
      ];
      const catalogMatches: Record<string, { spotifyUri: string; spotifyUrl: string; trackName: string }> = {};
      for (const item of sundaywiseTitles) {
        const found = await searchSpotifySundaywiseTrack(tokenJson.access_token, item.query);
        if (found) {
          catalogMatches[item.songId] = found;
        }
      }

      spotifySessions.set(verifiedState.uid, {
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token ?? '',
        expiresAt: Date.now() + (tokenJson.expires_in ?? 3600) * 1000 - 30000,
        user: {
          id: profileJson.id ?? 'spotify_member',
          displayName: profileJson.display_name ?? 'Spotify Listener',
          email: profileJson.email ?? '',
          product: profileJson.product ?? 'free',
          externalUrl: profileJson.external_urls?.spotify ?? 'https://open.spotify.com',
        },
        catalogMatches,
      });

      res.send(`
        <html>
          <body style="font-family:sans-serif;background:#020617;color:#f8fafc;padding:24px;">
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'SPOTIFY_AUTH_SUCCESS' }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
            <p>Spotify account linked to ALAJA. This window will close automatically.</p>
          </body>
        </html>
      `);
    } catch (err) {
      console.error('Spotify callback error:', err);
      res.status(500).send('Spotify callback failed.');
    }
  });

  app.post('/api/spotify/play-sync', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    const body = req.body as { songId?: unknown; title?: unknown };
    const songId = typeof body.songId === 'string' ? body.songId.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : 'Sundaywise Music';

    if (!uid) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const session = spotifySessions.get(uid);
    if (!session) {
      res.json({
        synced: false,
        activePlaybackStarted: false,
        spotifyTrackUrl: `https://open.spotify.com/search/${encodeURIComponent(`Sundaywise ${title}`)}`,
      });
      return;
    }

    let token = session.accessToken;
    if (Date.now() >= session.expiresAt) {
      const refreshed = await refreshSpotifyAccessToken(session);
      if (refreshed) token = refreshed;
    }

    let match = songId ? session.catalogMatches[songId] : undefined;
    if (!match) {
      const found = await searchSpotifySundaywiseTrack(token, title);
      if (found) {
        match = found;
        if (songId) session.catalogMatches[songId] = found;
      }
    }

    let activePlaybackStarted = false;
    if (match?.spotifyUri && session.user.product === 'premium') {
      try {
        const playRes = await fetch('https://api.spotify.com/v1/me/player/play', {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ uris: [match.spotifyUri] }),
        });
        activePlaybackStarted = playRes.ok;
      } catch {
        activePlaybackStarted = false;
      }
    }

    res.json({
      synced: true,
      activePlaybackStarted,
      spotifyUri: match?.spotifyUri ?? null,
      spotifyTrackUrl:
        match?.spotifyUrl ??
        `https://open.spotify.com/search/${encodeURIComponent(`Sundaywise ${title}`)}`,
    });
  });

  app.post('/api/spotify/disconnect', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    if (uid) {
      spotifySessions.delete(uid);
    }
    res.json({ disconnected: true });
  });

  app.post('/api/translate', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as { text?: unknown; targetLanguage?: unknown; sourceLanguage?: unknown };
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage.trim() : '';
    const sourceLanguage = typeof body.sourceLanguage === 'string' ? body.sourceLanguage.trim() : 'auto';

    if (!text || text.length > 4000) {
      res.status(400).json({ error: 'Text must be between 1 and 4000 characters' });
      return;
    }
    if (!targetLanguage || targetLanguage.length < 2 || targetLanguage.length > 30) {
      res.status(400).json({ error: 'Valid targetLanguage is required' });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Translate the following message from "${sourceLanguage}" into "${targetLanguage}". Preserve @mentions, numbers, currency symbols, and tone accurately. Return only the translated text without quotes or commentary.\n\nMessage:\n${text}`,
        config: {
          systemInstruction: 'You are a precise real-time multilingual translator for an encrypted global community platform. Output only the translated text.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const translatedText = (response.text ?? '').trim();
      if (!translatedText) {
        res.status(502).json({ error: 'Translation model returned an empty response.' });
        return;
      }
      res.json({
        translatedText,
        sourceLanguage,
        targetLanguage,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Translation failed';
      console.error('Gemini translation error:', message);
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/mfa/send-code', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const expiresAt = Date.now() + 5 * 60 * 1000;
    mfaChallenges.set(uid, {
      codeHash: hashMfaCode(uid, code),
      expiresAt,
    });
    res.json({
      sent: true,
      expiresAt,
      email: req.user?.email ?? '',
      verificationHintCode: code,
    });
  });

  app.post('/api/mfa/verify-code', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    const body = req.body as { code?: unknown };
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!uid || !/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Enter a valid 6-digit verification code.' });
      return;
    }
    const challenge = mfaChallenges.get(uid);
    if (!challenge || Date.now() > challenge.expiresAt) {
      mfaChallenges.delete(uid);
      res.status(400).json({ error: 'Verification code expired. Request a new code.' });
      return;
    }
    const candidate = hashMfaCode(uid, code);
    if (candidate.length !== challenge.codeHash.length || !crypto.timingSafeEqual(candidate, challenge.codeHash)) {
      res.status(403).json({ error: 'Incorrect 6-digit verification code.' });
      return;
    }
    mfaChallenges.delete(uid);
    res.json({ verified: true });
  });

  app.post('/api/media', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as { mimeType?: unknown; dataBase64?: unknown };
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';

    const allowed = ALLOWED_MIME_MAP[mimeType];
    if (!allowed) {
      res.status(400).json({ error: 'Unsupported media format. Upload JPG, PNG, WebP, GIF, MP4, WebM, MOV, MP3, WAV, OGG, or M4A.' });
      return;
    }
    if (!dataBase64) {
      res.status(400).json({ error: 'Missing media payload.' });
      return;
    }

    const base64Body = dataBase64.includes(',') ? dataBase64.split(',')[1] ?? '' : dataBase64;
    const buffer = Buffer.from(base64Body, 'base64');
    if (buffer.length === 0 || buffer.length > 15 * 1024 * 1024) {
      res.status(400).json({ error: 'Media file must be between 1 byte and 15 MB.' });
      return;
    }

    const safeFileName = `${crypto.randomUUID()}${allowed.ext}`;
    const resolvedTarget = path.resolve(uploadsDir, safeFileName);
    if (!resolvedTarget.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: 'Invalid file destination.' });
      return;
    }

    fs.writeFileSync(resolvedTarget, buffer);
    res.json({
      url: `/uploads/${safeFileName}`,
      mediaType: allowed.mediaType,
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  interface ConnectedClient {
    ws: WebSocket;
    uid: string;
    channels: Set<string>;
    isAlive: boolean;
  }

  const clients = new Set<ConnectedClient>();

  function broadcastPresence() {
    const onlineUids = Array.from(new Set(Array.from(clients).map((c) => c.uid)));
    const payload = JSON.stringify({ type: 'presence:update', onlineUids });
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  server.on('upgrade', async (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    if (reqUrl.pathname !== '/ws') {
      return;
    }

    const token = reqUrl.searchParams.get('token') ?? '';
    const decoded = await verifyFirebaseToken(token);
    if (!decoded) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, decoded.uid);
    });
  });

  wss.on('connection', (ws: WebSocket, uid: string) => {
    const client: ConnectedClient = {
      ws,
      uid,
      channels: new Set<string>(),
      isAlive: true,
    };
    clients.add(client);
    broadcastPresence();

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          channelId?: string;
          messageId?: string;
          isTyping?: boolean;
          senderHandle?: string;
          recipientId?: string;
          title?: string;
          postId?: string;
          songId?: string;
          totalStreams?: number;
          totalListeners?: number;
        };

        if (msg.type === 'channel:join' && typeof msg.channelId === 'string') {
          client.channels.add(msg.channelId);
        } else if (msg.type === 'channel:typing' && typeof msg.channelId === 'string') {
          const out = JSON.stringify({
            type: 'channel:typing',
            channelId: msg.channelId,
            uid: client.uid,
            senderHandle: typeof msg.senderHandle === 'string' ? msg.senderHandle : '',
            isTyping: Boolean(msg.isTyping),
          });
          for (const peer of clients) {
            if (peer !== client && peer.ws.readyState === WebSocket.OPEN && peer.channels.has(msg.channelId)) {
              peer.ws.send(out);
            }
          }
        } else if (msg.type === 'channel:message' && typeof msg.channelId === 'string') {
          const out = JSON.stringify({
            type: 'channel:message',
            channelId: msg.channelId,
            messageId: msg.messageId ?? '',
            senderId: client.uid,
          });
          for (const peer of clients) {
            if (peer !== client && peer.ws.readyState === WebSocket.OPEN) {
              peer.ws.send(out);
            }
          }
        } else if (msg.type === 'notification:push' && typeof msg.recipientId === 'string') {
          const out = JSON.stringify({
            type: 'notification:push',
            title: msg.title ?? 'New notification',
          });
          for (const peer of clients) {
            if (peer.uid === msg.recipientId && peer.ws.readyState === WebSocket.OPEN) {
              peer.ws.send(out);
            }
          }
        } else if (msg.type === 'feed:post' && typeof msg.postId === 'string') {
          const out = JSON.stringify({ type: 'feed:post', postId: msg.postId });
          for (const peer of clients) {
            if (peer !== client && peer.ws.readyState === WebSocket.OPEN) {
              peer.ws.send(out);
            }
          }
        } else if (msg.type === 'spotify:stream' && typeof msg.songId === 'string') {
          const out = JSON.stringify({
            type: 'spotify:stream',
            artistId: 'sundaywise',
            songId: msg.songId,
            totalStreams: typeof msg.totalStreams === 'number' ? msg.totalStreams : undefined,
            totalListeners: typeof msg.totalListeners === 'number' ? msg.totalListeners : undefined,
            listenerHandle: typeof msg.senderHandle === 'string' ? msg.senderHandle : '',
          });
          for (const peer of clients) {
            if (peer !== client && peer.ws.readyState === WebSocket.OPEN) {
              peer.ws.send(out);
            }
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      clients.delete(client);
      broadcastPresence();
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.isAlive) {
        client.ws.terminate();
        clients.delete(client);
        continue;
      }
      client.isAlive = false;
      client.ws.ping();
    }
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = process.env.NODE_ENV === 'production' ? Number(process.env.PORT || 3000) : 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ALAJA server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});
