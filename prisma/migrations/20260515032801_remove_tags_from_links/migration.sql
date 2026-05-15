/*
  Warnings:

  - You are about to drop the column `addedAt` on the `Links` table. All the data in the column will be lost.
  - You are about to drop the column `addedBy` on the `Links` table. All the data in the column will be lost.
  - You are about to drop the column `tags` on the `Links` table. All the data in the column will be lost.
  - Made the column `type` on table `Links` required. This step will fail if there are existing NULL values in that column.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Links" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "url" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "isAffiliate" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "new_Links" ("guildId", "id", "isAffiliate", "type", "url") SELECT "guildId", "id", "isAffiliate", "type", "url" FROM "Links";
DROP TABLE "Links";
ALTER TABLE "new_Links" RENAME TO "Links";
CREATE UNIQUE INDEX "Links_guildId_url_key" ON "Links"("guildId", "url");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
