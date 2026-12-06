import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Lock,
  Send,
  Languages,
  Plus,
  Paperclip,
  Eye,
  EyeOff,
  Check,
  Users,
  Shield,
  MessageSquare,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { translateText, uploadMediaFile } from '../lib/api';
import {
  computeKeyFingerprint,
  decryptMessageText,
  deriveChannelAesKey,
  encryptMessageText,
} from '../lib/crypto';
import { playMessagePing } from '../lib/audio';
import {
  VALIDATION_LIMITS,
  type Channel,
  type ChannelMessage,
  type UserPrivateSecurity,
  type UserPublicProfile,
} from '../types';

interface MessagesViewProps {
  currentUser: UserPublicProfile;
  privateSecurity: UserPrivateSecurity;
  myPrivateKeyJwk: JsonWebKey | null;
  verifiedUsers: UserPublicProfile[];
  onlineUids: string[];
  ws: WebSocket | null;
  initialChannelId?: string;
  onCreateNotification: (params: {
    recipientId: string;
    type: 'tag' | 'message' | 'update' | 'payout';
    title: string;
    body: string;
  }) => Promise<void>;
}

export function MessagesView({
  currentUser,
  privateSecurity,
  myPrivateKeyJwk,
  verifiedUsers,
  onlineUids,
  ws,
  initialChannelId,
  onCreateNotification,
}: MessagesViewProps) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [messages, setMessages] = useState<ChannelMessage[]>([]);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const [translatedMap, setTranslatedMap] = useState<Record<string, string>>({});
  const [translatingIds, setTranslatingIds] = useState<Record<string, boolean>>({});
  const [inspectCipherIds, setInspectCipherIds] = useState<Record<string, boolean>>({});
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});

  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<{ url: string; mediaType: 'image' | 'video' } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // New channel modal state
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelType, setNewChannelType] = useState<'direct' | 'group'>('direct');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [creatingChannel, setCreatingChannel] = useState(false);

  const [myKeyFingerprint, setMyKeyFingerprint] = useState('...');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialChannelId) {
      setSelectedChannelId(initialChannelId);
    }
  }, [initialChannelId]);

  useEffect(() => {
    computeKeyFingerprint(currentUser.publicKeyJwk).then(setMyKeyFingerprint);
  }, [currentUser.publicKeyJwk]);

  // Subscribe to user's channels
  useEffect(() => {
    const q = query(
      collection(db, 'channels'),
      where('memberIds', 'array-contains', currentUser.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Channel, 'id'>) }))
          .sort((a, b) => {
            const ta = a.updatedAt?.toMillis?.() ?? 0;
            const tb = b.updatedAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setChannels(list);
        if (list.length > 0 && !selectedChannelId) {
          setSelectedChannelId(list[0].id);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'channels')
    );
    return () => unsub();
  }, [currentUser.uid, selectedChannelId]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? null,
    [channels, selectedChannelId]
  );

  // Join WebSocket room & listen for typing/messages
  useEffect(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN || !selectedChannelId) return;
    ws.send(JSON.stringify({ type: 'channel:join', channelId: selectedChannelId }));
  }, [ws, selectedChannelId]);

  useEffect(() => {
    if (!ws) return;
    const handleMessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(String(event.data)) as {
          type?: string;
          channelId?: string;
          uid?: string;
          senderHandle?: string;
          isTyping?: boolean;
          senderId?: string;
        };
        if (data.type === 'channel:typing' && data.channelId === selectedChannelId && data.uid) {
          setTypingUsers((prev) => {
            const next = { ...prev };
            if (data.isTyping) {
              next[data.uid!] = data.senderHandle || 'Member';
            } else {
              delete next[data.uid!];
            }
            return next;
          });
        } else if (data.type === 'channel:message' && data.senderId !== currentUser.uid) {
          playMessagePing();
        }
      } catch {
        // Ignore non-JSON frames
      }
    };
    ws.addEventListener('message', handleMessage);
    return () => ws.removeEventListener('message', handleMessage);
  }, [ws, selectedChannelId, currentUser.uid]);

  // Subscribe to messages in active channel
  useEffect(() => {
    if (!selectedChannelId) {
      setMessages([]);
      return;
    }
    const q = query(
      collection(db, 'channels', selectedChannelId, 'messages'),
      where('visibleTo', 'array-contains', currentUser.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChannelMessage, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? Date.now();
            const tb = b.createdAt?.toMillis?.() ?? Date.now();
            return ta - tb;
          });
        setMessages(list);
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `channels/${selectedChannelId}/messages`)
    );
    return () => unsub();
  }, [selectedChannelId, currentUser.uid]);

  // Decrypt messages client-side with ECDH / AES-GCM-256
  useEffect(() => {
    if (!activeChannel || messages.length === 0) return;
    let cancelled = false;

    const decryptAll = async () => {
      const peerId = activeChannel.memberIds.find((id) => id !== currentUser.uid);
      const peerProfile = verifiedUsers.find((u) => u.uid === peerId);
      const aesKey = await deriveChannelAesKey(
        activeChannel.id,
        activeChannel.memberIds,
        myPrivateKeyJwk ?? undefined,
        peerProfile?.publicKeyJwk
      );

      const nextDecrypted: Record<string, string> = {};
      for (const m of messages) {
        if (m.isEncrypted && m.iv) {
          const pt = await decryptMessageText(m.ciphertext, m.iv, aesKey);
          nextDecrypted[m.id] = pt ?? m.senderPlaintext ?? '[Encrypted message — key mismatch]';
        } else {
          nextDecrypted[m.id] = m.senderPlaintext ?? m.ciphertext;
        }
      }
      if (!cancelled) {
        setDecryptedMap(nextDecrypted);
      }
    };

    decryptAll();
    return () => {
      cancelled = true;
    };
  }, [activeChannel, messages, currentUser.uid, verifiedUsers, myPrivateKeyJwk]);

  // Auto-translate incoming messages from other languages if enabled
  useEffect(() => {
    if (!privateSecurity.autoTranslate || messages.length === 0) return;
    for (const m of messages) {
      if (
        m.senderId !== currentUser.uid &&
        m.sourceLanguage !== currentUser.preferredLanguage &&
        decryptedMap[m.id] &&
        !translatedMap[m.id] &&
        !translatingIds[m.id]
      ) {
        void handleTranslateMessage(m.id, decryptedMap[m.id], m.sourceLanguage);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decryptedMap, privateSecurity.autoTranslate, currentUser.preferredLanguage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleTranslateMessage = async (
    messageId: string,
    plaintext: string,
    sourceLanguage: string
  ) => {
    if (!plaintext.trim() || translatingIds[messageId]) return;
    setTranslatingIds((prev) => ({ ...prev, [messageId]: true }));
    try {
      const res = await translateText({
        text: plaintext,
        targetLanguage: currentUser.preferredLanguage,
        sourceLanguage,
      });
      setTranslatedMap((prev) => ({ ...prev, [messageId]: res.translatedText }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Translation failed.');
    } finally {
      setTranslatingIds((prev) => ({ ...prev, [messageId]: false }));
    }
  };

  const handleMediaSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setUploadingMedia(true);
    try {
      const uploaded = await uploadMediaFile(file);
      if (uploaded.mediaType === 'audio') {
        throw new Error('Select an image or video file to attach in chat.');
      }
      setPendingMedia({ url: uploaded.url, mediaType: uploaded.mediaType });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Media upload failed.');
    } finally {
      setUploadingMedia(false);
      e.target.value = '';
    }
  };

  const emitTyping = (isTyping: boolean) => {
    if (!ws || ws.readyState !== WebSocket.OPEN || !selectedChannelId) return;
    ws.send(
      JSON.stringify({
        type: 'channel:typing',
        channelId: selectedChannelId,
        senderHandle: currentUser.handle,
        isTyping,
      })
    );
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel) return;
    const rawText = messageText.trim();
    if (!rawText && !pendingMedia) return;

    const textToSend = (rawText || (pendingMedia?.mediaType === 'video' ? 'Shared a video' : 'Shared an image'))
      .slice(0, VALIDATION_LIMITS.PLAINTEXT_MAX);

    setSending(true);
    setErrorMsg('');
    emitTyping(false);

    try {
      const peerId = activeChannel.memberIds.find((id) => id !== currentUser.uid);
      const peerProfile = verifiedUsers.find((u) => u.uid === peerId);
      const aesKey = await deriveChannelAesKey(
        activeChannel.id,
        activeChannel.memberIds,
        myPrivateKeyJwk ?? undefined,
        peerProfile?.publicKeyJwk
      );
      const { ciphertext, iv } = await encryptMessageText(textToSend, aesKey);

      const batch = writeBatch(db);
      const msgRef = doc(collection(db, 'channels', activeChannel.id, 'messages'));
      const channelRef = doc(db, 'channels', activeChannel.id);

      batch.set(msgRef, {
        channelId: activeChannel.id,
        senderId: currentUser.uid,
        senderName: currentUser.displayName,
        senderHandle: currentUser.handle,
        ciphertext: ciphertext.slice(0, VALIDATION_LIMITS.CIPHERTEXT_MAX),
        iv,
        senderPlaintext: textToSend,
        isEncrypted: true,
        sourceLanguage: currentUser.preferredLanguage,
        mediaUrl: pendingMedia?.url ?? '',
        mediaType: pendingMedia?.mediaType ?? 'none',
        visibleTo: activeChannel.memberIds,
        createdAt: serverTimestamp(),
      });

      batch.update(channelRef, {
        lastMessagePreview: 'Encrypted message',
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'channel:message',
            channelId: activeChannel.id,
            messageId: msgRef.id,
          })
        );
      }

      // Notify offline/other channel members
      for (const recipientId of activeChannel.memberIds) {
        if (recipientId !== currentUser.uid) {
          void onCreateNotification({
            recipientId,
            type: 'message',
            title: `New encrypted message from @${currentUser.handle}`,
            body: `Channel: ${activeChannel.name}`,
          });
        }
      }

      setMessageText('');
      setPendingMedia(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `channels/${activeChannel.id}/messages`);
    } finally {
      setSending(false);
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const members = Array.from(new Set([currentUser.uid, ...selectedMemberIds])).slice(
      0,
      VALIDATION_LIMITS.CHANNEL_MEMBERS_MAX
    );

    let channelTitle = newChannelName.trim().slice(0, VALIDATION_LIMITS.CHANNEL_NAME_MAX);
    if (!channelTitle) {
      if (members.length === 1) {
        channelTitle = 'Personal Encrypted Vault';
      } else if (members.length === 2) {
        const peer = verifiedUsers.find((u) => u.uid === members.find((m) => m !== currentUser.uid));
        channelTitle = peer ? `DM · ${peer.displayName}` : 'Private Channel';
      } else {
        channelTitle = 'Encrypted Group Channel';
      }
    }

    setCreatingChannel(true);
    try {
      const batch = writeBatch(db);
      const channelRef = doc(collection(db, 'channels'));
      batch.set(channelRef, {
        name: channelTitle,
        type: newChannelType,
        createdBy: currentUser.uid,
        memberIds: members,
        isEncrypted: true,
        lastMessagePreview: 'End-to-end encrypted channel created',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const uid of members) {
        const memberRef = doc(db, 'channels', channelRef.id, 'members', uid);
        batch.set(memberRef, {
          uid,
          role: uid === currentUser.uid ? 'owner' : 'member',
          joinedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setSelectedChannelId(channelRef.id);
      setShowNewChannel(false);
      setNewChannelName('');
      setSelectedMemberIds([]);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'channels');
    } finally {
      setCreatingChannel(false);
    }
  };

  const otherVerifiedUsers = verifiedUsers.filter((u) => u.uid !== currentUser.uid);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 h-[calc(100vh-140px)] min-h-[560px]">
      {/* Channels Sidebar */}
      <aside className="lg:col-span-4 xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold">Private Channels</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {channels.length} active · Key {myKeyFingerprint.slice(0, 8)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewChannel(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {channels.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <MessageSquare className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No encrypted channels yet. Start a private channel or personal encrypted vault.
              </p>
              <button
                type="button"
                onClick={() => setShowNewChannel(true)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Create First Channel
              </button>
            </div>
          ) : (
            channels.map((ch) => {
              const isSelected = ch.id === selectedChannelId;
              const peerOnline = ch.memberIds.some(
                (uid) => uid !== currentUser.uid && onlineUids.includes(uid)
              );
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSelectedChannelId(ch.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors flex items-start justify-between gap-3 ${
                    isSelected
                      ? 'bg-slate-100 dark:bg-slate-800/80'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="text-sm font-medium truncate">{ch.name}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-1">
                      {ch.memberIds.length} member{ch.memberIds.length === 1 ? '' : 's'} ·{' '}
                      {peerOnline ? 'Live Online' : 'Encrypted Ready'}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Verified Network Directory Quick Connect */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
            Verified Members ({otherVerifiedUsers.length})
          </p>
          {otherVerifiedUsers.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Invite friends to sign up and verify to message across languages.
            </p>
          ) : (
            <div className="space-y-2 max-h-32 overflow-y-auto">
              {otherVerifiedUsers.map((member) => (
                <div key={member.uid} className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium truncate">{member.displayName}</p>
                    <p className="text-slate-500 dark:text-slate-400 truncate">
                      @{member.handle} · {member.country} · {member.preferredLanguage}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMemberIds([member.uid]);
                      setNewChannelType('direct');
                      setNewChannelName(`DM · ${member.displayName}`);
                      setShowNewChannel(true);
                    }}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Message
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Active Conversation Panel */}
      <section className="lg:col-span-8 xl:col-span-9 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden">
        {!activeChannel ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <Shield className="w-10 h-10 text-amber-500" />
            <div className="space-y-1 max-w-md">
              <h3 className="font-display text-lg font-semibold">End-to-End Encrypted Channels</h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Select an existing channel or start a new encrypted conversation with live Gemini translation into {currentUser.preferredLanguage}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowNewChannel(true)}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 transition-opacity"
            >
              Start Encrypted Channel
            </button>
          </div>
        ) : (
          <>
            {/* Channel Header */}
            <header className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-500" />
                  <h2 className="font-display text-base font-semibold">{activeChannel.name}</h2>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  AES-GCM-256 End-to-End Encrypted · Live Translation to {currentUser.preferredLanguage}
                </p>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {activeChannel.memberIds.length} verified member{activeChannel.memberIds.length === 1 ? '' : 's'}
              </div>
            </header>

            {/* Messages Viewport */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {messages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
                  Messages sent here are encrypted in your browser before reaching the database.
                </div>
              ) : (
                messages.map((m) => {
                  const isMine = m.senderId === currentUser.uid;
                  const plaintext = decryptedMap[m.id] ?? 'Decrypting...';
                  const translated = translatedMap[m.id];
                  const showCipher = Boolean(inspectCipherIds[m.id]);

                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {m.senderName} (@{m.senderHandle})
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{m.sourceLanguage}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {m.createdAt?.toDate
                            ? m.createdAt.toDate().toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Sending'}
                        </span>
                      </div>

                      <div
                        className={`max-w-xl rounded-xl px-4 py-3 border space-y-2 ${
                          isMine
                            ? 'bg-slate-900 dark:bg-amber-500/15 text-white dark:text-slate-100 border-slate-800 dark:border-amber-500/30'
                            : 'bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {m.mediaUrl && m.mediaType === 'image' && (
                          <img
                            src={m.mediaUrl}
                            alt="Shared media"
                            referrerPolicy="no-referrer"
                            className="rounded-lg max-h-64 object-cover border border-slate-200 dark:border-slate-700"
                          />
                        )}
                        {m.mediaUrl && m.mediaType === 'video' && (
                          <video
                            src={m.mediaUrl}
                            controls
                            className="rounded-lg max-h-64 w-full border border-slate-200 dark:border-slate-700"
                          />
                        )}

                        <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                          {plaintext}
                        </p>

                        {translated && (
                          <div className="pt-2 border-t border-white/15 dark:border-slate-700 text-xs space-y-1">
                            <span className="text-amber-300 dark:text-amber-400 font-medium">
                              Translated to {currentUser.preferredLanguage}:
                            </span>
                            <p className="text-slate-200 dark:text-slate-200 leading-relaxed">
                              {translated}
                            </p>
                          </div>
                        )}

                        {showCipher && (
                          <div className="pt-2 border-t border-white/15 dark:border-slate-700 text-xs font-mono break-all opacity-80">
                            AES-GCM Ciphertext: {m.ciphertext}
                            {m.iv ? ` · IV: ${m.iv}` : ''}
                          </div>
                        )}

                        <div className="flex items-center gap-3 pt-1 text-xs opacity-80">
                          <button
                            type="button"
                            onClick={() =>
                              handleTranslateMessage(m.id, plaintext, m.sourceLanguage)
                            }
                            disabled={Boolean(translatingIds[m.id])}
                            className="inline-flex items-center gap-1 hover:underline whitespace-nowrap"
                          >
                            <Languages className="w-3.5 h-3.5" />
                            <span>
                              {translatingIds[m.id]
                                ? 'Translating...'
                                : translated
                                ? 'Re-translate'
                                : `Translate to ${currentUser.preferredLanguage}`}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setInspectCipherIds((prev) => ({
                                ...prev,
                                [m.id]: !prev[m.id],
                              }))
                            }
                            className="inline-flex items-center gap-1 hover:underline whitespace-nowrap"
                          >
                            {showCipher ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            <span>{showCipher ? 'Hide Cipher' : 'Verify E2EE'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Typing Indicator */}
            {Object.keys(typingUsers).length > 0 && (
              <div className="px-5 py-1.5 text-xs text-amber-600 dark:text-amber-400">
                {Object.values(typingUsers)
                  .map((h) => `@${h}`)
                  .join(', ')}{' '}
                typing...
              </div>
            )}

            {/* Composer */}
            <form
              onSubmit={handleSendMessage}
              className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3"
            >
              {errorMsg && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>
              )}
              {pendingMedia && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
                  <span>Attached {pendingMedia.mediaType} ready to send</span>
                  <button
                    type="button"
                    onClick={() => setPendingMedia(null)}
                    className="text-rose-500 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  onChange={handleMediaSelect}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingMedia}
                  aria-label="Attach image or video"
                  className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                >
                  <Paperclip className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  maxLength={VALIDATION_LIMITS.PLAINTEXT_MAX}
                  placeholder={`Write an encrypted message in ${currentUser.preferredLanguage}...`}
                  value={messageText}
                  onChange={(e) => {
                    setMessageText(e.target.value);
                    emitTyping(true);
                    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
                    typingTimeoutRef.current = window.setTimeout(() => emitTyping(false), 1800);
                  }}
                  className="flex-1 px-4 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="submit"
                  disabled={sending || uploadingMedia}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>{sending ? 'Encrypting...' : 'Send'}</span>
                </button>
              </div>
            </form>
          </>
        )}
      </section>

      {/* New Private Channel Modal */}
      {showNewChannel && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateChannel}
            className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">Create Encrypted Channel</h3>
              <button
                type="button"
                onClick={() => setShowNewChannel(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Channel Name
              </label>
              <input
                type="text"
                maxLength={VALIDATION_LIMITS.CHANNEL_NAME_MAX}
                placeholder="e.g., Lagos-Tokyo Design Sync"
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Channel Type
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNewChannelType('direct')}
                  className={`flex-1 py-2 text-xs font-medium rounded-lg border ${
                    newChannelType === 'direct'
                      ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-transparent'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Private Direct
                </button>
                <button
                  type="button"
                  onClick={() => setNewChannelType('group')}
                  className={`flex-1 py-2 text-xs font-medium rounded-lg border ${
                    newChannelType === 'group'
                      ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-transparent'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  Private Group
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Add Verified Members ({selectedMemberIds.length} selected)
              </label>
              <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                {otherVerifiedUsers.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <Users className="w-4 h-4 shrink-0" />
                    <span>No other members joined yet — this will create your Personal Encrypted Vault.</span>
                  </div>
                ) : (
                  otherVerifiedUsers.map((u) => {
                    const checked = selectedMemberIds.includes(u.uid);
                    return (
                      <button
                        key={u.uid}
                        type="button"
                        onClick={() =>
                          setSelectedMemberIds((prev) =>
                            checked ? prev.filter((id) => id !== u.uid) : [...prev, u.uid]
                          )
                        }
                        className="w-full px-3 py-2 flex items-center justify-between text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <div>
                          <p className="font-medium">{u.displayName}</p>
                          <p className="text-slate-500 dark:text-slate-400">
                            @{u.handle} · {u.country}
                          </p>
                        </div>
                        {checked && <Check className="w-4 h-4 text-amber-500" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingChannel}
              className="w-full py-2.5 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {creatingChannel ? 'Creating Channel...' : 'Create Encrypted Channel'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
