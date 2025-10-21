-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ActionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "imageUrl" TEXT,
    "effect" TEXT NOT NULL,
    "conditions" TEXT,
    "refreshProbability" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ActionEvent_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ActionCategory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_ActionEvent" ("categoryId", "createdAt", "effect", "enabled", "id", "imageUrl", "intro", "name", "updatedAt") SELECT "categoryId", "createdAt", "effect", "enabled", "id", "imageUrl", "intro", "name", "updatedAt" FROM "ActionEvent";
DROP TABLE "ActionEvent";
ALTER TABLE "new_ActionEvent" RENAME TO "ActionEvent";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
