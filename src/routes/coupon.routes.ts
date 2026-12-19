import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { validateCouponCode } from '../controllers/coupon.controller';

const router = Router();
router.use(requireAuth);
router.post('/validate', validateCouponCode);

export default router;
