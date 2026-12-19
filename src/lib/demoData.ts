// The starting data of the shop, used by prisma/seed.ts and by the reset. Nothing from the app is
// imported here: the seed script runs without the server's environment.
import { Prisma, Role } from '@prisma/client';

export const CATEGORY_NAMES = ['Electronics', 'Clothing', 'Books', 'Home & Kitchen', 'Sports'];

// Shared with every tester, so their passwords are public
export const DEMO_ACCOUNTS = [
  { name: 'Regular User', email: 'user@example.com', password: 'User123!', role: Role.user },
  { name: 'Demo Admin', email: 'demo-admin@example.com', password: 'Demo123!', role: Role.admin },
];

export const SEED_PRODUCTS = [
  { name: 'Wireless Headphones', description: 'Premium noise-cancelling wireless headphones', price: 199.99, stock: 50, category: 'Electronics' },
  { name: 'Mechanical Keyboard', description: 'RGB mechanical gaming keyboard', price: 89.99, stock: 30, category: 'Electronics' },
  { name: 'USB-C Hub', description: '7-in-1 USB-C multiport hub', price: 45.99, stock: 100, category: 'Electronics' },
  { name: 'Running Shoes', description: 'Lightweight breathable running shoes', price: 79.99, stock: 60, category: 'Sports' },
  { name: 'Yoga Mat', description: 'Non-slip eco-friendly yoga mat', price: 29.99, stock: 80, category: 'Sports' },
  { name: 'Cotton T-Shirt', description: '100% organic cotton basic tee', price: 19.99, stock: 200, category: 'Clothing' },
  { name: 'Denim Jacket', description: 'Classic slim-fit denim jacket', price: 59.99, stock: 45, category: 'Clothing' },
  { name: 'Clean Code', description: 'A handbook of agile software craftsmanship', price: 35.99, stock: 25, category: 'Books' },
  { name: 'The Pragmatic Programmer', description: 'Your journey to mastery', price: 39.99, stock: 20, category: 'Books' },
  { name: 'Coffee Maker', description: 'Programmable 12-cup drip coffee maker', price: 49.99, stock: 35, category: 'Home & Kitchen' },
  { name: 'Air Fryer', description: '5.8-quart digital air fryer', price: 89.99, stock: 40, category: 'Home & Kitchen' },
  { name: 'Bluetooth Speaker', description: 'Portable waterproof bluetooth speaker', price: 59.99, stock: 70, category: 'Electronics' },
  { name: 'Smart Watch', description: 'Fitness-ready smart watch with heart rate tracking', price: 129.99, stock: 40, category: 'Electronics' },
  { name: 'Wireless Mouse', description: 'Ergonomic silent wireless mouse', price: 24.99, stock: 120, category: 'Electronics' },
  { name: 'Portable Power Bank', description: '20000mAh fast-charging power bank', price: 34.99, stock: 90, category: 'Electronics' },
  { name: 'Instant Camera', description: 'Compact instant camera with auto exposure', price: 74.99, stock: 25, category: 'Electronics' },
  { name: 'Desk Lamp', description: 'Dimmable LED desk lamp with three colour modes', price: 39.99, stock: 55, category: 'Electronics' },
  { name: 'Hooded Sweatshirt', description: 'Soft fleece pullover hoodie', price: 44.99, stock: 75, category: 'Clothing' },
  { name: 'Slim Chino Pants', description: 'Stretch cotton slim-fit chinos', price: 49.99, stock: 65, category: 'Clothing' },
  { name: 'Canvas Sneakers', description: 'Everyday low-top canvas sneakers', price: 39.99, stock: 85, category: 'Clothing' },
  { name: 'Leather Backpack', description: 'Full-grain leather daypack with laptop sleeve', price: 89.99, stock: 30, category: 'Clothing' },
  { name: 'Wool Beanie', description: 'Warm ribbed merino wool beanie', price: 17.99, stock: 150, category: 'Clothing' },
  { name: 'The Quiet Garden', description: 'A gentle novel about slowing down', price: 16.99, stock: 45, category: 'Books' },
  { name: 'Cooking at Home', description: 'Simple everyday recipes for busy people', price: 27.99, stock: 35, category: 'Books' },
  { name: 'Cast Iron Skillet', description: 'Pre-seasoned 10-inch cast iron pan', price: 32.99, stock: 50, category: 'Home & Kitchen' },
  { name: 'Ceramic Mug Set', description: 'Set of four stoneware mugs', price: 22.99, stock: 110, category: 'Home & Kitchen' },
  { name: 'Electric Kettle', description: '1.7 litre stainless steel kettle with auto shut-off', price: 36.99, stock: 60, category: 'Home & Kitchen' },
  { name: 'Blender', description: 'High-speed blender for smoothies and soups', price: 54.99, stock: 40, category: 'Home & Kitchen' },
  { name: 'Dumbbell Set', description: 'Pair of adjustable neoprene dumbbells', price: 64.99, stock: 30, category: 'Sports' },
  { name: 'Insulated Water Bottle', description: '750ml bottle that keeps drinks cold for 24 hours', price: 21.99, stock: 140, category: 'Sports' },
  { name: 'Tennis Racket', description: 'Lightweight graphite racket', price: 84.99, stock: 20, category: 'Sports' },
  { name: 'Football', description: 'Match-quality size 5 football', price: 25.99, stock: 95, category: 'Sports' },
];

// Puts categories and seeded products back to their starting values and returns the product ids.
// A product keeps its id as long as its name is unchanged. `adoptByName` also takes over a product
// with a seeded name that is not marked as built in.
export async function restoreCatalog(db: Prisma.TransactionClient, { adoptByName = false } = {}) {
  const categoryIds = new Map<string, string>();
  for (const name of CATEGORY_NAMES) {
    const category = await db.category.upsert({ where: { name }, update: {}, create: { name } });
    categoryIds.set(name, category.id);
  }

  const ids: string[] = [];
  for (const { category, ...product } of SEED_PRODUCTS) {
    const slug = product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const data = {
      ...product,
      categoryId: categoryIds.get(category)!,
      imageUrl: `/products/${slug}.jpg`,
      isBuiltIn: true,
      isActive: true,
      deletedAt: null,
    };
    const existing = await db.product.findFirst({
      where: { name: product.name, ...(adoptByName ? {} : { isBuiltIn: true }) },
      orderBy: [{ isBuiltIn: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    const saved = existing
      ? await db.product.update({ where: { id: existing.id }, data })
      : await db.product.create({ data });
    ids.push(saved.id);
  }
  return ids;
}

// A few reviews written by the demo accounts, so the review section is not empty on a fresh shop
export const DEMO_REVIEWS = [
  { email: 'user@example.com', product: 'Wireless Headphones', rating: 5, title: 'Worth every cent', body: 'The noise cancelling is excellent and the battery lasts for days.', daysAgo: 12 },
  { email: 'demo-admin@example.com', product: 'Wireless Headphones', rating: 4, title: 'Very good', body: 'Comfortable for long sessions. The case could be smaller.', daysAgo: 6 },
  { email: 'user@example.com', product: 'Clean Code', rating: 4, title: null, body: 'Clear examples and practical advice. A few chapters feel dated.', daysAgo: 9 },
  { email: 'demo-admin@example.com', product: 'Clean Code', rating: 3, title: 'Good but long', body: 'Useful ideas, though it takes a while to get through.', daysAgo: 3 },
  { email: 'user@example.com', product: 'Yoga Mat', rating: 2, title: 'Too slippery', body: 'The mat slides on a wooden floor, even when dry.', daysAgo: 5 },
];

// Writes DEMO_REVIEWS again (one per account and product, so it can run over existing ones)
export async function restoreReviews(db: Prisma.TransactionClient | import('@prisma/client').PrismaClient) {
  for (const { email, product, daysAgo, ...review } of DEMO_REVIEWS) {
    const user = await db.user.findUnique({ where: { email } });
    const item = await db.product.findFirst({ where: { name: product, isBuiltIn: true }, orderBy: { createdAt: 'asc' } });
    if (!user || !item) continue;
    const createdAt = new Date(Date.now() - daysAgo * 86_400_000);
    const data = { ...review, createdAt };
    await db.review.upsert({
      where: { userId_productId: { userId: user.id, productId: item.id } },
      update: data,
      create: { userId: user.id, productId: item.id, ...data },
    });
  }
}
