-- CreateIndex
CREATE INDEX "Node_platform_idx" ON "Node"("platform");

-- CreateIndex
CREATE INDEX "Node_longName_platform_idx" ON "Node"("longName", "platform");
