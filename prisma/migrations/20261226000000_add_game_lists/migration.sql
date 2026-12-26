-- CreateEnum
CREATE TYPE "ListVisibility" AS ENUM ('PUBLIC', 'PRIVATE');

-- CreateTable
CREATE TABLE "game_lists" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "ranked" BOOLEAN NOT NULL DEFAULT false,
    "visibility" "ListVisibility" NOT NULL DEFAULT 'PUBLIC',
    "hidden_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_list_items" (
    "id" TEXT NOT NULL,
    "list_id" TEXT NOT NULL,
    "igdb_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "game_lists_user_id_updated_at_idx" ON "game_lists"("user_id", "updated_at");

-- CreateIndex
CREATE INDEX "game_list_items_igdb_id_idx" ON "game_list_items"("igdb_id");

-- CreateIndex
CREATE UNIQUE INDEX "game_list_items_list_id_igdb_id_key" ON "game_list_items"("list_id", "igdb_id");

-- CreateIndex
CREATE UNIQUE INDEX "game_list_items_list_id_position_key" ON "game_list_items"("list_id", "position");

-- AddForeignKey
ALTER TABLE "game_lists" ADD CONSTRAINT "game_lists_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_list_items" ADD CONSTRAINT "game_list_items_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "game_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

