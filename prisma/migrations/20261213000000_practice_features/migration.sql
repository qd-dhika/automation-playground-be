-- CreateEnum
CREATE TYPE "ShippingMethod" AS ENUM ('regular', 'express', 'same_day');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('card', 'bank_transfer', 'cod');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN "shipping_method" "ShippingMethod" NOT NULL DEFAULT 'regular',
ADD COLUMN "shipping_fee" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN "delivery_date" DATE,
ADD COLUMN "payment_method" "PaymentMethod" NOT NULL DEFAULT 'cod';

-- AlterTable
ALTER TABLE "users" ADD COLUMN "avatar_url" TEXT;
