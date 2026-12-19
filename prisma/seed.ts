import { PrismaClient, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { restoreCoupons } from '../src/lib/coupons';
import { DEMO_ACCOUNTS, restoreCatalog, restoreReviews } from '../src/lib/demoData';

const prisma = new PrismaClient();

// Safe to run again: existing accounts are left alone and products are updated in place,
// so orders keep their references
async function main() {
  // The main admin's real password comes from the environment. Without it, only a local or test
  // database gets one with a well-known password.
  const adminPassword = process.env.ADMIN_PASSWORD
    || (process.env.NODE_ENV === 'production' ? undefined : 'Admin123!');
  if (adminPassword) {
    await prisma.user.upsert({
      where: { email: 'admin@example.com' },
      update: {},
      create: {
        name: 'Admin User',
        email: 'admin@example.com',
        password: await bcrypt.hash(adminPassword, 12),
        role: Role.admin,
      },
    });
  } else {
    console.warn('ADMIN_PASSWORD is not set: no main admin created');
  }

  for (const { password, ...account } of DEMO_ACCOUNTS) {
    await prisma.user.upsert({
      where: { email: account.email },
      update: { isDemo: true },
      create: { ...account, password: await bcrypt.hash(password, 12), isDemo: true },
    });
  }

  await restoreCatalog(prisma, { adoptByName: true });
  // Only adds missing coupons and puts the seeded ones back; coupons made by hand are kept
  await restoreCoupons(prisma, { removeOthers: false });
  await restoreReviews(prisma);

  console.log('Seed complete');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
