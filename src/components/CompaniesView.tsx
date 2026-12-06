import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ExternalLink,
  Handshake,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  COMPANY_INDUSTRIES,
  COMPANY_PARTNERSHIP_MODELS,
  PROPOSAL_REVENUE_PACKAGES,
  type CompanyIndustry,
  type CompanyPartner,
  type CompanyPartnershipModel,
  type CompanyProposal,
  type ProposalRevenuePackage,
  type UserPublicProfile,
} from '../types';

interface CompaniesViewProps {
  currentUser: UserPublicProfile;
  onMessagePartner: (partnerUid: string, companyName: string) => Promise<void>;
  onCreateNotification: (params: {
    recipientId: string;
    type: 'tag' | 'message' | 'update' | 'payout';
    title: string;
    body: string;
  }) => Promise<void>;
}

function sanitizeHttpUrl(raw?: string): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function CompaniesView({
  currentUser,
  onMessagePartner,
  onCreateNotification,
}: CompaniesViewProps) {
  const [companies, setCompanies] = useState<CompanyPartner[]>([]);
  const [loadingCompanies, setLoadingCompanies] = useState(true);

  const [incomingProposals, setIncomingProposals] = useState<CompanyProposal[]>([]);
  const [outgoingProposals, setOutgoingProposals] = useState<CompanyProposal[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIndustry, setSelectedIndustry] = useState<string>('All');
  const [proposalTab, setProposalTab] = useState<'incoming' | 'outgoing'>('incoming');

  // Register / Edit company state
  const [showCompanyForm, setShowCompanyForm] = useState(false);
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [industry, setIndustry] = useState<CompanyIndustry>('Technology');
  const [country, setCountry] = useState(currentUser.country || 'United States');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [partnershipModel, setPartnershipModel] =
    useState<CompanyPartnershipModel>('50/50 Revenue Share');
  const [description, setDescription] = useState('');
  const [openToAllCompanies, setOpenToAllCompanies] = useState(true);
  const [savingCompany, setSavingCompany] = useState(false);

  // Confirm delete state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Collaboration Proposal drawer state
  const [targetCompany, setTargetCompany] = useState<CompanyPartner | null>(null);
  const [proposingCompanyName, setProposingCompanyName] = useState('');
  const [collaborationScope, setCollaborationScope] = useState('');
  const [revenuePackage, setRevenuePackage] =
    useState<ProposalRevenuePackage>('50/50 Split Package');
  const [proposalMessage, setProposalMessage] = useState('');
  const [submittingProposal, setSubmittingProposal] = useState(false);

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Load registered partner companies
  useEffect(() => {
    const q = query(
      collection(db, 'companies'),
      where('status', 'in', ['active', 'paused'])
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CompanyPartner, 'id'>) }))
          .sort((a, b) => {
            const ta = a.updatedAt?.toMillis?.() ?? 0;
            const tb = b.updatedAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setCompanies(list);
        setLoadingCompanies(false);
      },
      (err) => {
        setLoadingCompanies(false);
        handleFirestoreError(err, OperationType.LIST, 'companies');
      }
    );
    return () => unsub();
  }, []);

  // Load incoming partnership proposals for companies owned by current user
  useEffect(() => {
    const q = query(
      collection(db, 'company_proposals'),
      where('companyOwnerId', '==', currentUser.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CompanyProposal, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setIncomingProposals(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'company_proposals')
    );
    return () => unsub();
  }, [currentUser.uid]);

  // Load outgoing partnership proposals sent by current user
  useEffect(() => {
    const q = query(
      collection(db, 'company_proposals'),
      where('senderId', '==', currentUser.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CompanyProposal, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setOutgoingProposals(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'company_proposals')
    );
    return () => unsub();
  }, [currentUser.uid]);

  const filteredCompanies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return companies.filter((c) => {
      if (selectedIndustry !== 'All' && c.industry !== selectedIndustry) {
        return false;
      }
      if (!q) return true;
      return (
        c.companyName.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.country.toLowerCase().includes(q) ||
        c.partnershipModel.toLowerCase().includes(q) ||
        c.ownerHandle.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [companies, searchQuery, selectedIndustry]);

  const myCompanies = useMemo(
    () => companies.filter((c) => c.ownerId === currentUser.uid),
    [companies, currentUser.uid]
  );

  const openNewCompanyForm = () => {
    setEditingCompanyId(null);
    setCompanyName('');
    setIndustry('Technology');
    setCountry(currentUser.country || 'United States');
    setWebsiteUrl('');
    setPartnershipModel('50/50 Revenue Share');
    setDescription('');
    setOpenToAllCompanies(true);
    setErrorMsg('');
    setStatusMsg('');
    setShowCompanyForm(true);
  };

  const openEditCompanyForm = (c: CompanyPartner) => {
    setEditingCompanyId(c.id);
    setCompanyName(c.companyName);
    setIndustry(c.industry);
    setCountry(c.country);
    setWebsiteUrl(c.websiteUrl ?? '');
    setPartnershipModel(c.partnershipModel);
    setDescription(c.description);
    setOpenToAllCompanies(c.openToAllCompanies);
    setErrorMsg('');
    setStatusMsg('');
    setShowCompanyForm(true);
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');

    const trimmedName = companyName.trim().slice(0, 80);
    const trimmedCountry = country.trim().slice(0, 60);
    const trimmedDesc = description.trim().slice(0, 600);
    const trimmedUrl = websiteUrl.trim().slice(0, 250);

    if (!trimmedName) {
      setErrorMsg('Enter your company name.');
      return;
    }
    if (!trimmedCountry) {
      setErrorMsg('Enter your company country or region.');
      return;
    }
    if (!trimmedDesc) {
      setErrorMsg('Describe how companies can work with your organization.');
      return;
    }
    if (trimmedUrl) {
      const safeUrl = sanitizeHttpUrl(trimmedUrl);
      if (!safeUrl) {
        setErrorMsg('Website URL must begin with https:// or http://.');
        return;
      }
    }

    setSavingCompany(true);
    try {
      if (editingCompanyId) {
        const existing = companies.find((c) => c.id === editingCompanyId);
        await updateDoc(doc(db, 'companies', editingCompanyId), {
          companyName: trimmedName,
          industry,
          country: trimmedCountry,
          websiteUrl: trimmedUrl ? sanitizeHttpUrl(trimmedUrl) ?? '' : '',
          partnershipModel,
          description: trimmedDesc,
          openToAllCompanies,
          status: existing?.status ?? 'active',
          updatedAt: serverTimestamp(),
        });
        setStatusMsg(`Updated partner profile for ${trimmedName}.`);
      } else {
        const batch = writeBatch(db);
        const ref = doc(collection(db, 'companies'));
        batch.set(ref, {
          ownerId: currentUser.uid,
          ownerHandle: currentUser.handle,
          companyName: trimmedName,
          industry,
          country: trimmedCountry,
          websiteUrl: trimmedUrl ? sanitizeHttpUrl(trimmedUrl) ?? '' : '',
          partnershipModel,
          description: trimmedDesc,
          openToAllCompanies,
          collaboratorsCount: 0,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        setStatusMsg(`${trimmedName} is now listed and open to collaborate with companies on ALAJA.`);
      }
      setShowCompanyForm(false);
      setEditingCompanyId(null);
    } catch (err) {
      handleFirestoreError(
        err,
        editingCompanyId ? OperationType.UPDATE : OperationType.CREATE,
        editingCompanyId ? `companies/${editingCompanyId}` : 'companies'
      );
    } finally {
      setSavingCompany(false);
    }
  };

  const handleToggleCompanyStatus = async (c: CompanyPartner) => {
    const nextStatus = c.status === 'active' ? 'paused' : 'active';
    try {
      await updateDoc(doc(db, 'companies', c.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `companies/${c.id}`);
    }
  };

  const handleDeleteCompany = async (companyId: string) => {
    try {
      await deleteDoc(doc(db, 'companies', companyId));
      setConfirmDeleteId(null);
      setStatusMsg('Company listing removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `companies/${companyId}`);
    }
  };

  const openProposalForm = (company: CompanyPartner) => {
    setTargetCompany(company);
    setProposingCompanyName(myCompanies[0]?.companyName ?? `${currentUser.displayName} Enterprises`);
    setCollaborationScope('');
    setRevenuePackage('50/50 Split Package');
    setProposalMessage('');
    setErrorMsg('');
    setStatusMsg('');
  };

  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetCompany) return;
    setErrorMsg('');
    setStatusMsg('');

    const senderOrg = proposingCompanyName.trim().slice(0, 80);
    const scope = collaborationScope.trim().slice(0, 80);
    const body = proposalMessage.trim().slice(0, 1000);

    if (!senderOrg || !scope || !body) {
      setErrorMsg('Complete your company name, collaboration scope, and message.');
      return;
    }

    setSubmittingProposal(true);
    try {
      const batch = writeBatch(db);
      const proposalRef = doc(collection(db, 'company_proposals'));
      const companyRef = doc(db, 'companies', targetCompany.id);

      batch.set(proposalRef, {
        companyId: targetCompany.id,
        companyName: targetCompany.companyName.slice(0, 80),
        companyOwnerId: targetCompany.ownerId,
        senderId: currentUser.uid,
        senderHandle: currentUser.handle,
        proposingCompanyName: senderOrg,
        collaborationScope: scope,
        revenuePackage,
        message: body,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.update(companyRef, {
        collaboratorsCount: increment(1),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      void onCreateNotification({
        recipientId: targetCompany.ownerId,
        type: 'update',
        title: `Partnership Proposal from ${senderOrg}`,
        body: `${scope} (${revenuePackage}) sent to ${targetCompany.companyName} by @${currentUser.handle}.`,
      });

      setStatusMsg(`Partnership proposal sent to ${targetCompany.companyName}.`);
      setTargetCompany(null);
      setProposalTab('outgoing');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'company_proposals');
    } finally {
      setSubmittingProposal(false);
    }
  };

  const handleRespondProposal = async (
    proposal: CompanyProposal,
    decision: 'accepted' | 'declined'
  ) => {
    try {
      await updateDoc(doc(db, 'company_proposals', proposal.id), {
        status: decision,
        updatedAt: serverTimestamp(),
      });

      void onCreateNotification({
        recipientId: proposal.senderId,
        type: 'update',
        title: `Proposal ${decision === 'accepted' ? 'Accepted' : 'Declined'} by ${proposal.companyName}`,
        body: `Your ${proposal.collaborationScope} proposal from ${proposal.proposingCompanyName} was ${decision}.`,
      });

      setStatusMsg(
        `Proposal from ${proposal.proposingCompanyName} marked as ${decision}.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `company_proposals/${proposal.id}`);
    }
  };

  const handleWithdrawProposal = async (proposalId: string) => {
    try {
      await deleteDoc(doc(db, 'company_proposals', proposalId));
      setStatusMsg('Proposal withdrawn.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `company_proposals/${proposalId}`);
    }
  };

  const pendingIncomingCount = incomingProposals.filter((p) => p.status === 'pending').length;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Partner Hero Banner & Action */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
            ALAJA Global Business Network · Open Enterprise Collaboration
          </p>
          <h2 className="font-display text-2xl font-bold tracking-tight">
            Partner Companies & B2B Collaborations
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Every company worldwide can register on ALAJA to sponsor campaigns, distribute media, connect payments, or launch 50/50 split partnerships directly with verified partners.
          </p>
        </div>

        <button
          type="button"
          onClick={openNewCompanyForm}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 whitespace-nowrap shrink-0 self-start md:self-center"
        >
          <Plus className="w-4 h-4" />
          <span>Register Your Company</span>
        </button>
      </section>

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Registered Companies</p>
          <p className="font-display text-2xl font-bold tabular-nums mt-1">
            {companies.length}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Verified partner organizations
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Incoming Requests</p>
          <p className="font-display text-2xl font-bold tabular-nums mt-1 text-amber-600 dark:text-amber-400">
            {incomingProposals.length}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-1">
            {pendingIncomingCount} pending review
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Your Proposals Sent</p>
          <p className="font-display text-2xl font-bold tabular-nums mt-1">
            {outgoingProposals.length}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Direct B2B collaboration threads
          </p>
        </div>
      </section>

      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
          {errorMsg}
        </div>
      )}

      {/* Company Registration / Editor Form */}
      {showCompanyForm && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-amber-500" />
              <h3 className="font-display text-base font-semibold">
                {editingCompanyId ? 'Edit Company Profile' : 'Register Company for Partnerships'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowCompanyForm(false);
                setEditingCompanyId(null);
              }}
              aria-label="Close form"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSaveCompany} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Company Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder="e.g. Horizon Sound Distribution"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Industry
                </label>
                <select
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value as CompanyIndustry)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  {COMPANY_INDUSTRIES.map((ind) => (
                    <option key={ind} value={ind}>
                      {ind}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Headquarters Country
                </label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  placeholder="e.g. Nigeria, United States, UK"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Partnership Model
                </label>
                <select
                  value={partnershipModel}
                  onChange={(e) =>
                    setPartnershipModel(e.target.value as CompanyPartnershipModel)
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  {COMPANY_PARTNERSHIP_MODELS.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Company Website (optional, https://)
                </label>
                <input
                  type="url"
                  maxLength={250}
                  placeholder="https://yourcompany.com"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                How Other Companies Can Work With You
              </label>
              <textarea
                rows={3}
                required
                maxLength={600}
                placeholder="Describe services, sponsorships, integration capabilities, or 50/50 split terms..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500 resize-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={openToAllCompanies}
                  onChange={(e) => setOpenToAllCompanies(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-700 text-amber-500 focus:ring-amber-500"
                />
                <span>Open to inquiries from all verified companies worldwide</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCompanyForm(false);
                    setEditingCompanyId(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCompany}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingCompany
                    ? 'Saving...'
                    : editingCompanyId
                    ? 'Save Company Changes'
                    : 'Publish Company'}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Proposal Composer Drawer */}
      {targetCompany && (
        <section className="bg-white dark:bg-slate-900 border border-amber-500/40 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Handshake className="w-4 h-4 text-amber-500" />
              <h3 className="font-display text-base font-semibold">
                Collaborate with {targetCompany.companyName}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setTargetCompany(null)}
              aria-label="Cancel proposal"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmitProposal} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Your Company / Organization Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={proposingCompanyName}
                  onChange={(e) => setProposingCompanyName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Collaboration Scope
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder="e.g. Brand Campaign, API Integration, Distribution"
                  value={collaborationScope}
                  onChange={(e) => setCollaborationScope(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Commercial Package
                </label>
                <select
                  value={revenuePackage}
                  onChange={(e) =>
                    setRevenuePackage(e.target.value as ProposalRevenuePackage)
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  {PROPOSAL_REVENUE_PACKAGES.map((pkg) => (
                    <option key={pkg} value={pkg}>
                      {pkg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Proposal Details
              </label>
              <textarea
                rows={3}
                required
                maxLength={1000}
                placeholder={`Outline your deliverables, timeline, and partnership goals with ${targetCompany.companyName}...`}
                value={proposalMessage}
                onChange={(e) => setProposalMessage(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTargetCompany(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingProposal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                <Handshake className="w-3.5 h-3.5" />
                <span>{submittingProposal ? 'Sending Proposal...' : 'Send Partnership Proposal'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Directory Search & Industry Filter */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search companies by name, country, model, or handle..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
            {['All', ...COMPANY_INDUSTRIES].map((ind) => (
              <button
                key={ind}
                type="button"
                onClick={() => setSelectedIndustry(ind)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  selectedIndustry === ind
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {ind}
              </button>
            ))}
          </div>
        </div>

        {/* Company Partner Cards */}
        {loadingCompanies ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2].map((idx) => (
              <div
                key={idx}
                className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
        ) : filteredCompanies.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
            <Briefcase className="w-6 h-6 text-amber-500 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-semibold">
                {companies.length === 0
                  ? 'No partner companies listed yet'
                  : 'No companies match your search'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {companies.length === 0
                  ? 'Be the first company to open B2B collaborations, sponsorships, or 50/50 split partnerships on ALAJA.'
                  : 'Clear or adjust your industry filter to view registered partners.'}
              </p>
            </div>
            {companies.length === 0 && (
              <button
                type="button"
                onClick={openNewCompanyForm}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Register First Company</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredCompanies.map((c) => {
              const safeWebsite = sanitizeHttpUrl(c.websiteUrl);
              const isOwner = c.ownerId === currentUser.uid;
              return (
                <article
                  key={c.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-bold truncate">
                          {c.companyName}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {c.industry} · {c.country} · @{c.ownerHandle}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                          c.status === 'active'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {c.status === 'active' ? 'Open to Work' : 'Paused'}
                      </span>
                    </div>

                    <p className="text-xs font-medium text-amber-600 dark:text-amber-400 tabular-nums">
                      {c.partnershipModel} · {c.collaboratorsCount} partner{' '}
                      {c.collaboratorsCount === 1 ? 'inquiry' : 'inquiries'}
                    </p>

                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {c.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3 text-xs">
                      {safeWebsite && (
                        <a
                          href={safeWebsite}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Website</span>
                        </a>
                      )}
                      {c.openToAllCompanies && (
                        <span className="text-slate-500 dark:text-slate-400">
                          Global Partners Welcome
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {isOwner ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditCompanyForm(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleCompanyStatus(c)}
                            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            {c.status === 'active' ? 'Pause' : 'Activate'}
                          </button>
                          {confirmDeleteId === c.id ? (
                            <button
                              type="button"
                              onClick={() => void handleDeleteCompany(c.id)}
                              className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700 whitespace-nowrap"
                            >
                              Confirm Delete
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(c.id)}
                              aria-label="Delete company"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void onMessagePartner(c.ownerId, c.companyName)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Message</span>
                          </button>
                          <button
                            type="button"
                            disabled={c.status !== 'active'}
                            onClick={() => openProposalForm(c)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-45 whitespace-nowrap"
                          >
                            <Handshake className="w-3.5 h-3.5" />
                            <span>Work With Us</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Partnership Proposals Workspace */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Handshake className="w-4 h-4 text-amber-500" />
            <h3 className="font-display text-base font-semibold">
              Collaboration Proposals
            </h3>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setProposalTab('incoming')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                proposalTab === 'incoming'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Received ({incomingProposals.length})
            </button>
            <button
              type="button"
              onClick={() => setProposalTab('outgoing')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                proposalTab === 'outgoing'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Sent ({outgoingProposals.length})
            </button>
          </div>
        </div>

        {proposalTab === 'incoming' ? (
          incomingProposals.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No collaboration proposals received yet. Register your company above so partner organizations can reach out.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {incomingProposals.map((p) => (
                <div
                  key={p.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="font-semibold text-sm">
                      {p.proposingCompanyName} → {p.companyName}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      @{p.senderHandle} · {p.collaborationScope} · {p.revenuePackage}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      {p.message}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {p.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRespondProposal(p, 'accepted')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRespondProposal(p, 'declined')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Decline</span>
                        </button>
                      </>
                    ) : (
                      <span
                        className={`font-semibold capitalize ${
                          p.status === 'accepted'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {p.status}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : outgoingProposals.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            You have not sent any company partnership proposals yet. Select &ldquo;Work With Us&rdquo; on any listed company above.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {outgoingProposals.map((p) => (
              <div
                key={p.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <p className="font-semibold text-sm">
                    {p.proposingCompanyName} → {p.companyName}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {p.collaborationScope} · {p.revenuePackage}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {p.message}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span
                    className={`font-semibold capitalize ${
                      p.status === 'accepted'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : p.status === 'declined'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {p.status}
                  </span>
                  {p.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => void handleWithdrawProposal(p.id)}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Withdraw
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
