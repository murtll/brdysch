// Request schemas for Fastify routes (TypeBox). Bodies/params/querystrings are validated before the
// handler runs; business rules (membership, ownership, widget data semantics) stay in services.
// Server-only because TypeBox is an external dependency and shared/ must stay dependency-free.

import { Type } from "@fastify/type-provider-typebox";

export const TITLE = Type.String({ minLength: 1, maxLength: 120 });
export const ROLE = Type.Union([Type.Literal("teacher"), Type.Literal("student")]);
export const EMAIL = Type.String({ minLength: 1, maxLength: 254 });
export const PASSWORD = Type.String({ minLength: 1, maxLength: 1024 });
export const NAME = Type.String({ minLength: 1, maxLength: 60 });
export const CODE = Type.String({ minLength: 1, maxLength: 16 });

/** Optional JSON body: absent, null, or the given object (Fastify passes undefined for no body). */
export function optionalBody<T extends ReturnType<typeof Type.Object>>(shape: T) {
  return Type.Union([shape, Type.Null()]);
}

export const BoardParams = Type.Object({ boardId: Type.String({ minLength: 1 }) });

export const BoardInviteParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  inviteId: Type.String({ minLength: 1 }),
});

export const BoardMemberParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  userId: Type.String({ minLength: 1 }),
});

export const BoardWidgetParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  elementId: Type.String({ minLength: 1 }),
});

export const TokenParams = Type.Object({ token: Type.String({ minLength: 1 }) });

export const CreateBoardBody = Type.Object({ title: TITLE });
export const DuplicateBoardBody = optionalBody(Type.Object({ title: Type.Optional(TITLE) }));
export const RegisterBody = Type.Object({ email: EMAIL, name: Type.String({ minLength: 1, maxLength: 60 }), password: PASSWORD });
export const LoginBody = Type.Object({ email: EMAIL, password: PASSWORD });
export const VerifyEmailBody = Type.Object({ email: EMAIL, code: CODE });
export const ResendVerificationBody = Type.Object({ email: EMAIL });
export const CreateInviteBody = Type.Object({
  role: ROLE,
  email: Type.Optional(Type.Union([Type.String({ maxLength: 254 }), Type.Null()])),
  expiresInHours: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
});
export const AddMemberBody = Type.Object({ email: Type.String({ minLength: 1, maxLength: 254 }), role: ROLE });
export const ChangeRoleBody = Type.Object({ role: ROLE });
export const UpdateNameBody = Type.Object({ name: Type.String({ minLength: 1, maxLength: 60 }) });
export const UpdateEmailBody = Type.Object({ email: EMAIL });
export const ConfirmEmailBody = Type.Object({ code: CODE });
export const ChangePasswordBody = Type.Object({ currentPassword: PASSWORD, newPassword: PASSWORD });
export const SidebarPositionBody = Type.Object({
  position: Type.Union([Type.Literal("left"), Type.Literal("right"), Type.Literal("top"), Type.Literal("bottom")]),
});
export const ThemeBody = Type.Object({
  theme: Type.Union([Type.Literal("light"), Type.Literal("dark")]),
});
export const BoardBackgroundBody = Type.Object({
  color: Type.Optional(Type.Union([Type.String({ maxLength: 32 }), Type.Null()])),
  pattern: Type.Union([
    Type.Literal("none"),
    Type.Literal("dots"),
    Type.Literal("grid"),
    Type.Literal("lines"),
  ]),
});
export const WidgetResponseBody = Type.Object({ kind: Type.String({ minLength: 1 }) });
export const ElementsBatchBody = Type.Object({ elements: Type.Array(Type.Unknown(), { minItems: 1 }) });

export const UserIdParams = Type.Object({ userId: Type.String({ minLength: 1 }) });

export const MultipartUploadInitBody = Type.Object({
  filename: Type.String({ minLength: 1, maxLength: 500 }),
  mime: Type.String({ minLength: 1, maxLength: 200 }),
  kind: Type.Union([Type.Literal("image"), Type.Literal("audio"), Type.Literal("video")]),
  size: Type.Integer({ minimum: 1 }),
  durationMs: Type.Optional(Type.Union([Type.Number({ minimum: 0 }), Type.Null()])),
});

export const MultipartUploadParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  sessionId: Type.String({ minLength: 1 }),
});

export const MultipartUploadPartParams = Type.Object({
  boardId: Type.String({ minLength: 1 }),
  sessionId: Type.String({ minLength: 1 }),
  partNumber: Type.Integer({ minimum: 1, maximum: 10_000 }),
});
