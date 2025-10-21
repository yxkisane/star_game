-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Monster" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "imageUrl" TEXT,
    "avatarUrl" TEXT,
    "cardUrl" TEXT,
    "hp" INTEGER NOT NULL,
    "attack" INTEGER NOT NULL,
    "defense" INTEGER NOT NULL,
    "speed" INTEGER NOT NULL,
    "crit" INTEGER NOT NULL,
    "critDamage" INTEGER NOT NULL,
    "luck" INTEGER NOT NULL,
    "wisdom" INTEGER NOT NULL,
    "stamina" INTEGER NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'normal',
    "loot" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Monster" ("attack", "avatarUrl", "cardUrl", "createdAt", "crit", "critDamage", "defense", "hp", "id", "imageUrl", "intro", "loot", "luck", "name", "speed", "stamina", "updatedAt", "wisdom") SELECT "attack", "avatarUrl", "cardUrl", "createdAt", "crit", "critDamage", "defense", "hp", "id", "imageUrl", "intro", "loot", "luck", "name", "speed", "stamina", "updatedAt", "wisdom" FROM "Monster";
DROP TABLE "Monster";
ALTER TABLE "new_Monster" RENAME TO "Monster";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
