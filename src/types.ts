import type { Timestamp } from 'firebase/firestore';

export const VALIDATION_LIMITS = {
  DISPLAY_NAME_MAX: 60,
  HANDLE_MIN: 2,
  HANDLE_MAX: 30,
  HANDLE_REGEX: /^[a-zA-Z0-9_]+$/,
  COUNTRY_MAX: 60,
  LANGUAGE_MAX: 30,
  BIO_MAX: 300,
  INTERESTS_MAX: 10,
  CHANNEL_NAME_MAX: 80,
  CHANNEL_MEMBERS_MAX: 25,
  CIPHERTEXT_MAX: 10000,
  PLAINTEXT_MAX: 4000,
  POST_CONTENT_MAX: 2000,
  COMMENT_CONTENT_MAX: 1000,
  TAGGED_HANDLES_MAX: 10,
  BACKUP_TITLE_MAX: 100,
  BACKUP_PAYLOAD_MAX: 400000,
  COVER_URL_MAX: 500,
  BANK_NAME_MAX: 80,
  ACCOUNT_HOLDER_MAX: 80,
} as const;

export const BANK_CURRENCIES = ['USD', 'NGN', 'GBP', 'EUR', 'CAD'] as const;
export type BankCurrency = (typeof BANK_CURRENCIES)[number];

export const BANK_ACCOUNT_TYPES = [
  { value: 'checking', label: 'Checking' },
  { value: 'savings', label: 'Savings' },
  { value: 'domiciliary', label: 'Domiciliary' },
] as const;
export type BankAccountType = 'checking' | 'savings' | 'domiciliary';

export const COMPANY_INDUSTRIES = [
  'Technology',
  'Music & Media',
  'Finance & Payments',
  'Retail & Commerce',
  'Logistics',
  'Marketing & Creators',
  'Other',
] as const;
export type CompanyIndustry = (typeof COMPANY_INDUSTRIES)[number];

export const COMPANY_PARTNERSHIP_MODELS = [
  '50/50 Revenue Share',
  'Sponsorship & Ads',
  'API & Payments',
  'Distribution',
  'Enterprise Network',
] as const;
export type CompanyPartnershipModel = (typeof COMPANY_PARTNERSHIP_MODELS)[number];

export const PROPOSAL_REVENUE_PACKAGES = [
  '50/50 Split Package',
  'Custom Agreement',
  'Campaign Sponsorship',
] as const;
export type ProposalRevenuePackage = (typeof PROPOSAL_REVENUE_PACKAGES)[number];

export const SUPPORTED_LANGUAGES = [
  'English',
  'Spanish',
  'French',
  'Yoruba',
  'Hausa',
  'Igbo',
  'Portuguese',
  'Arabic',
  'Mandarin Chinese',
  'Japanese',
  'German',
  'Hindi',
  'Swahili',
] as const;

export const PROFILE_AVATAR_PRESETS = [
  '/src/assets/images/avatar_creator_1_1795816209137.jpg',
  '/src/assets/images/avatar_creator_2_1795816209871.jpg',
  '/src/assets/images/avatar_creator_3_1796596251388.jpg',
] as const;

export const PROFILE_COVER_PRESETS = [
  {
    label: 'ALAJA Skyline',
    url: '/src/assets/images/alaja_network_hero_1795816208900.jpg',
  },
  {
    label: 'Golden Horizon',
    url: '/src/assets/images/cover_golden_horizon_1796596250552.jpg',
  },
  {
    label: 'Emerald Soundstage',
    url: '/src/assets/images/cover_emerald_soundstage_1796596251261.jpg',
  },
  {
    label: 'Midnight Atrium',
    url: '/src/assets/images/cover_midnight_orbit_1796596250896.jpg',
  },
] as const;

export interface UserPublicProfile {
  uid: string;
  displayName: string;
  handle: string;
  country: string;
  preferredLanguage: string;
  bio?: string;
  interests?: string[];
  avatarUrl?: string;
  coverUrl?: string;
  publicKeyJwk?: string;
  verified: boolean;
  mfaEnabled: boolean;
  online: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserPrivateSecurity {
  uid: string;
  email: string;
  mfaSecret: string;
  mfaMethod: 'totp' | 'code';
  autoTranslate: boolean;
  showPresence: boolean;
  allowDirectMessages: boolean;
  darkMode: boolean;
  updatedAt: Timestamp;
}

export interface LinkedBankAccount {
  uid: string;
  accountHolderName: string;
  bankName: string;
  country: string;
  currency: BankCurrency;
  accountType: BankAccountType;
  accountLast4: string;
  routingLast4?: string;
  encryptedAccountData: string;
  verificationStatus: 'verified' | 'pending';
  updatedAt: Timestamp;
}

export interface MessageBackup {
  id: string;
  ownerId: string;
  title: string;
  messageCount: number;
  encryptedPayload: string;
  checksum: string;
  createdAt: Timestamp;
}

export interface Channel {
  id: string;
  name: string;
  type: 'direct' | 'group';
  createdBy: string;
  memberIds: string[];
  isEncrypted: boolean;
  lastMessagePreview?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ChannelMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  ciphertext: string;
  iv?: string;
  senderPlaintext?: string;
  isEncrypted: boolean;
  sourceLanguage: string;
  mediaUrl?: string;
  mediaType: 'none' | 'image' | 'video';
  visibleTo: string[];
  createdAt: Timestamp;
}

export interface CommunityPost {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar?: string;
  authorCountry: string;
  category: 'update' | 'notification' | 'media';
  content: string;
  mediaUrl?: string;
  mediaType: 'none' | 'image' | 'video';
  sourceLanguage: string;
  commentsCount: number;
  likesCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PostComment {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  content: string;
  taggedHandles: string[];
  createdAt: Timestamp;
}

export interface NotificationItem {
  id: string;
  recipientId: string;
  senderId: string;
  senderHandle: string;
  type: 'tag' | 'message' | 'update' | 'payout';
  title: string;
  body: string;
  read: boolean;
  createdAt: Timestamp;
}

export interface AlajaWallet {
  userId: string;
  mangoesCut: number;
  totalBatchesCompleted: number;
  memberEarningsUsd: number;
  platformShareUsd: number;
  availablePayoutUsd: number;
  updatedAt: Timestamp;
}

export interface AlajaPayout {
  id: string;
  userId: string;
  grossAmountUsd: number;
  memberAmountUsd: number;
  platformShareUsd: number;
  mangoesRedeemed: number;
  destinationSummary?: string;
  status: 'completed' | 'pending';
  createdAt: Timestamp;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  uploaderId: string;
  uploaderHandle: string;
  audioUrl: string;
  durationSec: number;
  createdAt?: Timestamp;
  isBuiltIn?: boolean;
}

export interface ArtistProfile {
  artistId: string;
  name: string;
  spotifyUrl: string;
  bio: string;
  coverUrl?: string;
  totalListeners: number;
  totalStreams: number;
  spotifyConnectedStreams: number;
  updatedAt?: Timestamp;
}

export interface SundaywiseSong {
  songId: string;
  artistId: string;
  title: string;
  artist: string;
  durationSec: number;
  spotifyUri?: string;
  streamCount: number;
  updatedAt?: Timestamp;
}

export interface SpotifyConnectionStatus {
  configured: boolean;
  connected: boolean;
  spotifyUser: {
    id: string;
    displayName: string;
    email: string;
    product: string;
    externalUrl: string;
  } | null;
  catalogMatches: Record<string, { spotifyUri: string; spotifyUrl: string; trackName: string }>;
  callbackUrls: {
    dev: string;
    shared: string;
  };
}

export interface CompanyPartner {
  id: string;
  ownerId: string;
  ownerHandle: string;
  companyName: string;
  industry: CompanyIndustry;
  country: string;
  websiteUrl?: string;
  partnershipModel: CompanyPartnershipModel;
  description: string;
  openToAllCompanies: boolean;
  collaboratorsCount: number;
  status: 'active' | 'paused';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface CompanyProposal {
  id: string;
  companyId: string;
  companyName: string;
  companyOwnerId: string;
  senderId: string;
  senderHandle: string;
  proposingCompanyName: string;
  collaborationScope: string;
  revenuePackage: ProposalRevenuePackage;
  message: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export const ACTIVITY_REWARD_CONSTANTS = {
  TARGET_SECONDS: 20 * 60, // 20 minutes
  GROSS_USD_PER_20M: 20,
  MEMBER_USD_PER_20M: 10,
  OWNER_USD_PER_20M: 10,
} as const;

export interface ActivitySession {
  uid: string;
  cycleStartedAt: Timestamp;
  rewardsClaimed: number;
  totalRewardedMinutes: number;
  memberEarnedUsd: number;
  ownerShareUsd: number;
  updatedAt: Timestamp;
}

export interface ActivityReward {
  id: string;
  userId: string;
  minutesCompleted: number;
  grossAmountUsd: number;
  memberAmountUsd: number;
  platformShareUsd: number;
  activitySummary: string;
  createdAt: Timestamp;
}

export type ActiveTab =
  | 'messages'
  | 'community'
  | 'companies'
  | 'music'
  | 'dashboard'
  | 'arena'
  | 'settings';


