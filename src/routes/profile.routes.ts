import express, { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { blockDemo } from '../middleware/demo';
import { getMyProfile, updateMyProfile, changeMyPassword, uploadAvatar } from '../controllers/profile.controller';
import { MAX_UPLOAD_BYTES } from '../lib/uploads';

const router = Router();
router.use(requireAuth);
router.get('/', getMyProfile);
router.put('/', updateMyProfile);
router.put('/password', changeMyPassword);
// Every content type is read: the file's first bytes decide, not the header
router.post('/avatar', (req, res, next) => (req as { user?: { role: string } }).user?.role === 'admin' ? blockDemo(req, res, next) : next(), express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }), uploadAvatar);

export default router;
