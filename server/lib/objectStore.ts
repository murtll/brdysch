import { Transform } from "node:stream";
import type { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { config } from "./config";

/** Objects are namespaced by board so deleting a board can drop everything under one prefix. */
export function uploadObjectKey(boardId: string, filename: string): string {
  return `boards/${boardId}/${filename}`;
}

export function boardObjectPrefix(boardId: string): string {
  return `boards/${boardId}/`;
}

/** Avatars live under a per-user prefix so a replacement or account deletion can drop them. */
export function avatarObjectKey(userId: string, id: string, ext: string): string {
  return `avatars/${userId}/${id}.${ext}`;
}

export function avatarObjectPrefix(userId: string): string {
  return `avatars/${userId}/`;
}

export class UploadTooLargeError extends Error {
  constructor() {
    super("Upload exceeds the size limit");
    this.name = "UploadTooLargeError";
  }
}

/** Classifies the S3 errors the HTTP layer cares about; anything else is an internal failure. */
export function classifyObjectError(error: unknown): "not_found" | "invalid_range" | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as { name?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } };
  const name = typeof candidate.name === "string" ? candidate.name : candidate.Code;
  const status = candidate.$metadata?.httpStatusCode;
  if (name === "NoSuchKey" || name === "NotFound" || status === 404) return "not_found";
  if (name === "InvalidRange" || status === 416) return "invalid_range";
  return null;
}

let cachedClient: S3Client | null = null;

export function s3Client(): S3Client {
  if (cachedClient === null) {
    cachedClient = new S3Client({
      endpoint: config.s3.endpoint,
      region: config.s3.region,
      forcePathStyle: config.s3.forcePathStyle,
      credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
      // RustFS (and most S3-compatible stores) reject the SDK's default streaming checksum trailers.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }
  return cachedClient;
}

/** Creates the bucket on first boot; safe to call repeatedly. */
export async function ensureBucket(): Promise<void> {
  const Bucket = config.s3.bucket;
  try {
    await s3Client().send(new HeadBucketCommand({ Bucket }));
    return;
  } catch (error) {
    if (classifyObjectError(error) !== "not_found") throw error;
  }
  try {
    await s3Client().send(new CreateBucketCommand({ Bucket }));
  } catch (error) {
    const candidate = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
    const name = typeof candidate.name === "string" ? candidate.name : "";
    if (name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists" || candidate.$metadata?.httpStatusCode === 409) {
      return;
    }
    throw error;
  }
}

export async function putObjectStream(input: {
  key: string;
  body: Readable;
  mime: string;
  maxBytes: number;
}): Promise<{ size: number }> {
  let size = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null, data?: Buffer) => void) {
      size += chunk.length;
      if (size > input.maxBytes) {
        callback(new UploadTooLargeError());
        return;
      }
      callback(null, chunk);
    },
  });
  input.body.once("error", (error) => limiter.destroy(error));
  limiter.once("error", () => input.body.destroy());
  input.body.pipe(limiter);

  const upload = new Upload({
    client: s3Client(),
    queueSize: 4,
    partSize: 8 * 1024 * 1024,
    leavePartsOnError: false,
    params: {
      Bucket: config.s3.bucket,
      Key: input.key,
      Body: limiter,
      ContentType: input.mime,
    },
  });
  try {
    await upload.done();
  } catch (error) {
    if (error instanceof UploadTooLargeError) throw error;
    if (limiter.errored instanceof UploadTooLargeError) throw limiter.errored;
    throw error;
  }
  return { size };
}

export interface ObjectMeta {
  contentLength: number | null;
  contentType: string | null;
  contentRange: string | null;
  etag: string | null;
  lastModified: Date | null;
}

export interface OpenObject {
  body: Readable;
  meta: ObjectMeta;
}

export type OpenObjectResult =
  | { ok: true; object: OpenObject }
  | { ok: false; reason: "not_found" | "invalid_range" };

function metaFrom(value: {
  ContentLength?: number;
  ContentType?: string;
  ContentRange?: string;
  ETag?: string;
  LastModified?: Date;
}): ObjectMeta {
  return {
    contentLength: value.ContentLength ?? null,
    contentType: value.ContentType ?? null,
    contentRange: value.ContentRange ?? null,
    etag: value.ETag ?? null,
    lastModified: value.LastModified ?? null,
  };
}

export async function openObjectStream(
  key: string,
  options: { range?: string; ifRange?: string } = {},
): Promise<OpenObjectResult> {
  try {
    const result = await s3Client().send(
      new GetObjectCommand({
        Bucket: config.s3.bucket,
        Key: key,
        ...(options.range === undefined ? {} : { Range: options.range }),
        ...(options.ifRange === undefined ? {} : { IfRange: options.ifRange }),
      }),
    );
    const body = result.Body as { pipe?: unknown } | undefined;
    if (typeof body?.pipe !== "function") throw new Error("Object storage returned no stream");
    return { ok: true, object: { body: body as Readable, meta: metaFrom(result) } };
  } catch (error) {
    const reason = classifyObjectError(error);
    if (reason === "not_found") return { ok: false, reason };
    if (reason === "invalid_range") return { ok: false, reason };
    throw error;
  }
}

export async function headObject(key: string): Promise<ObjectMeta | null> {
  try {
    const result = await s3Client().send(new HeadObjectCommand({ Bucket: config.s3.bucket, Key: key }));
    return metaFrom(result);
  } catch (error) {
    if (classifyObjectError(error) === "not_found") return null;
    throw error;
  }
}

/** Server-side copy within the bucket (used when duplicating a board keeps its uploads). */
export async function copyObject(sourceKey: string, destinationKey: string): Promise<void> {
  const encoded = sourceKey.split("/").map(encodeURIComponent).join("/");
  await s3Client().send(
    new CopyObjectCommand({
      Bucket: config.s3.bucket,
      CopySource: `${config.s3.bucket}/${encoded}`,
      Key: destinationKey,
    }),
  );
}

export async function deleteObject(key: string): Promise<void> {
  await s3Client().send(new DeleteObjectCommand({ Bucket: config.s3.bucket, Key: key }));
}

/** Removes every object under a board prefix (used when the board itself is deleted). */
export async function deleteObjectsByPrefix(prefix: string): Promise<number> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const listed = await s3Client().send(
      new ListObjectsV2Command({
        Bucket: config.s3.bucket,
        Prefix: prefix,
        ...(token === undefined ? {} : { ContinuationToken: token }),
      }),
    );
    for (const item of listed.Contents ?? []) {
      if (typeof item.Key === "string") keys.push(item.Key);
    }
    token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (token !== undefined);

  for (let offset = 0; offset < keys.length; offset += 1000) {
    const batch = keys.slice(offset, offset + 1000).map((Key) => ({ Key }));
    if (batch.length === 0) continue;
    await s3Client().send(
      new DeleteObjectsCommand({
        Bucket: config.s3.bucket,
        Delete: { Objects: batch, Quiet: true },
      }),
    );
  }
  return keys.length;
}

export async function createMultipartUpload(input: { key: string; mime: string }): Promise<string> {
  const result = await s3Client().send(
    new CreateMultipartUploadCommand({
      Bucket: config.s3.bucket,
      Key: input.key,
      ContentType: input.mime,
    }),
  );
  if (!result.UploadId) throw new Error("Object storage returned no UploadId");
  return result.UploadId;
}

export async function uploadObjectPart(input: {
  key: string;
  uploadId: string;
  partNumber: number;
  body: Buffer;
}): Promise<{ etag: string }> {
  const result = await s3Client().send(
    new UploadPartCommand({
      Bucket: config.s3.bucket,
      Key: input.key,
      UploadId: input.uploadId,
      PartNumber: input.partNumber,
      Body: input.body,
      ContentLength: input.body.length,
    }),
  );
  if (!result.ETag) throw new Error("Object storage returned no ETag");
  return { etag: result.ETag };
}

export async function completeMultipartUpload(input: {
  key: string;
  uploadId: string;
  parts: readonly { partNumber: number; etag: string }[];
}): Promise<void> {
  const sorted = [...input.parts].sort((a, b) => a.partNumber - b.partNumber);
  await s3Client().send(
    new CompleteMultipartUploadCommand({
      Bucket: config.s3.bucket,
      Key: input.key,
      UploadId: input.uploadId,
      MultipartUpload: {
        Parts: sorted.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
      },
    }),
  );
}

export async function abortMultipartUpload(input: { key: string; uploadId: string }): Promise<void> {
  await s3Client().send(
    new AbortMultipartUploadCommand({
      Bucket: config.s3.bucket,
      Key: input.key,
      UploadId: input.uploadId,
    }),
  );
}
