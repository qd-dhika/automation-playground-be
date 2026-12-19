import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth';
import {
  getStats,
  adminListProducts,
  adminCreateProduct,
  adminUpdateProduct,
  adminDeleteProduct,
  adminListUsers,
  adminUpdateUser,
  adminDeleteUser,
  adminListOrders,
  adminUpdateOrder,
} from '../services/admin.service';
import { resetDemoData } from '../lib/reset';
import { prisma } from '../prisma/client';

function handleServiceError(err: unknown, res: Response, next: NextFunction) {
  const e = err as Error & { status?: number };
  if (e.status) {
    res.status(e.status).json({ error: e.message });
    return;
  }
  next(err);
}

export async function stats(_req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json({ data: await getStats() });
  } catch (err) {
    next(err);
  }
}

// Accepts an absolute http(s) URL or a path served by the frontend, e.g. /products/x.svg
const imagePath = z.union([z.url({ protocol: /^https?$/ }), z.string().regex(/^\/(?!\/)[\w\-./]+$/)]);

// The demo admin's password is public, so it may not point the storefront at an outside picture
const SHOP_PICTURE = /^\/products\/[\w-]+\.(jpg|png|svg|webp)$/;
const OUTSIDE_PICTURE = 'The demo admin can only use the shop pictures, such as /products/football.jpg';

const updateUserSchema = z.strictObject({
  isActive: z.boolean().optional(),
  role: z.enum(['user', 'admin']).optional(),
});

const orderStatus = z.enum(['pending', 'processing', 'shipped', 'delivered', 'cancelled']);

// Capped so that neither a value nor an order total overflows its database column
const price = z.number().positive().max(1_000_000);
const stock = z.number().int().min(0).max(1_000_000);

const createProductSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  price,
  stock,
  categoryId: z.uuid(),
  imageUrl: imagePath.optional(),
});

const updateProductSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  price: price.optional(),
  stock: stock.optional(),
  categoryId: z.string().uuid().optional(),
  imageUrl: imagePath.optional(),
  isActive: z.boolean().optional(),
});

export async function reset(_req: AuthRequest, res: Response, next: NextFunction) {
  try {
    await resetDemoData();
    res.json({ data: { message: 'Demo data has been reset' } });
  } catch (err) {
    next(err);
  }
}

export async function listProducts(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { products, meta } = await adminListProducts(req.query as Record<string, string>);
    res.json({ data: products, meta });
  } catch (err) {
    next(err);
  }
}

export async function createProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const parsed = createProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    const { imageUrl } = parsed.data;
    if (req.user!.isDemo && imageUrl && !SHOP_PICTURE.test(imageUrl)) {
      res.status(403).json({ error: OUTSIDE_PICTURE });
      return;
    }
    const product = await adminCreateProduct(parsed.data, req.user!.isDemo);
    res.status(201).json({ data: product });
  } catch (err) {
    handleServiceError(err, res, next);
  }
}

export async function updateProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const parsed = updateProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    const { imageUrl } = parsed.data;
    if (req.user!.isDemo && imageUrl && !SHOP_PICTURE.test(imageUrl)) {
      const current = await prisma.product.findUnique({ where: { id: req.params.id as string } });
      if (current && current.imageUrl !== imageUrl) {
        res.status(403).json({ error: OUTSIDE_PICTURE });
        return;
      }
    }
    const product = await adminUpdateProduct(req.params.id as string, parsed.data);
    res.json({ data: product });
  } catch (err) {
    handleServiceError(err, res, next);
  }
}

export async function deleteProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    await adminDeleteProduct(req.params.id as string);
    res.json({ data: { message: 'Product deleted' } });
  } catch (err) {
    handleServiceError(err, res, next);
  }
}

export async function listUsers(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { users, meta } = await adminListUsers(req.query as Record<string, string>, req.user!.isDemo);
    res.json({ data: users, meta });
  } catch (err) {
    next(err);
  }
}

export async function updateUser(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    const user = await adminUpdateUser(req.params.id as string, parsed.data);
    res.json({ data: user });
  } catch (err) {
    handleServiceError(err, res, next);
  }
}

export async function deleteUser(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    await adminDeleteUser(req.params.id as string);
    res.json({ data: { message: 'User deleted' } });
  } catch (err) {
    handleServiceError(err, res, next);
  }
}

export async function listOrders(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (req.query.status && !orderStatus.safeParse(req.query.status).success) {
      res.status(400).json({ error: 'Unknown order status' });
      return;
    }
    const { orders, meta } = await adminListOrders(req.query as Record<string, string>, req.user!.isDemo);
    res.json({ data: orders, meta });
  } catch (err) {
    next(err);
  }
}

export async function updateOrder(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const parsed = orderStatus.safeParse(req.body?.status);
    if (!parsed.success) {
      res.status(400).json({ error: 'A valid status is required' });
      return;
    }
    const order = await adminUpdateOrder(req.params.id as string, parsed.data);
    res.json({ data: order });
  } catch (err) {
    handleServiceError(err, res, next);
  }
}
