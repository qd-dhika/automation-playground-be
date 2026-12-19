import { readdir, unlink } from 'fs/promises';
import path from 'path';
import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma/client';
import { CATEGORY_NAMES, DEMO_ACCOUNTS, restoreCatalog, restoreReviews } from './demoData';
import { restoreCoupons } from './coupons';
import { comparePassword, hashPassword } from './password';
import { UPLOAD_DIR } from './uploads';

type DemoAccount = (typeof DEMO_ACCOUNTS)[number];

const fullAccount = ({ name, role }: DemoAccount, password: string) => ({
  name,
  role,
  password,
  isDemo: true,
  isActive: true,
  deletedAt: null,
  avatarUrl: null,
});

// Run on server start. An account that someone else registered under a demo address is taken over;
// an existing demo account only gets its password and role back.
export async function ensureDemoAccounts(): Promise<void> {
  for (const account of DEMO_ACCOUNTS) {
    const { email, role, password } = account;
    const user = await prisma.user.findUnique({ where: { email } });
    if (user?.isDemo && user.role === role && (await comparePassword(password, user.password))) continue;

    const hashed = await hashPassword(password);
    if (user?.isDemo) {
      await prisma.user.update({ where: { id: user.id }, data: { password: hashed, role } });
    } else {
      const data = fullAccount(account, hashed);
      await prisma.user.upsert({ where: { email }, update: data, create: { email, ...data } });
    }
  }
}

async function resetDatabase(tx: Prisma.TransactionClient, accounts: (DemoAccount & { hashed: string })[]) {
  // Readers carry on; anyone writing (a checkout in progress) waits until the reset is committed
  // and then finds their cart gone. Same table order as a checkout, to avoid deadlocks.
  await tx.$executeRawUnsafe(
    'LOCK TABLE cart_items, products, coupons, orders, users, order_items, refresh_tokens, categories IN EXCLUSIVE MODE',
  );

  const mainAdmin = { role: 'admin', isDemo: false } as const;
  await tx.review.deleteMany();
  await tx.orderItem.deleteMany();
  await tx.order.deleteMany();
  await tx.cartItem.deleteMany();
  await tx.refreshToken.deleteMany({ where: { user: { NOT: mainAdmin } } });
  await tx.user.deleteMany({ where: { NOT: mainAdmin, email: { notIn: accounts.map((a) => a.email) } } });
  await tx.user.updateMany({ data: { avatarUrl: null } });

  await restoreCoupons(tx);
  const productIds = await restoreCatalog(tx);
  await tx.product.deleteMany({ where: { id: { notIn: productIds } } });
  await tx.category.deleteMany({ where: { name: { notIn: CATEGORY_NAMES } } });

  for (const account of accounts) {
    const data = fullAccount(account, account.hashed);
    await tx.user.upsert({ where: { email: account.email }, update: data, create: { email: account.email, ...data } });
  }
  await restoreReviews(tx);
}

// All or nothing: the database changes are one transaction, and files are removed only after it
export async function resetDemoData(): Promise<void> {
  const accounts = await Promise.all(
    DEMO_ACCOUNTS.map(async (account) => ({ ...account, hashed: await hashPassword(account.password) })),
  );
  const uploads = await readdir(UPLOAD_DIR, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });

  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$transaction((tx) => resetDatabase(tx, accounts), { maxWait: 10_000, timeout: 60_000 });
      break;
    } catch (err) {
      // P2034: chosen as the victim of a deadlock, nothing was changed
      if ((err as { code?: string }).code !== 'P2034' || attempt === 3) throw err;
    }
  }

  for (const file of uploads) {
    if (file.isFile()) await unlink(path.join(UPLOAD_DIR, file.name)).catch(() => {});
  }
}
