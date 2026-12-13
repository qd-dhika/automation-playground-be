import express, { Router } from 'express';
import { requireAdmin } from '../middleware/auth';
import { uploadImage } from '../controllers/upload.controller';
import { MAX_UPLOAD_BYTES } from '../lib/uploads';
import {
  stats,
  listProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  listUsers,
  updateUser,
  deleteUser,
  listOrders,
  updateOrder,
} from '../controllers/admin.controller';

const router = Router();

router.use(requireAdmin);

router.get('/stats', stats);
router.post(
  '/uploads',
  express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: MAX_UPLOAD_BYTES }),
  uploadImage,
);
router.get('/products', listProducts);
router.post('/products', createProduct);
router.put('/products/:id', updateProduct);
router.delete('/products/:id', deleteProduct);
router.get('/users', listUsers);
router.put('/users/:id', updateUser);
router.delete('/users/:id', deleteUser);
router.get('/orders', listOrders);
router.put('/orders/:id', updateOrder);

export default router;
