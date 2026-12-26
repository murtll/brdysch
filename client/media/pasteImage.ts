import type { Vec2 } from "@shared/canvas";
import { DEFAULT_SIZE, MIN_SIZE } from "@shared/elements";
import type { Id } from "@shared/types";
import { uploadErrorMessage } from "@/media/uploadMedia";

export const PASTED_IMAGE_MAX_SIDE = 640;
const PASTE_CASCADE_OFFSET = 24;

const IMAGE_MIME_EXTENSION: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export function isPasteableImageMime(mime: string): boolean {
  return IMAGE_MIME_EXTENSION[mime.toLowerCase()] !== undefined;
}

export interface ClipboardFileItem {
  kind: string;
  getAsFile(): File | null;
}

export interface ClipboardFilePayload {
  files?: ArrayLike<File> | null;
  items?: ArrayLike<ClipboardFileItem> | null;
}

/** Image files from a clipboard payload; `items` are preferred because some browsers leave `files` empty. */
export function clipboardImageFiles(data: ClipboardFilePayload | null | undefined): File[] {
  if (!data) return [];
  const files: File[] = [];
  const seen = new Set<File>();
  const add = (file: File | null): void => {
    if (file === null || seen.has(file) || !isPasteableImageMime(file.type)) return;
    seen.add(file);
    files.push(file);
  };
  if (data.items) {
    for (let index = 0; index < data.items.length; index += 1) {
      const item = data.items[index];
      if (item?.kind === "file") add(item.getAsFile());
    }
  }
  if (files.length === 0 && data.files) {
    for (let index = 0; index < data.files.length; index += 1) add(data.files[index] ?? null);
  }
  return files;
}

/** Pasted screenshots keep their aspect, shrink to PASTED_IMAGE_MAX_SIDE and scale up to MIN_SIZE together. */
export function pastedImageSize(naturalW: number, naturalH: number): { w: number; h: number } {
  const fallback = DEFAULT_SIZE.image;
  const valid = Number.isFinite(naturalW) && naturalW > 0 && Number.isFinite(naturalH) && naturalH > 0;
  let w = valid ? naturalW : fallback.w;
  let h = valid ? naturalH : fallback.h;
  const shrink = Math.min(1, PASTED_IMAGE_MAX_SIDE / Math.max(w, h));
  w *= shrink;
  h *= shrink;
  const min = MIN_SIZE.image;
  const grow = Math.max(1, min.w / Math.max(1, w), min.h / Math.max(1, h));
  w *= grow;
  h *= grow;
  return { w: Math.round(w), h: Math.round(h) };
}

export function clipboardImageFilename(file: File): string {
  const name = file.name.trim();
  if (name.length > 0) return name;
  return `pasted.${IMAGE_MIME_EXTENSION[file.type.toLowerCase()] ?? "png"}`;
}

export function pastedImageAlt(file: File): string {
  const name = file.name.trim();
  if (name.length === 0 || /^(image|screenshot|pasted)\./i.test(name)) return "Pasted image";
  return name;
}

export interface PastedImageUpload {
  id: Id;
  url: string;
}

export interface ImagePlaceholderInfo {
  id: Id;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  file: File;
}

export interface PasteImageInput {
  boardId: Id;
  files: readonly File[];
  /** World point the first image is centred on; additional images cascade down-right. */
  world: Vec2;
  measure(file: File): Promise<{ w: number; h: number }>;
  upload(
    boardId: Id,
    file: File,
    filename: string,
    onProgress?: (fraction: number) => void,
  ): Promise<PastedImageUpload>;
  create(input: {
    x: number;
    y: number;
    w: number;
    h: number;
    uploadId: Id;
    url: string;
    naturalW: number;
    naturalH: number;
    alt: string;
  }): Id | "";
  onPlaceholderStart?(placeholder: ImagePlaceholderInfo): void;
  onPlaceholderProgress?(id: Id, fraction: number): void;
  onPlaceholderEnd?(id: Id): void;
  onError?(message: string): void;
}

/** Measures all clipboard images, shows placeholders immediately, then uploads each and creates its element. */
export async function pasteImagesIntoBoard(input: PasteImageInput): Promise<Id[]> {
  const prepared = await Promise.all(
    input.files.map(async (file, index) => {
      const measured = await input.measure(file).catch(() => ({ w: 0, h: 0 }));
      const naturalW = measured.w > 0 ? measured.w : DEFAULT_SIZE.image.w;
      const naturalH = measured.h > 0 ? measured.h : DEFAULT_SIZE.image.h;
      const size = pastedImageSize(naturalW, naturalH);
      const offset = index * PASTE_CASCADE_OFFSET;
      const x = input.world.x - size.w / 2 + offset;
      const y = input.world.y - size.h / 2 + offset;
      const placeholderId = `upload-${index}-${Math.random().toString(36).slice(2, 10)}`;
      const alt = pastedImageAlt(file);
      input.onPlaceholderStart?.({
        id: placeholderId,
        x,
        y,
        w: size.w,
        h: size.h,
        label: alt,
        file,
      });
      return { file, x, y, w: size.w, h: size.h, naturalW, naturalH, alt, placeholderId };
    }),
  );

  const created: Id[] = [];
  for (const item of prepared) {
    try {
      const upload = await input.upload(
        input.boardId,
        item.file,
        clipboardImageFilename(item.file),
        (fraction) => input.onPlaceholderProgress?.(item.placeholderId, fraction),
      );
      const id = input.create({
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        uploadId: upload.id,
        url: upload.url,
        naturalW: item.naturalW,
        naturalH: item.naturalH,
        alt: item.alt,
      });
      if (id !== "") created.push(id);
    } catch (error) {
      input.onError?.(uploadErrorMessage(error));
    } finally {
      input.onPlaceholderEnd?.(item.placeholderId);
    }
  }
  return created;
}
