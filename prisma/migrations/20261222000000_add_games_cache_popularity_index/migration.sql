-- Ordem padrão do catálogo (sortBy=popularity). O NULLS LAST não cabe no
-- schema.prisma, e o índice simples de total_rating_count não serve a essa ordem.
CREATE INDEX "games_cache_popularity_idx" ON "games_cache"("total_rating_count" DESC NULLS LAST, "igdb_id");
