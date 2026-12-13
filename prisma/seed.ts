import { PrismaClient, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const categories = await Promise.all([
    prisma.category.upsert({ where: { name: 'Electronics' }, update: {}, create: { name: 'Electronics' } }),
    prisma.category.upsert({ where: { name: 'Clothing' }, update: {}, create: { name: 'Clothing' } }),
    prisma.category.upsert({ where: { name: 'Books' }, update: {}, create: { name: 'Books' } }),
    prisma.category.upsert({ where: { name: 'Home & Kitchen' }, update: {}, create: { name: 'Home & Kitchen' } }),
    prisma.category.upsert({ where: { name: 'Sports' }, update: {}, create: { name: 'Sports' } }),
  ]);

  const adminPassword = await bcrypt.hash('Admin123!', 12);
  const userPassword = await bcrypt.hash('User123!', 12);

  await prisma.user.upsert({
    where: { email: 'admin@example.com' },
    update: {},
    create: { name: 'Admin User', email: 'admin@example.com', password: adminPassword, role: Role.admin },
  });

  await prisma.user.upsert({
    where: { email: 'user@example.com' },
    update: {},
    create: { name: 'Regular User', email: 'user@example.com', password: userPassword, role: Role.user },
  });

  const productData = [
    { name: 'Wireless Headphones', description: 'Premium noise-cancelling wireless headphones', price: 199.99, stock: 50, categoryId: categories[0].id },
    { name: 'Mechanical Keyboard', description: 'RGB mechanical gaming keyboard', price: 89.99, stock: 30, categoryId: categories[0].id },
    { name: 'USB-C Hub', description: '7-in-1 USB-C multiport hub', price: 45.99, stock: 100, categoryId: categories[0].id },
    { name: 'Running Shoes', description: 'Lightweight breathable running shoes', price: 79.99, stock: 60, categoryId: categories[4].id },
    { name: 'Yoga Mat', description: 'Non-slip eco-friendly yoga mat', price: 29.99, stock: 80, categoryId: categories[4].id },
    { name: 'Cotton T-Shirt', description: '100% organic cotton basic tee', price: 19.99, stock: 200, categoryId: categories[1].id },
    { name: 'Denim Jacket', description: 'Classic slim-fit denim jacket', price: 59.99, stock: 45, categoryId: categories[1].id },
    { name: 'Clean Code', description: 'A handbook of agile software craftsmanship', price: 35.99, stock: 25, categoryId: categories[2].id },
    { name: 'The Pragmatic Programmer', description: 'Your journey to mastery', price: 39.99, stock: 20, categoryId: categories[2].id },
    { name: 'Coffee Maker', description: 'Programmable 12-cup drip coffee maker', price: 49.99, stock: 35, categoryId: categories[3].id },
    { name: 'Air Fryer', description: '5.8-quart digital air fryer', price: 89.99, stock: 40, categoryId: categories[3].id },
    { name: 'Bluetooth Speaker', description: 'Portable waterproof bluetooth speaker', price: 59.99, stock: 70, categoryId: categories[0].id },
    { name: 'Smart Watch', description: 'Fitness-ready smart watch with heart rate tracking', price: 129.99, stock: 40, categoryId: categories[0].id },
    { name: 'Wireless Mouse', description: 'Ergonomic silent wireless mouse', price: 24.99, stock: 120, categoryId: categories[0].id },
    { name: 'Portable Power Bank', description: '20000mAh fast-charging power bank', price: 34.99, stock: 90, categoryId: categories[0].id },
    { name: 'Instant Camera', description: 'Compact instant camera with auto exposure', price: 74.99, stock: 25, categoryId: categories[0].id },
    { name: 'Desk Lamp', description: 'Dimmable LED desk lamp with three colour modes', price: 39.99, stock: 55, categoryId: categories[0].id },
    { name: 'Hooded Sweatshirt', description: 'Soft fleece pullover hoodie', price: 44.99, stock: 75, categoryId: categories[1].id },
    { name: 'Slim Chino Pants', description: 'Stretch cotton slim-fit chinos', price: 49.99, stock: 65, categoryId: categories[1].id },
    { name: 'Canvas Sneakers', description: 'Everyday low-top canvas sneakers', price: 39.99, stock: 85, categoryId: categories[1].id },
    { name: 'Leather Backpack', description: 'Full-grain leather daypack with laptop sleeve', price: 89.99, stock: 30, categoryId: categories[1].id },
    { name: 'Wool Beanie', description: 'Warm ribbed merino wool beanie', price: 17.99, stock: 150, categoryId: categories[1].id },
    { name: 'The Quiet Garden', description: 'A gentle novel about slowing down', price: 16.99, stock: 45, categoryId: categories[2].id },
    { name: 'Cooking at Home', description: 'Simple everyday recipes for busy people', price: 27.99, stock: 35, categoryId: categories[2].id },
    { name: 'Cast Iron Skillet', description: 'Pre-seasoned 10-inch cast iron pan', price: 32.99, stock: 50, categoryId: categories[3].id },
    { name: 'Ceramic Mug Set', description: 'Set of four stoneware mugs', price: 22.99, stock: 110, categoryId: categories[3].id },
    { name: 'Electric Kettle', description: '1.7 litre stainless steel kettle with auto shut-off', price: 36.99, stock: 60, categoryId: categories[3].id },
    { name: 'Blender', description: 'High-speed blender for smoothies and soups', price: 54.99, stock: 40, categoryId: categories[3].id },
    { name: 'Dumbbell Set', description: 'Pair of adjustable neoprene dumbbells', price: 64.99, stock: 30, categoryId: categories[4].id },
    { name: 'Insulated Water Bottle', description: '750ml bottle that keeps drinks cold for 24 hours', price: 21.99, stock: 140, categoryId: categories[4].id },
    { name: 'Tennis Racket', description: 'Lightweight graphite racket', price: 84.99, stock: 20, categoryId: categories[4].id },
    { name: 'Football', description: 'Match-quality size 5 football', price: 25.99, stock: 95, categoryId: categories[4].id },
  ];

  // Safe to run again: existing products are updated in place, so orders keep their references
  for (const product of productData) {
    const slug = product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const data = { ...product, imageUrl: `/products/${slug}.jpg` };
    const existing = await prisma.product.findFirst({ where: { name: product.name } });
    if (existing) {
      await prisma.product.update({ where: { id: existing.id }, data: { ...data, isActive: true, deletedAt: null } });
    } else {
      await prisma.product.create({ data });
    }
  }

  console.log('Seed complete');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
