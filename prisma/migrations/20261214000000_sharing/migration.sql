-- AlterTable
ALTER TABLE "users" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "products" ADD COLUMN "is_built_in" BOOLEAN NOT NULL DEFAULT false;

-- The shared shopper account of an existing database
UPDATE "users" SET "is_demo" = true WHERE "email" = 'user@example.com';

-- The seeded products of an existing database: the oldest one of each seeded name
UPDATE "products" SET "is_built_in" = true WHERE "id" IN (
  SELECT DISTINCT ON ("name") "id" FROM "products" WHERE "name" IN (
    'Wireless Headphones',
    'Mechanical Keyboard',
    'USB-C Hub',
    'Running Shoes',
    'Yoga Mat',
    'Cotton T-Shirt',
    'Denim Jacket',
    'Clean Code',
    'The Pragmatic Programmer',
    'Coffee Maker',
    'Air Fryer',
    'Bluetooth Speaker',
    'Smart Watch',
    'Wireless Mouse',
    'Portable Power Bank',
    'Instant Camera',
    'Desk Lamp',
    'Hooded Sweatshirt',
    'Slim Chino Pants',
    'Canvas Sneakers',
    'Leather Backpack',
    'Wool Beanie',
    'The Quiet Garden',
    'Cooking at Home',
    'Cast Iron Skillet',
    'Ceramic Mug Set',
    'Electric Kettle',
    'Blender',
    'Dumbbell Set',
    'Insulated Water Bottle',
    'Tennis Racket',
    'Football'
  ) ORDER BY "name", "created_at", "id"
);
