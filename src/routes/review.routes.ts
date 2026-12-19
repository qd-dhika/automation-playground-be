import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { optionalAuth } from '../middleware/optionalAuth';
import { addReview, editReview, listProductReviews, removeReview } from '../controllers/review.controller';

const router = Router();

router.get('/products/:id/reviews', optionalAuth, listProductReviews);
router.post('/products/:id/reviews', requireAuth, addReview);
router.put('/reviews/:id', requireAuth, editReview);
router.delete('/reviews/:id', requireAuth, removeReview);

export default router;
