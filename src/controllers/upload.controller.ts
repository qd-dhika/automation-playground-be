import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth';
import { saveImage } from '../lib/uploads';

export async function uploadImage(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const url = await saveImage(req.body);
    if (!url) {
      res.status(400).json({ error: 'Only JPG, PNG or WebP images are allowed' });
      return;
    }
    res.status(201).json({ data: { url } });
  } catch (err) {
    next(err);
  }
}
