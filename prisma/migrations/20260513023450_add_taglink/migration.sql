-- CreateTable
CREATE TABLE "TagLink" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "guildId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "tags" JSONB NOT NULL DEFAULT [],
    "addedBy" TEXT NOT NULL DEFAULT 'Unknown',
    "addedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "TagLink_guildId_url_key" ON "TagLink"("guildId", "url");
