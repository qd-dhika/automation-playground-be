import express, { Router } from 'express';
import { requireAdmin } from '../middleware/auth';
import { blockDemo, blockDemoOnBuiltIn } from '../middleware/demo';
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
  reset,
} from '../controllers/admin.controller';

const router = Router();

router.use(requireAdmin);

router.get('/stats', stats);
router.post(
  '/uploads',
  blockDemo,
  express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: MAX_UPLOAD_BYTES }),
  uploadImage,
);
router.get('/products', listProducts);
router.post('/products', createProduct);
router.put('/products/:id', blockDemoOnBuiltIn, updateProduct);
router.delete('/products/:id', blockDemoOnBuiltIn, deleteProduct);
router.get('/users', listUsers);
router.put('/users/:id', blockDemo, updateUser);
router.delete('/users/:id', blockDemo, deleteUser);
router.get('/orders', listOrders);
router.put('/orders/:id', updateOrder);
router.post('/reset', blockDemo, reset);

export default router;
