import { randomUUID } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import path from 'path';

export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

// The type is read from the file's first bytes, never from the name or header the client sent
export function imageExtension(data: Buffer): 'png' | 'jpg' | 'webp' | null {
  const hex = data.subarray(0, 12).toString('hex');
  if (hex.startsWith('89504e470d0a1a0a')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (hex.startsWith('52494646') && hex.slice(16) === '57454250') return 'webp';
  return null;
}

// Returns the public URL of the stored file, or null when the body is not an accepted image
export async function saveImage(body: unknown): Promise<string | null> {
  if (!Buffer.isBuffer(body)) return null;
  const ext = imageExtension(body);
  if (!ext) return null;
  const name = `${randomUUID()}.${ext}`;
  await mkdir(UPLOAD_DIR, { recursive: true });
  await writeFile(path.join(UPLOAD_DIR, name), body);
  return `/api/uploads/${name}`;
}

// A file that is already gone is not an error
export async function removeUpload(url: string): Promise<void> {
  await unlink(path.join(UPLOAD_DIR, path.basename(url))).catch(() => {});
}
