export type Role = 'owner' | 'member';
export type Kind = 'idea' | 'project';
export type IdeaStatus = 'spark' | 'exploring' | 'parked' | 'dropped';
export type Stage = 'planning' | 'building' | 'testing' | 'live' | 'paused';

export type Link = { label: string; url: string };
export type ImageRef = { path: string; w: number; h: number; iv: string };

// What lives inside the encrypted body of an idea or project.
export type EntryData = {
  title: string;
  summary: string;
  notes: string;
  tags: string[];
  status: IdeaStatus; // ideas
  stage: Stage; // projects
  impact: number; // 1 to 5
  effort: number; // 1 to 5
  focus: boolean; // one of the few things we're working on right now
  progress: number; // 0 to 100
  nextStep: string;
  liveUrl: string;
  links: Link[];
  owners: string[]; // user ids
  images: ImageRef[];
};

export type Entry = {
  id: string;
  kind: Kind;
  open: boolean; // Claude can read
  data: EntryData;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  broken?: boolean; // could not decrypt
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
  broken?: boolean;
};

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

// Higher is better: worth a lot, costs little.
export function score(d: EntryData): number {
  return d.impact * 2 - d.effort + (d.status === 'exploring' ? 1 : 0);
}

export const MAX_FOCUS = 3;
