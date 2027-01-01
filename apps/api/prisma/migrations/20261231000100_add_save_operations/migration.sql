-- CreateTable
CREATE TABLE "save_operations" (
    "userId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "save_operations_pkey" PRIMARY KEY ("userId","entityType","operationId")
);

-- AddForeignKey
ALTER TABLE "save_operations" ADD CONSTRAINT "save_operations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
