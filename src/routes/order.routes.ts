import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { checkout, listOrders, getOrder, getInvoice } from '../controllers/order.controller';

const router = Router();
router.use(requireAuth);
router.post('/', checkout);
router.get('/', listOrders);
router.get('/:id', getOrder);
router.get('/:id/invoice', getInvoice);

export default router;
