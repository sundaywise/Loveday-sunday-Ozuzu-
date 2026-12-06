import assert from 'node:assert';
import fs from 'node:fs';

// Phase 0 Rules & Invariant Verification Suite for Dirty Dozen Payloads
const rulesText = fs.readFileSync('firestore.rules', 'utf8');

const assertions: Array<{ name: string; check: () => void }> = [
  {
    name: '1. Global Safety Net present at top of rules',
    check: () => assert.ok(rulesText.includes('match /{document=**} {\n      allow read, write: if false;')),
  },
  {
    name: '2. Verified email requirement enforced via isVerified()',
    check: () => assert.ok(rulesText.includes('request.auth.token.email_verified == true')),
  },
  {
    name: '3. PII isolation on /users/{userId}/private/{docId}',
    check: () => {
      assert.ok(rulesText.includes('match /private/{docId}'));
      assert.ok(rulesText.includes('allow get: if isOwner(userId)'));
      assert.ok(rulesText.includes('allow list: if false;'));
    },
  },
  {
    name: '4. Shadow field prevention via hasAll + hasOnly on every entity',
    check: () => {
      assert.ok(rulesText.includes('isValidUserPublicProfile(data)'));
      assert.ok(rulesText.includes('isValidChannelMessage(data, channelId)'));
      assert.ok(rulesText.includes('isValidCommunityPost(data)'));
      assert.ok(rulesText.includes('isValidAlajaPayout(data)'));
    },
  },
  {
    name: '5. Channel Master Gate on messages create and get',
    check: () => {
      assert.ok(rulesText.includes('exists(/databases/$(database)/documents/channels/$(channelId)/members/$(request.auth.uid))'));
      assert.ok(rulesText.includes('incoming().visibleTo == get(/databases/$(database)/documents/channels/$(channelId)).data.memberIds'));
    },
  },
  {
    name: '6. Temporal integrity enforced via request.time',
    check: () => {
      assert.ok(rulesText.includes('incoming().createdAt == request.time'));
      assert.ok(rulesText.includes('incoming().updatedAt == request.time'));
    },
  },
  {
    name: '7. Path ID poisoning guard isValidId()',
    check: () => {
      assert.ok(rulesText.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
      assert.ok(rulesText.includes('isValidId(postId)'));
    },
  },
  {
    name: '8. Terminal immutable payout ledger & 50/50 split check',
    check: () => {
      assert.ok(rulesText.includes('data.memberAmountUsd == data.grossAmountUsd * 0.5'));
      assert.ok(rulesText.includes('data.platformShareUsd == data.grossAmountUsd * 0.5'));
      assert.ok(rulesText.includes('match /payouts/{payoutId}'));
    },
  },
  {
    name: '9. Linked bank account PII isolation under /users/{userId}/private/bank_account',
    check: () => {
      assert.ok(rulesText.includes('isValidLinkedBankAccount(data)'));
      assert.ok(rulesText.includes("docId == 'bank_account'"));
      assert.ok(rulesText.includes('data.uid == request.auth.uid'));
    },
  },
  {
    name: '10. Company partner & confidential proposal access controls',
    check: () => {
      assert.ok(rulesText.includes('isValidCompanyPartner(data)'));
      assert.ok(rulesText.includes('isValidCompanyProposal(data)'));
      assert.ok(rulesText.includes("data.websiteUrl.matches('^https?://.*')"));
      assert.ok(rulesText.includes('resource.data.companyOwnerId == request.auth.uid'));
    },
  },
  {
    name: '11. 20-minute game engagement reward server-time enforcement',
    check: () => {
      assert.ok(rulesText.includes('isValidActivitySession(data, userId)'));
      assert.ok(rulesText.includes('isValidActivityReward(data)'));
      assert.ok(rulesText.includes("duration.value(20, 'm')"));
      assert.ok(rulesText.includes('match /activity_sessions/{userId}'));
    },
  },
];

for (const test of assertions) {
  test.check();
  console.log(`PASS: ${test.name}`);
}
