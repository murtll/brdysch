// One-shot migration: copies files from the legacy DATA_DIR/uploads directory into object storage
// under boards/<boardId>/<filename>, then removes the local copies. Safe to re-run.
import { createReadStream } from "node:fs";
import { access, readdir, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { MAX_UPLOAD_BYTES } from "../shared/constants";
import { applyMigrations, closeDb, query } from "../server/db/index";
import { config } from "../server/lib/config";
import { ensureBucket, headObject, putObjectStream, uploadObjectKey } from "../server/lib/objectStore";

const legacyDir = resolve(process.cwd(), process.env["LEGACY_UPLOADS_DIR"]?.trim() || "./data/uploads");

interface UploadRow {
  board_id: string;
  filename: string;
  mime: string;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

await applyMigrations();
await ensureBucket();

const rows = await query<UploadRow>("SELECT board_id, filename, mime FROM uploads");
let migrated = 0;
let skipped = 0;
let missing = 0;

for (const row of rows) {
  const key = uploadObjectKey(row.board_id, row.filename);
  const localPath = resolve(legacyDir, row.filename);
  const alreadyInStore = (await headObject(key)) !== null;
  if (alreadyInStore) {
    if (await exists(localPath)) await unlink(localPath).catch(() => undefined);
    skipped += 1;
    continue;
  }
  if (!(await exists(localPath))) {
    console.warn(`missing legacy file for upload ${row.filename} (board ${row.board_id})`);
    missing += 1;
    continue;
  }
  await putObjectStream({
    key,
    body: createReadStream(localPath),
    mime: row.mime,
    maxBytes: MAX_UPLOAD_BYTES,
  });
  await unlink(localPath);
  migrated += 1;
}

// Report stray files that have no upload row rather than deleting them blindly.
let orphanFiles: string[] = [];
if (await exists(legacyDir)) {
  const filenames = new Set(rows.map((row) => row.filename));
  orphanFiles = (await readdir(legacyDir)).filter((name) => !filenames.has(name));
}

console.log(
  `Upload migration: ${migrated} uploaded to ${config.s3.endpoint}/${config.s3.bucket}, ${skipped} already present, ${missing} missing locally.`,
);
if (orphanFiles.length > 0) {
  console.log(`Left untouched (no upload row): ${orphanFiles.join(", ")}`);
}
await closeDb();
