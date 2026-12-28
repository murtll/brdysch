// Shared domain contract. Frozen: parallel slices implement against these types verbatim.

import type { BoardBackground } from "./background";
import type { TextListItem, TextMark } from "./richtext";
import type { Theme } from "./theme";
export type { BoardBackground } from "./background";
export type { TextListItem, TextListType, TextMark } from "./richtext";
export type { BackgroundPattern } from "./background";
export type { Theme } from "./theme";

export type Id = string;
export type Role = "teacher" | "student";
export type InviteRole = "teacher" | "student";
export type UploadKind = "image" | "audio" | "video";
export type FontFamilyId = "sans" | "serif" | "mono" | "condensed" | "handwriting" | "display";
export type StickyColor = "yellow" | "green" | "blue" | "pink" | "orange" | "purple";
export type Tool = "select" | "hand" | "sticky" | "text" | "shape" | "arrow" | "pencil";
export type SidebarPosition = "left" | "right" | "top" | "bottom";
export type ElementVisibility = "everyone" | "teacher" | "locked";
export type TextVerticalAlign = "top" | "middle" | "bottom";

export interface UserPublic {
  id: Id;
  email: string;
  name: string;
  avatarUrl: string | null;
  sidebarPosition: SidebarPosition;
  theme: Theme;
  createdAt: number;
}

export interface Board {
  id: Id;
  title: string;
  ownerId: Id;
  rev: number;
  /** Canvas colour + pattern; absent means the theme default. */
  background?: BoardBackground;
  createdAt: number;
  updatedAt: number;
}

export interface BoardSummary {
  id: Id;
  title: string;
  role: Role;
  ownerName: string;
  memberCount: number;
  updatedAt: number;
}

export interface Membership {
  boardId: Id;
  userId: Id;
  role: Role;
  createdAt: number;
  user: UserPublic;
}

export type MemberSummary = Pick<Membership, "userId" | "role"> & {
  name: string;
  email: string;
  avatarUrl: string | null;
};

export interface Invite {
  id: Id;
  boardId: Id;
  role: InviteRole;
  email: string | null;
  expiresAt: number | null;
  maxUses: number;
  uses: number;
  revoked: boolean;
  createdBy: Id;
  createdAt: number;
  /** Shareable invite URL returned to board managers when the token is available. */
  url?: string;
}

export interface InvitePreview {
  boardId: Id;
  boardTitle: string;
  inviterName: string;
  role: InviteRole;
  email: string | null;
  expiresAt: number | null;
}

export interface Upload {
  id: Id;
  boardId: Id;
  url: string;
  filename: string;
  originalName: string;
  mime: string;
  size: number;
  kind: UploadKind;
  durationMs: number | null;
  createdAt: number;
}

export type ApiErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "validation_error"
  | "conflict"
  | "board_full"
  | "email_taken"
  | "invalid_credentials"
  | "email_not_verified"
  | "verification_invalid"
  | "verification_expired"
  | "oauth_failed"
  | "oauth_unavailable"
  | "too_many_attempts"
  | "invite_invalid"
  | "invite_expired"
  | "invite_revoked"
  | "invite_exhausted"
  | "email_mismatch"
  | "already_member"
  | "upload_too_large"
  | "unsupported_media_type"
  | "internal_error";

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
}

// ---------- Elements ----------

export type ElementKind =
  | "sticky"
  | "text"
  | "shape"
  | "table"
  | "arrow"
  | "freehand"
  | "image"
  | "audio"
  | "video"
  | "quiz"
  | "flashcards"
  | "wheel"
  | "matching"
  | "scramble"
  | "fill-gaps"
  | "timer";

export type WidgetKind = "quiz" | "flashcards" | "wheel" | "matching" | "scramble" | "fill-gaps" | "timer";

export interface ElementBase {
  id: Id;
  boardId: Id;
  kind: ElementKind;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  createdBy: Id;
  version: number;
  rev: number;
  deleted: boolean;
  /** Members sharing an id form a group; absent means ungrouped. */
  groupId?: Id;
  createdAt: number;
  updatedAt: number;
}

export interface StickyElement extends ElementBase {
  kind: "sticky";
  data: {
    text: string;
    color: StickyColor;
    /** Hex fill (with alpha); absent falls back to the `color` preset. */
    fill?: string;
    textColor?: string;
    marks?: TextMark[];
    lists?: TextListItem[];
    fontSize?: number;
    lineHeight?: number;
    align?: "left" | "center" | "right";
    vAlign?: TextVerticalAlign;
    fontFamily?: FontFamilyId;
  };
}
export interface TextElement extends ElementBase {
  kind: "text";
  data: {
    text: string;
    fontSize: number;
    align: "left" | "center" | "right";
    color: string;
    marks?: TextMark[];
    lists?: TextListItem[];
    /** Absent/true: width auto-fits the longest line; false pins a width the text wraps inside (manual resize/import). */
    nowrap?: boolean;
    /** Line height multiple (1..4); absent means the 1.35 default. */
    lineHeight?: number;
    /** Absent means the default sans stack. */
    fontFamily?: FontFamilyId;
  };
}
export interface TableCell {
  text: string;
  marks?: TextMark[];
  lists?: TextListItem[];
  fill?: string;
  textColor?: string;
  align?: "left" | "center" | "right";
  vAlign?: TextVerticalAlign;
  fontSize?: number;
  lineHeight?: number;
  fontFamily?: FontFamilyId;
}

export interface TableData {
  rows: number;
  cols: number;
  cells: TableCell[][];
  colWidths: number[];
  rowHeights: number[];
  fill: string;
  fillEnabled?: boolean;
  borderColor: string;
  borderEnabled?: boolean;
  borderWidth: number;
  textColor?: string;
  fontSize?: number;
  lineHeight?: number;
  align?: "left" | "center" | "right";
  vAlign?: TextVerticalAlign;
  fontFamily?: FontFamilyId;
}

export interface TableElement extends ElementBase {
  kind: "table";
  data: TableData;
}

export interface ShapeElement extends ElementBase {
  kind: "shape";
  data: {
    shape: "rect" | "ellipse" | "triangle" | "diamond";
    fill: string;
    stroke: string;
    strokeWidth: number;
    /** Absent means enabled (older elements). */
    fillEnabled?: boolean;
    strokeEnabled?: boolean;
    /** Absent means solid (older elements). */
    strokeDash?: "solid" | "dashed" | "dotted";
    /** Corner radius (px by default, or 0..100% of max corner radius when `radiusUnit` is "percent"). */
    radius?: number;
    radiusUnit?: "px" | "percent";
    text?: string;
    textColor?: string;
    fontSize?: number;
    lineHeight?: number;
    align?: "left" | "center" | "right";
    vAlign?: TextVerticalAlign;
    marks?: TextMark[];
    lists?: TextListItem[];
    fontFamily?: FontFamilyId;
  };
}
export interface ArrowElement extends ElementBase {
  kind: "arrow";
  data: {
    points: number[];
    stroke: string;
    strokeWidth: number;
    arrowhead: "end" | "both" | "none";
    strokeDash?: "solid" | "dashed" | "dotted";
  };
}
export interface FreehandElement extends ElementBase {
  kind: "freehand";
  data: { points: number[]; stroke: string; strokeWidth: number; strokeDash?: "solid" | "dashed" | "dotted" };
}

export interface MediaPlayback {
  playing: boolean;
  positionMs: number;
  startedAt: number;
}
export interface MediaData {
  uploadId: Id;
  url: string;
  title: string;
  durationMs: number;
  source: "upload" | "recording";
  playback?: MediaPlayback;
}
export type ImageCropShape = "rect" | "square" | "circle" | "diamond";

export interface ImageCrop {
  /** Normalised visible region of the source image: 0..1 in both axes. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional mask shape; absent means rectangular ("rect"). */
  shape?: ImageCropShape;
}
export interface ImageElement extends ElementBase {
  kind: "image";
  data: { uploadId: Id; url: string; naturalW: number; naturalH: number; alt: string; crop?: ImageCrop };
}
export interface AudioElement extends ElementBase {
  kind: "audio";
  data: MediaData;
}
export interface VideoElement extends ElementBase {
  kind: "video";
  data: MediaData;
}

export interface QuizQuestion {
  id: Id;
  prompt: string;
  choices: string[];
  correctIndex: number;
}
export interface QuizData {
  title: string;
  questions: QuizQuestion[];
  /** "idle"/"finished"/"revealed" are legacy values; elements are live while "running". */
  phase: "idle" | "running";
  currentIndex: number;
  /** Bumped by reset and question edits; absent on older elements. Lets clients drop stale local answers. */
  round?: number;
}

export interface Flashcard {
  id: Id;
  front: string;
  back: string;
}
export interface FlashcardsData {
  title: string;
  cards: Flashcard[];
  order: number[];
  index: number;
  flipped: boolean;
  /** Widget-wide side colours; absent on older elements and resolved to the defaults. */
  frontColor?: string;
  backColor?: string;
}

export interface WheelData {
  title: string;
  segments: string[];
  spinId: Id;
  spinAt: number;
  durationMs: number;
  rotationDeg: number;
  resultIndex: number | null;
}

export interface MatchPair {
  id: Id;
  left: string;
  right: string;
}
export interface MatchAttempt {
  leftId: Id;
  rightId: Id;
  correct: boolean;
  /** Server timestamp; clients flash a wrong attempt red for one second from here. */
  at: number;
}
export interface MatchingData {
  title: string;
  pairs: MatchPair[];
  round: number;
  leftOrder: number[];
  rightOrder: number[];
  /** "idle" is legacy; matching is live from creation. */
  phase: "idle" | "running";
  /** Pair ids solved correctly: both sides render green and stop being clickable. */
  resolved?: Id[];
  /** Last pairing attempt; a wrong one flashes red on every client for a second. */
  lastAttempt?: MatchAttempt | null;
}

export interface ScrambleItem {
  id: Id;
  /** Kept for storage compatibility; only "scramble" is valid now. */
  mode: "scramble";
  prompt: string;
  answer: string;
}
export interface ScrambleData {
  title: string;
  items: ScrambleItem[];
  index: number;
  /** "revealed" is reached by stepping past the last item and shows the answer. */
  phase: "idle" | "running" | "revealed";
  /** Bumped by reset and item edits; absent on older elements. */
  round?: number;
}

export interface FillGapsAttempt {
  value: string;
  correct: boolean;
}
export interface FillGapsCheck {
  correct: boolean;
  /** Correct answer for the blank; stripped for students while the blank still has attempts left. */
  answer?: string;
  /** Server timestamp of the last check; drives the 3-second hint animation on every client. */
  at: number;
  /** Number of attempts spent on this blank; absent on older elements = 1. */
  attempts?: number;
  /** Every checked attempt for this blank, oldest first. Absent on older elements = the last one. */
  history?: FillGapsAttempt[];
}
export interface FillGapsData {
  title: string;
  template: string;
  /** "idle"/"finished"/"revealed" are legacy values; elements are live while "running". */
  phase: "idle" | "running";
  /** Shared live answers per blank id; absent on older elements. */
  entries?: Record<Id, string>;
  /** Last check result per blank id; absent on older elements. */
  checks?: Record<Id, FillGapsCheck>;
  /** Attempts allowed per blank before it locks; absent on older elements = 1. Clamped to 1..10. */
  maxAttempts?: number;
  /** Bumped by reset and template edits; absent on older elements. Lets clients drop stale local drafts. */
  round?: number;
}

export interface TimerData {
  title: string;
  /** Absent on older elements, which are countdown timers. */
  mode?: "timer" | "stopwatch";
  durationSec: number;
  running: boolean;
  endsAt: number | null;
  /** Countdown: time left. Stopwatch: elapsed time while paused (running uses `endsAt`). */
  remainingMs: number;
}

export interface QuizElement extends ElementBase {
  kind: "quiz";
  data: QuizData;
}
export interface FlashcardsElement extends ElementBase {
  kind: "flashcards";
  data: FlashcardsData;
}
export interface WheelElement extends ElementBase {
  kind: "wheel";
  data: WheelData;
}
export interface MatchingElement extends ElementBase {
  kind: "matching";
  data: MatchingData;
}
export interface ScrambleElement extends ElementBase {
  kind: "scramble";
  data: ScrambleData;
}
export interface FillGapsElement extends ElementBase {
  kind: "fill-gaps";
  data: FillGapsData;
}
export interface TimerElement extends ElementBase {
  kind: "timer";
  data: TimerData;
}

export type WidgetElement =
  | QuizElement
  | FlashcardsElement
  | WheelElement
  | MatchingElement
  | ScrambleElement
  | FillGapsElement
  | TimerElement;

export type Element =
  | StickyElement
  | TextElement
  | ShapeElement
  | TableElement
  | ArrowElement
  | FreehandElement
  | ImageElement
  | AudioElement
  | VideoElement
  | WidgetElement;

export type ElementPatch = Partial<Pick<ElementBase, "x" | "y" | "w" | "h" | "z">> & {
  /** `null` removes the element from its group. */
  groupId?: Id | null;
  data?: Record<string, unknown>;
};

// ---------- Widget actions / responses ----------

export type WidgetAction =
  | { type: "quiz.prev" }
  | { type: "quiz.next" }
  | { type: "quiz.reset" }
  | { type: "quiz.setQuestions"; questions: QuizQuestion[] }
  | { type: "flashcards.next" }
  | { type: "flashcards.prev" }
  | { type: "flashcards.flip" }
  | { type: "flashcards.shuffle" }
  | { type: "flashcards.reset" }
  | { type: "flashcards.setCards"; cards: Flashcard[] }
  | { type: "wheel.spin" }
  | { type: "wheel.reset" }
  | { type: "wheel.setSegments"; segments: string[] }
  | { type: "matching.shuffle" }
  | { type: "matching.reset" }
  | { type: "matching.setPairs"; pairs: MatchPair[] }
  | { type: "matching.attempt"; leftId: Id; rightId: Id }
  | { type: "scramble.next" }
  | { type: "scramble.reset" }
  | { type: "scramble.setItems"; items: ScrambleItem[] }
  | { type: "fill-gaps.reset" }
  | { type: "fill-gaps.setTemplate"; template: string }
  | { type: "fill-gaps.setMaxAttempts"; maxAttempts: number }
  | { type: "fill-gaps.input"; blankId: Id; value: string }
  | { type: "fill-gaps.check"; blankId: Id; value: string }
  | { type: "timer.start" }
  | { type: "timer.pause" }
  | { type: "timer.reset" }
  | { type: "timer.setDuration"; durationSec: number }
  | { type: "timer.setMode"; mode: "timer" | "stopwatch" };

export type WidgetResponsePayload =
  | { kind: "quiz"; answers: { questionId: Id; choiceIndex: number }[] }
  | { kind: "matching"; matches: { leftId: Id; rightId: Id }[] }
  | { kind: "scramble"; items: { itemId: Id; response: string }[] }
  | { kind: "fill-gaps"; answers: { blankId: Id; response: string }[] };

export interface WidgetResponse {
  boardId: Id;
  elementId: Id;
  userId: Id;
  userName: string;
  round: number;
  score: number;
  maxScore: number;
  payload: WidgetResponsePayload;
  updatedAt: number;
}

/** Per-answer correctness returned to the student right after a response is scored. */
export interface WidgetVerdict {
  score: number;
  maxScore: number;
  details: { id: Id; correct: boolean }[];
}

export interface WidgetAggregate {
  elementId: Id;
  round: number;
  responded: number;
  expected: number;
  avgScore: number;
  maxScore: number;
  correctCount: number;
}

export interface BoardSnapshot {
  board: Board;
  role: Role;
  rev: number;
  elements: Element[];
  members: MemberSummary[];
  serverNow: number;
}
