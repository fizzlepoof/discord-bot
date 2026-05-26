-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Links" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "url" TEXT NOT NULL,
    "type" TEXT,
    "guildId" TEXT NOT NULL,
    "isAffiliate" BOOLEAN NOT NULL DEFAULT false,
    "tags" JSONB NOT NULL DEFAULT [],
    "addedBy" TEXT NOT NULL DEFAULT 'Unknown',
    "addedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_Links" ("guildId", "id", "isAffiliate", "type", "url") SELECT "guildId", "id", "isAffiliate", "type", "url" FROM "Links";
DROP TABLE "Links";
ALTER TABLE "new_Links" RENAME TO "Links";
CREATE UNIQUE INDEX "Links_guildId_url_key" ON "Links"("guildId", "url");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
