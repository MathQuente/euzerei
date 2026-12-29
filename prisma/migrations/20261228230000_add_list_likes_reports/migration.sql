-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'LIST_LIKED';
ALTER TYPE "NotificationType" ADD VALUE 'LIST_HIDDEN';
ALTER TYPE "NotificationType" ADD VALUE 'LIST_REMOVED';
ALTER TYPE "NotificationType" ADD VALUE 'LIST_RESTORED';

-- AlterTable
ALTER TABLE "game_lists" ADD COLUMN     "cloned_from_id" TEXT;

-- CreateTable
CREATE TABLE "game_list_likes" (
    "list_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_list_likes_pkey" PRIMARY KEY ("list_id","user_id")
);

-- CreateTable
CREATE TABLE "game_list_reports" (
    "id" TEXT NOT NULL,
    "list_id" TEXT NOT NULL,
    "reporter_id" TEXT,
    "reason" "ReviewReportReason" NOT NULL,
    "list_updated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "resolved_by" TEXT,
    "resolution" "ReviewReportResolution",

    CONSTRAINT "game_list_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "game_list_likes_user_id_idx" ON "game_list_likes"("user_id");

-- CreateIndex
CREATE INDEX "game_list_reports_resolved_at_created_at_idx" ON "game_list_reports"("resolved_at", "created_at");

-- CreateIndex
CREATE INDEX "game_list_reports_reporter_id_idx" ON "game_list_reports"("reporter_id");

-- CreateIndex
CREATE UNIQUE INDEX "game_list_reports_list_id_reporter_id_key" ON "game_list_reports"("list_id", "reporter_id");

-- CreateIndex
CREATE INDEX "game_lists_cloned_from_id_idx" ON "game_lists"("cloned_from_id");

-- AddForeignKey
ALTER TABLE "game_lists" ADD CONSTRAINT "game_lists_cloned_from_id_fkey" FOREIGN KEY ("cloned_from_id") REFERENCES "game_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_list_likes" ADD CONSTRAINT "game_list_likes_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "game_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_list_likes" ADD CONSTRAINT "game_list_likes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_list_reports" ADD CONSTRAINT "game_list_reports_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "game_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_list_reports" ADD CONSTRAINT "game_list_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_list_reports" ADD CONSTRAINT "game_list_reports_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

