export interface RiffView {
  id: number;
  authorId: number;
  authorHandle: string;
  authorDisplayName: string;
  body: string;
  parentId: number | null;
  quotedId: number | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  score?: number;
  hashtags?: string[];
  reactions?: Record<string, number>;
  viewerReaction?: string | null;
  replyCount?: number;
  quoteCount?: number;
  quoted?: RiffView | null;
}

export interface ReactionKindView {
  kind: string;
  label: string;
  emoji: string;
  weight: number;
}

export interface MeResponse {
  user: {
    id: number;
    handle: string;
    displayName: string;
    role: "member" | "moderator" | "admin";
    bannedAt: string | null;
  } | null;
  permissions: string[];
}
