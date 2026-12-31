-- Allow direct seller ↔ admin conversations (orderId NULL) alongside order conversations,
-- and support Telegram-style file attachments on messages.
ALTER TABLE "conversations" ALTER COLUMN "orderId" DROP NOT NULL;
ALTER TABLE "conversations" ADD COLUMN "subject" TEXT;

-- Postgres treats NULLs as distinct in a regular UNIQUE index, so the existing
-- (orderId, sellerId) unique index only covers order conversations. This partial
-- unique index guarantees at most one direct conversation per seller.
CREATE UNIQUE INDEX "conversations_direct_seller_key"
  ON "conversations"("sellerId") WHERE "orderId" IS NULL;

-- Attachment-only messages have an empty body.
ALTER TABLE "messages" ALTER COLUMN "body" SET DEFAULT '';
ALTER TABLE "messages" ADD COLUMN "attachments" JSONB;
