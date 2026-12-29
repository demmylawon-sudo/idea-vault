export type Role = 'owner' | 'member';
export type Kind = 'idea' | 'project';
export type IdeaStatus = 'spark' | 'exploring' | 'parked' | 'dropped';
export type Stage = 'planning' | 'building' | 'testing' | 'live' | 'paused';

export type Link = { label: string; url: string };
export type ImageRef = { path: string; w: number; h: number; iv: string };

export type EntryData = {
  title: string;
  summary: string;
  notes: string;
  tags: string[];
  status: IdeaStatus;
  stage: Stage;
  impact: number;
  effort: number;
  focus: boolean;
  progress: number;
  nextStep: string;
  liveUrl: string;
  links: Link[];
  owners: string[];
  images: ImageRef[];
};

export type Entry = {
  id: string;
  kind: Kind;
  open: boolean;
  data: EntryData;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  broken?: boolean;
};

export type UpdateNote = {
  id: string;
  entryId: string;
  text: string;
  progress?: number;
  createdBy: string;
  createdAt: string;
  viaConnector?: string;
};

export type Message = {
  id: string;
  channel: string;
  text: string;
  sender: string;
  createdAt: string;
  replyTo?: string;
  files?: Attachment[];
  sticker?: StickerRef;
  broken?: boolean;
  pending?: boolean;
};

export type StickerRef = { builtin?: string; path?: string; iv?: string; type?: string };
export type Sticker = { id: string; path: string; iv: string; type: string; h?: string; createdBy: string; createdAt: string };
export type Reaction = { id: string; messageId: string; userId: string; emoji: string; createdAt: string };
export type ReadMark = { channel: string; userId: string; delivered: string | null; seen: string | null };
export type Avatar = { id: string; userId: string; path: string; iv: string; type: string; updatedAt: string };
export type Receipt = 'pending' | 'sent' | 'delivered' | 'seen';

export type Attachment = { path: string; iv: string; name: string; type: string; size: number; kind: 'image' | 'audio' | 'file'; w?: number; h?: number; secs?: number };

export type Member = {
  userId: string;
  username: string;
  displayName: string | null;
  role: Role;
  createdAt: string;
};

export type Invite = { id: string; label: string | null; role: Role; createdAt: string; expiresAt: string };

export type Vault = {
  id: string;
  name: string;
  kdf: import('./crypto').Kdf;
  verifier: import('./crypto').Sealed;
};

export const STAGES: { id: Stage; label: string }[] = [
  { id: 'planning', label: 'Planning' },
  { id: 'building', label: 'Building' },
  { id: 'testing', label: 'Testing' },
  { id: 'live', label: 'Live' },
  { id: 'paused', label: 'Paused' },
];

export const STATUSES: { id: IdeaStatus; label: string; hint: string }[] = [
  { id: 'spark', label: 'Spark', hint: 'Just landed' },
  { id: 'exploring', label: 'Exploring', hint: 'Worth a closer look' },
  { id: 'parked', label: 'Parked', hint: 'Good, but not now' },
  { id: 'dropped', label: 'Dropped', hint: 'Decided against it' },
];

export function blankEntry(partial: Partial<EntryData> = {}): EntryData {
  return {
    title: '',
    summary: '',
    notes: '',
    tags: [],
    status: 'spark',
    stage: 'planning',
    impact: 3,
    effort: 3,
    focus: false,
    progress: 0,
    nextStep: '',
    liveUrl: '',
    links: [],
    owners: [],
    images: [],
    ...partial,
  };
}

export function score(d: EntryData): number {
  return d.impact * 2 - d.effort + (d.status === 'exploring' ? 1 : 0);
}

export const MAX_FOCUS = 3;
