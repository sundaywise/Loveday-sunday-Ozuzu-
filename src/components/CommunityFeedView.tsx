import React, { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Image as ImageIcon,
  Video,
  Heart,
  MessageCircle,
  Languages,
  Send,
  AtSign,
  Bell,
  Sparkles,
  Search,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { translateText, uploadMediaFile } from '../lib/api';
import {
  VALIDATION_LIMITS,
  type CommunityPost,
  type PostComment,
  type UserPublicProfile,
} from '../types';

interface CommunityFeedViewProps {
  currentUser: UserPublicProfile;
  verifiedUsers: UserPublicProfile[];
  ws: WebSocket | null;
  onCreateNotification: (params: {
    recipientId: string;
    type: 'tag' | 'message' | 'update' | 'payout';
    title: string;
    body: string;
  }) => Promise<void>;
}

export function CommunityFeedView({
  currentUser,
  verifiedUsers,
  ws,
  onCreateNotification,
}: CommunityFeedViewProps) {
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [filter, setFilter] = useState<'all' | 'update' | 'notification' | 'media'>('all');
  const [category, setCategory] = useState<'update' | 'notification' | 'media'>('update');
  const [content, setContent] = useState('');
  const [media, setMedia] = useState<{ url: string; mediaType: 'image' | 'video' } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [expandedPostId, setExpandedPostId] = useState<string>('');
  const [commentsByPost, setCommentsByPost] = useState<Record<string, PostComment[]>>({});
  const [commentInput, setCommentInput] = useState('');
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [submittingComment, setSubmittingComment] = useState(false);

  const [translatedPosts, setTranslatedPosts] = useState<Record<string, string>>({});
  const [translatingPostId, setTranslatingPostId] = useState<string>('');
  const [likedPostIds, setLikedPostIds] = useState<Record<string, boolean>>({});
  const [memberSearch, setMemberSearch] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = query(
      collection(db, 'posts'),
      where('category', 'in', ['update', 'notification', 'media'])
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CommunityPost, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setPosts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'posts')
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!expandedPostId) return;
    const q = query(
      collection(db, 'posts', expandedPostId, 'comments'),
      where('postId', '==', expandedPostId)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PostComment, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return ta - tb;
          });
        setCommentsByPost((prev) => ({ ...prev, [expandedPostId]: list }));
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `posts/${expandedPostId}/comments`)
    );
    return () => unsub();
  }, [expandedPostId]);

  const handleUploadMedia = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setUploading(true);
    try {
      const res = await uploadMediaFile(file);
      if (res.mediaType === 'audio') {
        throw new Error('Select an image or video file for community posts.');
      }
      setMedia({ url: res.url, mediaType: res.mediaType });
      setCategory('media');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Media upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) return;
    setPosting(true);
    setErrorMsg('');

    try {
      const batch = writeBatch(db);
      const postRef = doc(collection(db, 'posts'));
      batch.set(postRef, {
        authorId: currentUser.uid,
        authorName: currentUser.displayName,
        authorHandle: currentUser.handle,
        authorAvatar: currentUser.avatarUrl ?? '',
        authorCountry: currentUser.country,
        category,
        content: trimmed.slice(0, VALIDATION_LIMITS.POST_CONTENT_MAX),
        mediaUrl: media?.url ?? '',
        mediaType: media?.mediaType ?? 'none',
        sourceLanguage: currentUser.preferredLanguage,
        commentsCount: 0,
        likesCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      if (category === 'notification') {
        for (const member of verifiedUsers) {
          if (member.uid !== currentUser.uid) {
            void onCreateNotification({
              recipientId: member.uid,
              type: 'update',
              title: `Update from @${currentUser.handle}`,
              body: trimmed.slice(0, 120),
            });
          }
        }
      }

      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'feed:post', postId: postRef.id }));
      }

      setContent('');
      setMedia(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'posts');
    } finally {
      setPosting(false);
    }
  };

  const handleToggleLike = async (post: CommunityPost) => {
    const likeRef = doc(db, 'posts', post.id, 'likes', currentUser.uid);
    const postRef = doc(db, 'posts', post.id);
    try {
      const existingLike = await getDoc(likeRef);
      const batch = writeBatch(db);
      if (existingLike.exists()) {
        batch.delete(likeRef);
        batch.update(postRef, {
          likesCount: Math.max(0, post.likesCount - 1),
          updatedAt: serverTimestamp(),
        });
        setLikedPostIds((prev) => ({ ...prev, [post.id]: false }));
      } else {
        batch.set(likeRef, {
          userId: currentUser.uid,
          createdAt: serverTimestamp(),
        });
        batch.update(postRef, {
          likesCount: post.likesCount + 1,
          updatedAt: serverTimestamp(),
        });
        setLikedPostIds((prev) => ({ ...prev, [post.id]: true }));
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `posts/${post.id}`);
    }
  };

  const handleAddComment = async (e: React.FormEvent, post: CommunityPost) => {
    e.preventDefault();
    const trimmed = commentInput.trim();
    if (!trimmed) return;

    const handleMatches = Array.from(trimmed.matchAll(/@([a-zA-Z0-9_]{2,30})/g))
      .map((m) => m[1])
      .slice(0, VALIDATION_LIMITS.TAGGED_HANDLES_MAX);

    const uniqueHandles = Array.from(new Set(handleMatches));
    setSubmittingComment(true);
    try {
      const batch = writeBatch(db);
      const commentRef = doc(collection(db, 'posts', post.id, 'comments'));
      const postRef = doc(db, 'posts', post.id);

      batch.set(commentRef, {
        postId: post.id,
        authorId: currentUser.uid,
        authorName: currentUser.displayName,
        authorHandle: currentUser.handle,
        content: trimmed.slice(0, VALIDATION_LIMITS.COMMENT_CONTENT_MAX),
        taggedHandles: uniqueHandles,
        createdAt: serverTimestamp(),
      });

      batch.update(postRef, {
        commentsCount: post.commentsCount + 1,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      // Send notifications to tagged friends
      for (const taggedHandle of uniqueHandles) {
        const friend = verifiedUsers.find(
          (u) => u.handle.toLowerCase() === taggedHandle.toLowerCase()
        );
        if (friend && friend.uid !== currentUser.uid) {
          void onCreateNotification({
            recipientId: friend.uid,
            type: 'tag',
            title: `@${currentUser.handle} tagged you in a comment`,
            body: trimmed.slice(0, 140),
          });
        }
      }

      setCommentInput('');
      setShowTagPicker(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `posts/${post.id}/comments`);
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleTranslatePost = async (post: CommunityPost) => {
    setTranslatingPostId(post.id);
    try {
      const res = await translateText({
        text: post.content,
        targetLanguage: currentUser.preferredLanguage,
        sourceLanguage: post.sourceLanguage,
      });
      setTranslatedPosts((prev) => ({ ...prev, [post.id]: res.translatedText }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Post translation failed.');
    } finally {
      setTranslatingPostId('');
    }
  };

  const visiblePosts =
    filter === 'all' ? posts : posts.filter((p) => p.category === filter);

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8">
      {/* Main Feed Column */}
      <div className="lg:col-span-8 space-y-6">
        {/* Composer */}
        <form
          onSubmit={handlePublishPost}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold">
              Publish Update, Media, or Notification
            </h2>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {(['update', 'notification', 'media'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                    category === cat
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={3}
            maxLength={VALIDATION_LIMITS.POST_CONTENT_MAX}
            placeholder="Share an update, broadcast a notification, or post photos & videos with verified members..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500 resize-none"
          />

          {media && (
            <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
              {media.mediaType === 'image' ? (
                <img
                  src={media.url}
                  alt="Upload preview"
                  referrerPolicy="no-referrer"
                  className="max-h-64 w-full object-cover"
                />
              ) : (
                <video src={media.url} controls className="max-h-64 w-full" />
              )}
              <button
                type="button"
                onClick={() => setMedia(null)}
                className="absolute top-2 right-2 px-2.5 py-1 text-xs font-medium rounded bg-slate-900/80 text-white hover:bg-slate-900"
              >
                Remove
              </button>
            </div>
          )}

          {errorMsg && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                onChange={handleUploadMedia}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{uploading ? 'Uploading...' : 'Photo / Video'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMedia({
                    url: '/src/assets/images/feed_studio_collaboration_1795816209462.jpg',
                    mediaType: 'image',
                  });
                  setCategory('media');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Attach Studio Photo</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={posting || uploading || !content.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 transition-opacity disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{posting ? 'Publishing...' : 'Publish to Community'}</span>
            </button>
          </div>
        </form>

        {/* Filter Controls */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(['all', 'update', 'notification', 'media'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  filter === tab
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab === 'all' ? 'All Posts' : `${tab}s`}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {visiblePosts.length} post{visiblePosts.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Feed Stream */}
        <div className="space-y-4">
          {visiblePosts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
              <Video className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-sm font-medium">No community posts in this view yet</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Publish an update, photo, or video above to start the conversation.
              </p>
            </div>
          ) : (
            visiblePosts.map((post) => {
              const comments = commentsByPost[post.id] ?? [];
              const isExpanded = expandedPostId === post.id;
              const translated = translatedPosts[post.id];

              return (
                <article
                  key={post.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
                >
                  {/* Clean unboxed metadata header */}
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      {post.authorAvatar ? (
                        <img
                          src={post.authorAvatar}
                          alt={post.authorName}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-sm font-semibold shrink-0">
                          {post.authorName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{post.authorName}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          @{post.authorHandle} · {post.authorCountry} · {post.category} ·{' '}
                          {post.sourceLanguage}
                        </p>
                      </div>
                    </div>

                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {post.createdAt?.toDate
                        ? post.createdAt.toDate().toLocaleDateString()
                        : 'Just now'}
                    </span>
                  </div>

                  {post.category === 'notification' && (
                    <div className="flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-400">
                      <Bell className="w-3.5 h-3.5" />
                      <span>Network Notification Broadcast</span>
                    </div>
                  )}

                  <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                    {post.content}
                  </p>

                  {translated && (
                    <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                      <span className="font-medium text-amber-600 dark:text-amber-400">
                        Translated to {currentUser.preferredLanguage}:
                      </span>
                      <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                        {translated}
                      </p>
                    </div>
                  )}

                  {post.mediaUrl && post.mediaType === 'image' && (
                    <img
                      src={post.mediaUrl}
                      alt="Community post attachment"
                      referrerPolicy="no-referrer"
                      className="w-full max-h-96 object-cover rounded-lg border border-slate-200 dark:border-slate-800"
                    />
                  )}
                  {post.mediaUrl && post.mediaType === 'video' && (
                    <video
                      src={post.mediaUrl}
                      controls
                      className="w-full max-h-96 rounded-lg border border-slate-200 dark:border-slate-800"
                    />
                  )}

                  {/* Actions Row */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-400">
                    <button
                      type="button"
                      onClick={() => handleToggleLike(post)}
                      className={`inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors ${
                        likedPostIds[post.id] ? 'text-amber-600 dark:text-amber-400 font-medium' : ''
                      }`}
                    >
                      <Heart className="w-4 h-4" />
                      <span className="tabular-nums">{post.likesCount} Likes</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPostId(isExpanded ? '' : post.id)
                      }
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span className="tabular-nums">{post.commentsCount} Comments · Tag Friends</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleTranslatePost(post)}
                      disabled={translatingPostId === post.id}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors"
                    >
                      <Languages className="w-4 h-4" />
                      <span>
                        {translatingPostId === post.id
                          ? 'Translating...'
                          : `Translate to ${currentUser.preferredLanguage}`}
                      </span>
                    </button>
                  </div>

                  {/* Comments & Friend Tagging Section */}
                  {isExpanded && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="space-y-2.5">
                        {comments.length === 0 ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            No comments yet. Mention @handle to tag a friend.
                          </p>
                        ) : (
                          comments.map((c) => (
                            <div
                              key={c.id}
                              className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {c.authorName} (@{c.authorHandle})
                                </span>
                                {c.taggedHandles.length > 0 && (
                                  <span className="text-amber-600 dark:text-amber-400">
                                    Tagged: {c.taggedHandles.map((h) => `@${h}`).join(', ')}
                                  </span>
                                )}
                              </div>
                              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                                {c.content}
                              </p>
                            </div>
                          ))
                        )}
                      </div>

                      <form onSubmit={(e) => handleAddComment(e, post)} className="space-y-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowTagPicker((v) => !v)}
                            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                          >
                            <AtSign className="w-3.5 h-3.5" />
                            <span>Tag Friend</span>
                          </button>
                          <input
                            type="text"
                            maxLength={VALIDATION_LIMITS.COMMENT_CONTENT_MAX}
                            placeholder="Write a comment (use @handle to tag friends)..."
                            value={commentInput}
                            onChange={(e) => setCommentInput(e.target.value)}
                            className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                          />
                          <button
                            type="submit"
                            disabled={submittingComment || !commentInput.trim()}
                            className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                          >
                            Reply
                          </button>
                        </div>

                        {showTagPicker && (
                          <div className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap gap-1.5">
                            {verifiedUsers.map((u) => (
                              <button
                                key={u.uid}
                                type="button"
                                onClick={() => {
                                  setCommentInput((prev) =>
                                    prev ? `${prev} @${u.handle} ` : `@${u.handle} `
                                  );
                                  setShowTagPicker(false);
                                }}
                                className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800"
                              >
                                @{u.handle} ({u.displayName})
                              </button>
                            ))}
                          </div>
                        )}
                      </form>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* Right Community Spotlight & Directory Column */}
      <aside className="lg:col-span-4 space-y-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <img
            src={currentUser.coverUrl || '/src/assets/images/feed_studio_collaboration_1795816209462.jpg'}
            alt="ALAJA community cover"
            referrerPolicy="no-referrer"
            className="w-full h-44 object-cover"
          />
          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold">Verified Community Directory</h3>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {
                  verifiedUsers.filter((member) => {
                    const q = memberSearch.trim().toLowerCase();
                    if (!q) return true;
                    const matchesName = member.displayName.toLowerCase().includes(q);
                    const matchesInterest = (member.interests ?? []).some((interest) =>
                      interest.toLowerCase().includes(q)
                    );
                    return matchesName || matchesInterest;
                  }).length
                }
                /{verifiedUsers.length}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Every member in this directory has completed email verification and MFA protection. Tag friends with @handle in comments.
            </p>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search by name or interest..."
                aria-label="Search verified members by display name or interests"
                className="w-full pl-8 pr-8 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              {memberSearch && (
                <button
                  type="button"
                  onClick={() => setMemberSearch('')}
                  aria-label="Clear member search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {(() => {
              const q = memberSearch.trim().toLowerCase();
              const filteredMembers = verifiedUsers.filter((member) => {
                if (!q) return true;
                const matchesName = member.displayName.toLowerCase().includes(q);
                const matchesInterest = (member.interests ?? []).some((interest) =>
                  interest.toLowerCase().includes(q)
                );
                return matchesName || matchesInterest;
              });

              if (filteredMembers.length === 0) {
                return (
                  <div className="px-5 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No verified members match "{memberSearch.trim()}".
                  </div>
                );
              }

              return filteredMembers.map((member) => (
                <div key={member.uid} className="px-5 py-3 flex items-start gap-3">
                  {member.avatarUrl ? (
                    <img
                      src={member.avatarUrl}
                      alt={member.displayName}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-lg object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-xs font-semibold shrink-0">
                      {member.displayName.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{member.displayName}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      @{member.handle} · {member.country} · {member.preferredLanguage}
                    </p>
                    {member.interests && member.interests.length > 0 && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        Interests: {member.interests.join(', ')}
                      </p>
                    )}
                  </div>
                </div>
              ));
            })()}
          </div>
        </div>
      </aside>
    </div>
  );
}
