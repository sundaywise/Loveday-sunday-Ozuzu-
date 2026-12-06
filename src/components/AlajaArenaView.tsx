import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { DollarSign, RotateCcw, Award, CheckCircle2, Landmark, AlertCircle, Clock } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { playPayoutChime, playSliceSound } from '../lib/audio';
import { BankAccountPanel } from './BankAccountPanel';
import {
  ACTIVITY_REWARD_CONSTANTS,
  type ActivityReward,
  type ActivitySession,
  type AlajaPayout,
  type AlajaWallet,
  type LinkedBankAccount,
  type UserPublicProfile,
} from '../types';

interface MangoTarget {
  id: number;
  x: number;
  y: number;
  sliced: boolean;
}

interface AlajaArenaViewProps {
  currentUser: UserPublicProfile;
  wallet: AlajaWallet | null;
  bankAccount: LinkedBankAccount | null;
  activitySession: ActivitySession | null;
  activityRewards: ActivityReward[];
  activeSeconds: number;
  onCreateNotification: (params: {
    recipientId: string;
    type: 'tag' | 'message' | 'update' | 'payout';
    title: string;
    body: string;
  }) => Promise<void>;
}

const BATCH_SIZE = 100;
const GROSS_PER_BATCH_USD = 100;
const SPLIT_RATIO = 0.5;

function spawnMangoTargets(): MangoTarget[] {
  return Array.from({ length: 6 }, (_, i) => ({
    id: Date.now() + i + Math.random(),
    x: 10 + ((i * 15) % 78) + Math.floor(Math.random() * 8),
    y: 16 + ((i * 23) % 58) + Math.floor(Math.random() * 10),
    sliced: false,
  }));
}

export function AlajaArenaView({
  currentUser,
  wallet,
  bankAccount,
  activitySession,
  activityRewards,
  activeSeconds,
  onCreateNotification,
}: AlajaArenaViewProps) {
  const [targets, setTargets] = useState<MangoTarget[]>(() => spawnMangoTargets());
  const [localSlicesPending, setLocalSlicesPending] = useState(0);
  const [payouts, setPayouts] = useState<AlajaPayout[]>([]);
  const [processingPayout, setProcessingPayout] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [warningMsg, setWarningMsg] = useState('');
  const [forceOpenBankSignal, setForceOpenBankSignal] = useState(0);

  useEffect(() => {
    const q = query(
      collection(db, 'payouts'),
      where('userId', '==', currentUser.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AlajaPayout, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setPayouts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payouts')
    );
    return () => unsub();
  }, [currentUser.uid]);

  const currentMangoes = (wallet?.mangoesCut ?? 0) + localSlicesPending;
  const completedBatchesFromProgress = Math.floor(currentMangoes / BATCH_SIZE);
  const unredeemedBatches = Math.max(
    0,
    completedBatchesFromProgress - (wallet?.totalBatchesCompleted ?? 0)
  );
  const mangoesIntoCurrentBatch = currentMangoes % BATCH_SIZE;

  const readyMangoMemberUsd = unredeemedBatches * GROSS_PER_BATCH_USD * SPLIT_RATIO;
  const readyActivityMemberUsd = wallet?.availablePayoutUsd ?? 0;
  const totalReadyMemberPayoutUsd = readyMangoMemberUsd + readyActivityMemberUsd;

  const syncSlicesToWallet = async (addedSlices: number) => {
    const totalMangoes = (wallet?.mangoesCut ?? 0) + addedSlices;
    const alreadySettled = wallet?.totalBatchesCompleted ?? 0;

    try {
      const batch = writeBatch(db);
      const walletRef = doc(db, 'wallets', currentUser.uid);
      batch.set(
        walletRef,
        {
          userId: currentUser.uid,
          mangoesCut: totalMangoes,
          totalBatchesCompleted: alreadySettled,
          memberEarningsUsd: wallet?.memberEarningsUsd ?? 0,
          platformShareUsd: wallet?.platformShareUsd ?? 0,
          availablePayoutUsd: wallet?.availablePayoutUsd ?? 0,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await batch.commit();
      setLocalSlicesPending(0);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `wallets/${currentUser.uid}`);
    }
  };

  const handleSliceMango = (targetId: number) => {
    playSliceSound();
    setStatusMsg('');
    setWarningMsg('');
    setTargets((prev) => {
      const updated = prev.map((t) => (t.id === targetId ? { ...t, sliced: true } : t));
      const allSliced = updated.every((t) => t.sliced);
      if (allSliced) {
        setTimeout(() => setTargets(spawnMangoTargets()), 180);
      }
      return updated;
    });

    const nextPending = localSlicesPending + 1;
    if (nextPending >= 5 || (currentMangoes + 1) % BATCH_SIZE === 0) {
      void syncSlicesToWallet(nextPending);
    } else {
      setLocalSlicesPending(nextPending);
    }
  };

  const handleClaimPayout = async () => {
    const totalMangoes = currentMangoes;
    const totalBatches = Math.floor(totalMangoes / BATCH_SIZE);
    const redeemed = wallet?.totalBatchesCompleted ?? 0;
    const batchesToClaim = Math.max(0, totalBatches - redeemed);

    if (totalReadyMemberPayoutUsd < 10) {
      setStatusMsg('');
      setWarningMsg(
        'Cut 100 mangoes ($50.00) or stay active for 20 minutes ($10.00) to unlock your next 50/50 payout.'
      );
      return;
    }

    if (!bankAccount) {
      setStatusMsg('');
      setWarningMsg('Link your bank account below before claiming your 50/50 payout.');
      setForceOpenBankSignal((n) => n + 1);
      return;
    }

    setProcessingPayout(true);
    setStatusMsg('');
    setWarningMsg('');
    const memberAmountUsd = totalReadyMemberPayoutUsd;
    const platformShareUsd = totalReadyMemberPayoutUsd;
    const grossAmountUsd = memberAmountUsd + platformShareUsd;
    const mangoesRedeemed = batchesToClaim * BATCH_SIZE;
    const destinationSummary = `${bankAccount.bankName} ••••${bankAccount.accountLast4} (${bankAccount.currency})`.slice(0, 100);

    try {
      const batch = writeBatch(db);
      const payoutRef = doc(collection(db, 'payouts'));
      const walletRef = doc(db, 'wallets', currentUser.uid);

      batch.set(payoutRef, {
        userId: currentUser.uid,
        grossAmountUsd,
        memberAmountUsd,
        platformShareUsd,
        mangoesRedeemed,
        destinationSummary,
        status: 'completed',
        createdAt: serverTimestamp(),
      });

      batch.set(
        walletRef,
        {
          userId: currentUser.uid,
          mangoesCut: totalMangoes,
          totalBatchesCompleted: totalBatches,
          memberEarningsUsd: (wallet?.memberEarningsUsd ?? 0) + readyMangoMemberUsd,
          platformShareUsd: (wallet?.platformShareUsd ?? 0) + readyMangoMemberUsd,
          availablePayoutUsd: 0,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await batch.commit();
      setLocalSlicesPending(0);
      playPayoutChime();
      setStatusMsg(
        `Payout processed: $${memberAmountUsd.toFixed(2)} routed to ${destinationSummary} & $${platformShareUsd.toFixed(2)} platform 50/50 share settled.`
      );

      void onCreateNotification({
        recipientId: currentUser.uid,
        type: 'payout',
        title: `ALAJA 50/50 Payout Settled ($${memberAmountUsd.toFixed(2)})`,
        body: `Redeemed ${mangoesRedeemed} mangoes + 20m rewards · Routed to ${destinationSummary}.`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'payouts');
    } finally {
      setProcessingPayout(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header & 50/50 Package Summary */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-2">
            <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
              ALAJA Game · 100 Mangoes = $100 Payout · 20 Min Active = $20 Payout (50/50)
            </p>
            <h2 className="font-display text-2xl font-bold tracking-tight">
              ALAJA Mango Cut Arena & Play-to-Earn Dashboard
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Earn two ways on the 50/50 package: cut 100 mangoes for $100.00 ($50.00 yours / $50.00 owner) OR stay active doing anything on ALAJA for 20 minutes for $20.00 ($10.00 credited automatically to your dashboard / $10.00 owner).
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Mangoes / 20m Cycles</p>
              <p className="font-mono text-xl font-bold tabular-nums mt-0.5">
                {currentMangoes} / {activitySession?.rewardsClaimed ?? 0}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Your 50% Earned</p>
              <p className="font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                ${(wallet?.memberEarningsUsd ?? 0).toFixed(2)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Owner 50% Share</p>
              <p className="font-mono text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                ${(wallet?.platformShareUsd ?? 0).toFixed(2)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Ready Payout (50%)</p>
              <p className="font-mono text-xl font-bold tabular-nums mt-0.5">
                ${totalReadyMemberPayoutUsd.toFixed(2)}
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 min-h-[200px]">
          <img
            src="/src/assets/images/feed_mango_harvest_1795816209445.jpg"
            alt="Fresh golden mangoes in wooden harvest crate"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
      </section>

      {/* Interactive Mango Cut Board */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold">Slice Mangoes</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Batch progress: {mangoesIntoCurrentBatch} / 100 mangoes toward next $100.00 batch
              </p>
            </div>
            <div className="flex items-center gap-2">
              {localSlicesPending > 0 && (
                <button
                  type="button"
                  onClick={() => syncSlicesToWallet(localSlicesPending)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Save {localSlicesPending} Slices
                </button>
              )}
              <button
                type="button"
                onClick={() => setTargets(spawnMangoTargets())}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Refresh Board</span>
              </button>
              <button
                type="button"
                onClick={handleClaimPayout}
                disabled={processingPayout || totalReadyMemberPayoutUsd < 10}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-45 whitespace-nowrap"
              >
                <DollarSign className="w-3.5 h-3.5" />
                <span>
                  {processingPayout
                    ? 'Settling...'
                    : totalReadyMemberPayoutUsd >= 10
                    ? `Pay Out $${totalReadyMemberPayoutUsd.toFixed(2)} (50/50)`
                    : 'Cut 100 or Play 20m'}
                </span>
              </button>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-amber-500 transition-transform duration-200 origin-left"
              style={{
                transform: `scaleX(${Math.max(0.02, mangoesIntoCurrentBatch / BATCH_SIZE)})`,
              }}
            />
          </div>

          {statusMsg && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {warningMsg && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{warningMsg}</span>
            </div>
          )}

          {/* Slice Arena Canvas */}
          <div className="relative h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 overflow-hidden select-none">
            {targets.map((target) => (
              <button
                key={target.id}
                type="button"
                disabled={target.sliced}
                onClick={() => handleSliceMango(target.id)}
                style={{ left: `${target.x}%`, top: `${target.y}%` }}
                aria-label="Cut mango"
                className={`absolute -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-xl flex flex-col items-center justify-center transition-all duration-150 ${
                  target.sliced
                    ? 'scale-75 opacity-0 pointer-events-none'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 active:scale-90 cursor-crosshair'
                }`}
              >
                <svg viewBox="0 0 48 48" className="w-9 h-9" aria-hidden="true">
                  <path
                    d="M24 8c8 0 14 7 14 16 0 10-7 17-15 17-7 0-13-6-13-14 0-11 6-19 14-19z"
                    fill="#F59E0B"
                  />
                  <path d="M24 8c3-3 7-3 9-1-3 2-6 3-9 1z" fill="#16A34A" />
                </svg>
                <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Cut
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* 50/50 Payout Ledger */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <Award className="w-4 h-4 text-amber-500" />
            <h3 className="font-display text-base font-semibold">50/50 Payout Ledger</h3>
          </div>

          {payouts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Complete 100 mango cuts or 20 minutes of activity to withdraw to your linked bank account.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-56 overflow-y-auto">
              {payouts.map((p) => (
                <div
                  key={p.id}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span className="tabular-nums">Gross ${p.grossAmountUsd.toFixed(2)}</span>
                    <span className="text-emerald-600 dark:text-emerald-400 capitalize">
                      {p.status}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 tabular-nums">
                    You: ${p.memberAmountUsd.toFixed(2)} · Owner: ${p.platformShareUsd.toFixed(2)}
                  </p>
                  {p.destinationSummary && (
                    <p className="text-slate-600 dark:text-slate-300 flex items-center gap-1 truncate">
                      <Landmark className="w-3 h-3 text-amber-500 shrink-0" />
                      <span className="truncate">{p.destinationSummary}</span>
                    </p>
                  )}
                  <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {p.mangoesRedeemed} mangoes redeemed
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* 20-Minute Activity Rewards History */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Clock className="w-3.5 h-3.5 text-amber-500" />
                <span>20-Minute Activity Rewards</span>
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {Math.floor(activeSeconds / 60)}m/{ACTIVITY_REWARD_CONSTANTS.TARGET_SECONDS / 60}m
              </span>
            </div>

            {activityRewards.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Stay active anywhere on ALAJA for 20 minutes to automatically receive $10.00 ($20.00 50/50 split).
              </p>
            ) : (
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {activityRewards.map((r) => (
                  <div
                    key={r.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">{r.activitySummary}</p>
                      <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                        {r.minutesCompleted}m · Gross ${r.grossAmountUsd.toFixed(2)} (50/50)
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                      +${r.memberAmountUsd.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Linked Payout Bank Account */}
      <BankAccountPanel
        currentUser={currentUser}
        bankAccount={bankAccount}
        forceOpenSignal={forceOpenBankSignal}
      />
    </div>
  );
}
