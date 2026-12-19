import bcrypt from 'bcryptjs';
import { Role } from '@prisma/client';
import { prisma } from '../prisma/client';
import { resetDemoData } from './reset';

// For CI and local runs only: the public site never sets ENABLE_TEST_API
export const testApiEnabled = () => process.env.ENABLE_TEST_API === 'true';

// Starting state: seed catalog, both demo accounts, and a main admin (ADMIN_PASSWORD, or the
// well-known local password). Works on an empty database as well as on a used one.
export async function resetForTests(): Promise<void> {
  await resetDemoData();
  const password = process.env.ADMIN_PASSWORD || 'Admin123!';
  await prisma.user.upsert({
    where: { email: 'admin@example.com' },
    update: { password: await bcrypt.hash(password, 10), role: Role.admin, isActive: true, deletedAt: null },
    create: { name: 'Admin User', email: 'admin@example.com', password: await bcrypt.hash(password, 10), role: Role.admin },
  });
}
