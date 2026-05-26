/*
  Warnings:

  - You are about to drop the column `type` on the `Links` table. All the data in the column will be lost.

*/
-- CreateTable
CREATE TABLE "LinkType" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "guildId" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "LinkTypeAssignment" (
    "linkId" INTEGER NOT NULL,
    "typeId" INTEGER NOT NULL,

    PRIMARY KEY ("linkId", "typeId"),
    CONSTRAINT "LinkTypeAssignment_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "Links" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LinkTypeAssignment_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "LinkType" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- MigrateData: populate LinkType from distinct type values in Links
INSERT INTO "LinkType" ("name", "guildId")
SELECT DISTINCT "type", "guildId" FROM "Links";

-- MigrateData: populate LinkTypeAssignment from existing Links rows
INSERT INTO "LinkTypeAssignment" ("linkId", "typeId")
SELECT l."id", lt."id"
FROM "Links" l
JOIN "LinkType" lt ON lt."name" = l."type" AND lt."guildId" = l."guildId";

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Links" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "url" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "isAffiliate" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "new_Links" ("guildId", "id", "isAffiliate", "url") SELECT "guildId", "id", "isAffiliate", "url" FROM "Links";
DROP TABLE "Links";
ALTER TABLE "new_Links" RENAME TO "Links";
CREATE UNIQUE INDEX "Links_guildId_url_key" ON "Links"("guildId", "url");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "LinkType_guildId_name_key" ON "LinkType"("guildId", "name");
