// Typed view of the SQL schema for Kysely. Columns mirror server/db/migrations/*.sql; BIGINT columns
// are declared as number | string because they may arrive either way from pg (row mappers use Number()).

import type { BoardBackground, ElementKind, InviteRole, Role, SidebarPosition, Theme, UploadKind } from "../../shared/types";

export interface UsersTable {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  email_verified_at: number | string | null;
  avatar_key: string | null;
  avatar_updated_at: number | string | null;
  sidebar_position: SidebarPosition;
  theme: Theme;
  created_at: number | string;
}

export interface SessionsTable {
  token_hash: string;
  user_id: string;
  created_at: number | string;
  expires_at: number | string;
  user_agent: string | null;
}

export interface BoardsTable {
  id: string;
  title: string;
  owner_id: string;
  rev: number;
  background: BoardBackground | null;
  created_at: number | string;
  updated_at: number | string;
  deleted_at: number | string | null;
}

export interface BoardMembersTable {
  board_id: string;
  user_id: string;
  role: Role;
  created_at: number | string;
}

export interface InvitesTable {
  id: string;
  board_id: string;
  token_hash: string;
  email: string | null;
  role: InviteRole;
  created_by: string;
  created_at: number | string;
  expires_at: number | string | null;
  max_uses: number;
  uses: number;
  revoked: boolean;
}

export interface ElementsTable {
  id: string;
  board_id: string;
  kind: ElementKind;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  data: unknown;
  group_id: string | null;
  created_by: string;
  version: number;
  rev: number;
  deleted: boolean;
  created_at: number | string;
  updated_at: number | string;
}

export interface UploadsTable {
  id: string;
  board_id: string;
  user_id: string;
  filename: string;
  original_name: string;
  mime: string;
  size: number | string;
  kind: UploadKind;
  duration_ms: number | string | null;
  created_at: number | string;
}

export interface WidgetResponsesTable {
  element_id: string;
  board_id: string;
  user_id: string;
  round: number;
  payload: unknown;
  score: number;
  max_score: number;
  updated_at: number | string;
}

export interface EmailChangeCodesTable {
  user_id: string;
  new_email: string;
  code_hash: string;
  expires_at: number | string;
  attempts: number | string;
  sent_at: number | string;
}

export interface EmailVerificationCodesTable {
  user_id: string;
  code_hash: string;
  expires_at: number | string;
  attempts: number | string;
  sent_at: number | string;
}

export interface UserIdentitiesTable {
  provider: string;
  subject: string;
  user_id: string;
  email: string | null;
  created_at: number | string;
}

/** Migration bookkeeping tables created by Kysely's Migrator. */
export interface KyselyMigrationTable {
  name: string;
  timestamp: string;
}

export interface KyselyMigrationLockTable {
  id: string;
  is_locked: number;
}

export interface Database {
  users: UsersTable;
  sessions: SessionsTable;
  boards: BoardsTable;
  board_members: BoardMembersTable;
  invites: InvitesTable;
  elements: ElementsTable;
  uploads: UploadsTable;
  widget_responses: WidgetResponsesTable;
  email_change_codes: EmailChangeCodesTable;
  email_verification_codes: EmailVerificationCodesTable;
  user_identities: UserIdentitiesTable;
  kysely_migration: KyselyMigrationTable;
  kysely_migration_lock: KyselyMigrationLockTable;
}
