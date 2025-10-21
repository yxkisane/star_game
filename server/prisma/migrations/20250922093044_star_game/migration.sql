-- AlterTable
ALTER TABLE "ActionCategory" ADD COLUMN "scriptId" TEXT;

-- AlterTable
ALTER TABLE "ActionEvent" ADD COLUMN "scriptId" TEXT;

-- AlterTable
ALTER TABLE "Character" ADD COLUMN "scriptId" TEXT;

-- AlterTable
ALTER TABLE "Class" ADD COLUMN "scriptId" TEXT;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN "scriptId" TEXT;

-- AlterTable
ALTER TABLE "Monster" ADD COLUMN "scriptId" TEXT;

-- CreateTable
CREATE TABLE "Quest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scriptId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "conditions" TEXT NOT NULL,
    "rewards" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
