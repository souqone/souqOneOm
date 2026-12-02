-- Expand-only, idempotent catch-up migration for chat tables
-- (conversations, conversation_participants, messages, message_reactions).
-- Safe on databases where these objects were previously created via `prisma db push`,
-- and completes the chat schema on databases built from the migration chain.

-- 1. conversations: add entityType, entityId (with backfill from listingId), make listingId nullable
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'conversations'
      AND column_name = 'entityType'
  ) THEN
    ALTER TABLE "conversations" ADD COLUMN "entityType" TEXT NOT NULL DEFAULT 'LISTING';
    ALTER TABLE "conversations" ALTER COLUMN "entityType" DROP DEFAULT;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'conversations'
      AND column_name = 'entityId'
  ) THEN
    ALTER TABLE "conversations" ADD COLUMN "entityId" TEXT NOT NULL DEFAULT '';
    UPDATE "conversations"
       SET "entityId" = "listingId"
     WHERE "listingId" IS NOT NULL
       AND "entityId" = '';
    ALTER TABLE "conversations" ALTER COLUMN "entityId" DROP DEFAULT;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'conversations'
      AND column_name = 'listingId'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE "conversations" ALTER COLUMN "listingId" DROP NOT NULL;
  END IF;
END $$;

-- 2. conversation_participants: add isArchived
ALTER TABLE "conversation_participants"
  ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT false;

-- 3. messages: add mediaUrl, isDeleted, deletedAt
ALTER TABLE "messages"
  ADD COLUMN IF NOT EXISTS "mediaUrl" TEXT;

ALTER TABLE "messages"
  ADD COLUMN IF NOT EXISTS "isDeleted" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "messages"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

-- 4. message_reactions: create table
CREATE TABLE IF NOT EXISTS "message_reactions" (
    "id" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_reactions_pkey" PRIMARY KEY ("id")
);

-- 5. Indexes on chat tables (idempotent)
CREATE INDEX IF NOT EXISTS "conversations_entityType_entityId_idx" ON "conversations"("entityType", "entityId");
CREATE INDEX IF NOT EXISTS "conversations_listingId_idx" ON "conversations"("listingId");

CREATE INDEX IF NOT EXISTS "conversation_participants_userId_idx" ON "conversation_participants"("userId");
CREATE INDEX IF NOT EXISTS "conversation_participants_conversationId_idx" ON "conversation_participants"("conversationId");

CREATE INDEX IF NOT EXISTS "messages_conversationId_idx" ON "messages"("conversationId");
CREATE INDEX IF NOT EXISTS "messages_senderId_idx" ON "messages"("senderId");
CREATE INDEX IF NOT EXISTS "messages_createdAt_idx" ON "messages"("createdAt");

CREATE INDEX IF NOT EXISTS "message_reactions_messageId_idx" ON "message_reactions"("messageId");
CREATE UNIQUE INDEX IF NOT EXISTS "message_reactions_userId_messageId_emoji_key" ON "message_reactions"("userId", "messageId", "emoji");

-- 6. Foreign keys on message_reactions (guarded against pre-existing constraints)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_reactions_userId_fkey'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE "message_reactions"
      ADD CONSTRAINT "message_reactions_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'message_reactions_messageId_fkey'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE "message_reactions"
      ADD CONSTRAINT "message_reactions_messageId_fkey"
      FOREIGN KEY ("messageId") REFERENCES "messages"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
