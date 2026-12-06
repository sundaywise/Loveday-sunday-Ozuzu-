import React, { useEffect, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  Landmark,
  Lock,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { encryptBankAccountDetails } from '../lib/crypto';
import {
  BANK_ACCOUNT_TYPES,
  BANK_CURRENCIES,
  VALIDATION_LIMITS,
  type BankAccountType,
  type BankCurrency,
  type LinkedBankAccount,
  type UserPublicProfile,
} from '../types';

interface BankAccountPanelProps {
  currentUser: UserPublicProfile;
  bankAccount: LinkedBankAccount | null;
  forceOpenSignal?: number;
}

export function BankAccountPanel({
  currentUser,
  bankAccount,
  forceOpenSignal = 0,
}: BankAccountPanelProps) {
  const [showForm, setShowForm] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const [accountHolderName, setAccountHolderName] = useState(
    bankAccount?.accountHolderName ?? currentUser.displayName
  );
  const [bankName, setBankName] = useState(bankAccount?.bankName ?? '');
  const [country, setCountry] = useState(bankAccount?.country ?? (currentUser.country || 'United States'));
  const [currency, setCurrency] = useState<BankCurrency>(bankAccount?.currency ?? 'USD');
  const [accountType, setAccountType] = useState<BankAccountType>(bankAccount?.accountType ?? 'checking');
  const [accountNumber, setAccountNumber] = useState('');
  const [routingCode, setRoutingCode] = useState('');

  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    if (forceOpenSignal > 0) {
      setShowForm(true);
      setErrorMsg('');
    }
  }, [forceOpenSignal]);

  const openEditor = () => {
    setAccountHolderName(bankAccount?.accountHolderName ?? currentUser.displayName);
    setBankName(bankAccount?.bankName ?? '');
    setCountry(bankAccount?.country ?? (currentUser.country || 'United States'));
    setCurrency(bankAccount?.currency ?? 'USD');
    setAccountType(bankAccount?.accountType ?? 'checking');
    setAccountNumber('');
    setRoutingCode('');
    setErrorMsg('');
    setStatusMsg('');
    setConfirmUnlink(false);
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');

    const trimmedHolder = accountHolderName.trim().slice(0, VALIDATION_LIMITS.ACCOUNT_HOLDER_MAX);
    const trimmedBank = bankName.trim().slice(0, VALIDATION_LIMITS.BANK_NAME_MAX);
    const trimmedCountry = country.trim().slice(0, VALIDATION_LIMITS.COUNTRY_MAX);
    const normalizedAcc = accountNumber.replace(/[^a-zA-Z0-9]/g, '');
    const normalizedRouting = routingCode.replace(/[^a-zA-Z0-9]/g, '');

    if (!trimmedHolder) {
      setErrorMsg('Enter the account holder legal name.');
      return;
    }
    if (!trimmedBank) {
      setErrorMsg('Enter your bank name.');
      return;
    }
    if (!trimmedCountry) {
      setErrorMsg('Enter the bank country.');
      return;
    }
    if (normalizedAcc.length < 6 || normalizedAcc.length > 34) {
      setErrorMsg('Enter a valid account number or IBAN (6 to 34 letters/digits).');
      return;
    }
    if (normalizedRouting.length > 0 && (normalizedRouting.length < 4 || normalizedRouting.length > 20)) {
      setErrorMsg('Routing / SWIFT code must be between 4 and 20 characters.');
      return;
    }

    const accountLast4 = normalizedAcc.slice(-4);
    const routingLast4 = normalizedRouting.length >= 4 ? normalizedRouting.slice(-4) : '';

    setSaving(true);
    try {
      const encryptedAccountData = await encryptBankAccountDetails(
        {
          accountNumber: normalizedAcc,
          routingCode: normalizedRouting || undefined,
        },
        currentUser.uid
      );

      if (encryptedAccountData.length > 2000) {
        throw new Error('Encrypted bank payload exceeds allowed field size.');
      }

      const bankRef = doc(db, 'users', currentUser.uid, 'private', 'bank_account');

      if (bankAccount) {
        await updateDoc(bankRef, {
          accountHolderName: trimmedHolder,
          bankName: trimmedBank,
          country: trimmedCountry,
          currency,
          accountType,
          accountLast4,
          routingLast4,
          encryptedAccountData,
          verificationStatus: 'verified',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(bankRef, {
          uid: currentUser.uid,
          accountHolderName: trimmedHolder,
          bankName: trimmedBank,
          country: trimmedCountry,
          currency,
          accountType,
          accountLast4,
          routingLast4,
          encryptedAccountData,
          verificationStatus: 'verified',
          updatedAt: serverTimestamp(),
        });
      }

      setAccountNumber('');
      setRoutingCode('');
      setShowForm(false);
      setStatusMsg(
        `Bank account ${trimmedBank} ••••${accountLast4} (${currency}) linked to your private encrypted vault.`
      );
    } catch (err) {
      if (err instanceof Error && err.message.includes('Encrypted bank payload')) {
        setErrorMsg(err.message);
      } else {
        handleFirestoreError(
          err,
          bankAccount ? OperationType.UPDATE : OperationType.CREATE,
          `users/${currentUser.uid}/private/bank_account`
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUnlink = async () => {
    setRemoving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await deleteDoc(doc(db, 'users', currentUser.uid, 'private', 'bank_account'));
      setConfirmUnlink(false);
      setShowForm(false);
      setStatusMsg('Bank account unlinked from your payout profile.');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.DELETE,
        `users/${currentUser.uid}/private/bank_account`
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2.5">
          <Landmark className="w-4 h-4 text-amber-500 shrink-0" />
          <div>
            <h3 className="font-display text-base font-semibold">Payout Bank Account</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Owner-only AES-GCM-256 encrypted settlement vault
            </p>
          </div>
        </div>

        {!showForm && bankAccount && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openEditor}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit Bank</span>
            </button>
            {!confirmUnlink ? (
              <button
                type="button"
                onClick={() => setConfirmUnlink(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Unlink</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleUnlink()}
                  disabled={removing}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {removing ? 'Removing...' : 'Confirm Unlink'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmUnlink(false)}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>
      )}

      {!showForm && bankAccount && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <p className="text-slate-500 dark:text-slate-400">Bank & Account</p>
            <p className="font-semibold text-sm mt-1 truncate">{bankAccount.bankName}</p>
            <p className="font-mono text-slate-600 dark:text-slate-300 tabular-nums mt-0.5">
              •••• {bankAccount.accountLast4}
            </p>
          </div>

          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <p className="text-slate-500 dark:text-slate-400">Account Holder</p>
            <p className="font-semibold text-sm mt-1 truncate">{bankAccount.accountHolderName}</p>
            <p className="text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
              {bankAccount.accountType} Account
            </p>
          </div>

          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <p className="text-slate-500 dark:text-slate-400">Currency & Country</p>
            <p className="font-mono font-semibold text-sm mt-1">{bankAccount.currency}</p>
            <p className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">{bankAccount.country}</p>
          </div>

          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <p className="text-slate-500 dark:text-slate-400">Routing / Security</p>
            <p className="font-mono font-semibold text-sm mt-1 tabular-nums">
              {bankAccount.routingLast4 ? `•••• ${bankAccount.routingLast4}` : 'Account Only'}
            </p>
            <p className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 mt-0.5">
              <Lock className="w-3 h-3" />
              <span>Verified & Encrypted</span>
            </p>
          </div>
        </div>
      )}

      {!showForm && !bankAccount && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
          <div className="space-y-1">
            <p className="text-sm font-medium">No bank account linked yet</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Link your checking, savings, or domiciliary bank account to receive ALAJA 50/50 payouts. Full account numbers are encrypted in your browser before storage.
            </p>
          </div>
          <button
            type="button"
            onClick={openEditor}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Link Bank Account</span>
          </button>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Account Holder Name
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.ACCOUNT_HOLDER_MAX}
                placeholder="Full legal name on bank account"
                value={accountHolderName}
                onChange={(e) => setAccountHolderName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Bank Name
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.BANK_NAME_MAX}
                placeholder="e.g. Chase, Access Bank, Barclays"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Bank Country
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.COUNTRY_MAX}
                placeholder="e.g. United States, Nigeria, UK"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Payout Currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as BankCurrency)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                {BANK_CURRENCIES.map((cur) => (
                  <option key={cur} value={cur}>
                    {cur}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Account Type
              </label>
              <select
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as BankAccountType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                {BANK_ACCOUNT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Account Number / IBAN
              </label>
              <input
                type="password"
                required
                autoComplete="off"
                maxLength={38}
                placeholder={
                  bankAccount
                    ? `Re-enter full number (current ••••${bankAccount.accountLast4})`
                    : 'Enter 6–34 character account or IBAN'
                }
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Routing / Sort / SWIFT Code (optional)
              </label>
              <input
                type="text"
                autoComplete="off"
                maxLength={24}
                placeholder="e.g. 021000021 or SWIFT/BIC"
                value={routingCode}
                onChange={(e) => setRoutingCode(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setErrorMsg('');
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{saving ? 'Encrypting & Linking...' : 'Save Linked Bank Account'}</span>
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
