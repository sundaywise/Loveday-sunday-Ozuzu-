# ALAJA Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants
1. **Verified Auth Mandate**: Every write requires `request.auth != null && request.auth.token.email_verified == true`.
2. **PII Isolation**: User emails, MFA secrets, and privacy settings live strictly inside `/users/{userId}/private/{docId}` and are readable/writable only by `request.auth.uid == userId`.
3. **Channel Master Gate**: A message in `/channels/{channelId}/messages/{messageId}` cannot be created unless the sender exists in `/channels/{channelId}/members/{request.auth.uid}` and `visibleTo` matches the parent channel's `memberIds`.
4. **Immutable Authorship & Timestamps**: `createdAt` must equal `request.time` on creation and never change on update. `authorId`, `senderId`, `ownerId`, and `userId` must strictly match `request.auth.uid`.
5. **Bounded Arrays & Strings**: All strings and arrays enforce strict size bounds (`memberIds.size() <= 25`, `interests.size() <= 10`, `taggedHandles.size() <= 10`).
6. **Wallet & Payout Integrity**: A user can only read/write their own `/wallets/{userId}` and create `/payouts/{payoutId}` with `memberAmountUsd == grossAmountUsd * 0.5` and `platformShareUsd == grossAmountUsd * 0.5` matching the 50/50 package invariant.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Profile**: Creating `/users/u1` with an extra `isAdmin: true` ghost key -> DENIED by `hasOnly`.
2. **Identity Spoofing on Post**: Creating `/posts/p1` with `authorId: "victim_uid"` while authenticated as `"attacker_uid"` -> DENIED by `incoming().authorId == request.auth.uid`.
3. **Unverified Email Bypass**: Attempting any write with `email_verified: false` -> DENIED by `request.auth.token.email_verified == true`.
4. **Cross-User PII Read**: Authenticated user `"u2"` attempting `get(/users/u1/private/security)` -> DENIED by owner-only gate.
5. **Channel Message Injection Without Membership**: User `"outsider"` creating `/channels/c1/messages/m1` -> DENIED by `exists(.../members/outsider)`.
6. **Timestamp Backdating**: Creating a message with `createdAt` set to a client-chosen past timestamp instead of `request.time` -> DENIED by `incoming().createdAt == request.time`.
7. **ID Poisoning**: Creating `/posts/<1500_char_garbage_id>` -> DENIED by `isValidId(postId)`.
8. **Post Author Hijack on Update**: Modifying `authorId` or `createdAt` on an existing `/posts/p1` -> DENIED by `affectedKeys().hasOnly(...)` and immutable checks.
9. **Terminal Payout Mutation**: Updating an already `'completed'` `/payouts/pay1` document -> DENIED (payouts are immutable once created).
10. **Payout Split Tampering**: Creating a payout where `memberAmountUsd` exceeds 50% of `grossAmountUsd` -> DENIED by `incoming().memberAmountUsd == incoming().grossAmountUsd * 0.5`.
11. **Blanket List Query Scraping**: Listing `/notifications` without scoping to `recipientId == request.auth.uid` -> DENIED by `resource.data.recipientId == request.auth.uid`.
12. **Comment Counter Desync**: Creating `/posts/p1/comments/c1` without referencing an existing parent post -> DENIED by `exists(/databases/$(database)/documents/posts/$(postId))`.
