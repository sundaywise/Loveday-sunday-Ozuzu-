import React from 'react';
import { Clock, DollarSign, CheckCircle2, ArrowRight } from 'lucide-react';
import { ACTIVITY_REWARD_CONSTANTS, type ActivitySession } from '../types';

interface ActivityRewardBarProps {
  activeSeconds: number;
  isActiveNow: boolean;
  claiming: boolean;
  readyToClaim: boolean;
  activitySession: ActivitySession | null;
  rewardNotice: string;
  onClaimReward: () => void;
  onOpenEarnings: () => void;
}

function formatTimer(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ActivityRewardBar({
  activeSeconds,
  isActiveNow,
  claiming,
  readyToClaim,
  activitySession,
  rewardNotice,
  onClaimReward,
  onOpenEarnings,
}: ActivityRewardBarProps) {
  const target = ACTIVITY_REWARD_CONSTANTS.TARGET_SECONDS;
  const displaySeconds = Math.min(target, activeSeconds);
  const progress = Math.min(1, Math.max(0.01, displaySeconds / target));

  return (
    <section
      aria-label="20-Minute Game Play Reward"
      className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <Clock className="w-4 h-4 text-amber-500 shrink-0" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-white">
                ALAJA 20-Min Activity Reward
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {formatTimer(displaySeconds)} / 20:00
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {isActiveNow ? 'Counting active time' : 'Paused (interact anywhere to resume)'}
              </span>
            </div>
            <div className="mt-1.5 w-full sm:w-72 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-amber-500 transition-transform duration-300 origin-left"
                style={{ transform: `scaleX(${progress})` }}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
          {rewardNotice ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{rewardNotice}</span>
            </span>
          ) : (
            <span className="text-slate-600 dark:text-slate-300 tabular-nums">
              Reward every 20m: <strong className="font-semibold">$10.00</strong> yours ($20.00 50/50) ·{' '}
              Earned: <strong className="font-mono">${(activitySession?.memberEarnedUsd ?? 0).toFixed(2)}</strong>
            </span>
          )}

          {readyToClaim && (
            <button
              type="button"
              disabled={claiming}
              onClick={onClaimReward}
              className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <DollarSign className="w-3.5 h-3.5" />
              <span>{claiming ? 'Crediting...' : 'Claim $10.00 Reward'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenEarnings}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <span>Payouts</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
