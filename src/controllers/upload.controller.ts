import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth';
import { imageExtension, UPLOAD_DIR } from '../lib/uploads';

export async function uploadImage(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const data = Buffer.isBuffer(req.body) ? req.body : null;
    const ext = data && imageExtension(data);
    if (!data || !ext) {
      res.status(400).json({ error: 'Only JPG, PNG or WebP images are allowed' });
      return;
    }
    const name = `${randomUUID()}.${ext}`;
    await mkdir(UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(UPLOAD_DIR, name), data);
    res.status(201).json({ data: { url: `/api/uploads/${name}` } });
  } catch (err) {
    next(err);
  }
}
