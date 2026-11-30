-- Histórico da biblioteca (base da retrospectiva). Gatilhos em vez de código na
-- aplicação: há dezenas de pontos que gravam nestas tabelas, e todos contam.
-- A transação com bloqueio garante que o estado inicial (BASELINE) e os
-- gatilhos entram juntos, sem perder nem repetir uma escrita no meio.
BEGIN;

-- "users" vem primeiro porque a chave estrangeira abaixo também a bloqueia, e
-- excluir uma conta trava "users" antes das tabelas da biblioteca: pegar nessa
-- ordem evita deadlock com a escrita em andamento.
LOCK TABLE "users", "user_games", "user_game_platforms", "user_game_stats", "platform_account_hours"
  IN SHARE ROW EXCLUSIVE MODE;

CREATE TYPE "LibraryEventEntity" AS ENUM ('GAME', 'PLATFORM', 'STATS', 'ACCOUNT_HOURS');
CREATE TYPE "LibraryEventKind" AS ENUM ('BASELINE', 'ADDED', 'CHANGED', 'REMOVED');

CREATE TABLE "library_events" (
    "id" BIGSERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "igdb_id" INTEGER NOT NULL,
    "entity" "LibraryEventEntity" NOT NULL,
    "kind" "LibraryEventKind" NOT NULL,
    "row_id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    -- Hora da escrita, não do início da transação: assim a ordem por "id" e a
    -- ordem no tempo concordam para a mesma linha.
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc'::text, clock_timestamp()),

    CONSTRAINT "library_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "library_events_user_id_occurred_at_idx" ON "library_events"("user_id", "occurred_at");

ALTER TABLE "library_events" ADD CONSTRAINT "library_events_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Datas das tabelas são UTC sem fuso. No JSON o "Z" vai junto, senão quem lê
-- as interpreta no fuso da própria máquina.
CREATE FUNCTION library_utc(moment timestamp) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT to_char(moment, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

-- O que cada linha guarda. Usadas pelos gatilhos e pelo BASELINE, e também para
-- saber se uma atualização mudou algo que interessa.
CREATE FUNCTION library_game_data(r "user_games") RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'status', r.user_games_status_id,
    'completedAt', library_utc(r.completed_at),
    'droppedAt', library_utc(r.dropped_at),
    'lastPlayedAt', library_utc(r.last_played_at),
    'endless', r.endless,
    'hundredPercent', r.hundred_percent)
$$;

CREATE FUNCTION library_platform_data(r "user_game_platforms") RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'platform', r.platform,
    'console', r.console,
    'hoursPlayed', r.hours_played,
    'completions', r.completions,
    'completedAt', library_utc(r.completed_at),
    'completedAtUnknown', r.completed_at_unknown)
$$;

CREATE FUNCTION library_stats_data(r "user_game_stats") RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('hoursPlayed', r.hours_played, 'completions', r.completions)
$$;

CREATE FUNCTION library_account_hours_data(r "platform_account_hours") RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'platformRowId', r.user_game_platform_id,
    'platformAccountId', r.platform_account_id,
    'hoursPlayed', r.hours_played)
$$;

-- Dono e jogo de uma linha filha. Não devolve nada quando o jogo ou a conta já
-- foram apagados (exclusão em cascata): aí não há o que registrar, e inserir
-- quebraria a exclusão da conta pela chave estrangeira.
CREATE FUNCTION library_owner(game_row_id text)
RETURNS TABLE (user_id text, igdb_id integer) LANGUAGE sql STABLE AS $$
  SELECT g.user_id, g.igdb_id
  FROM "user_games" g
  JOIN "users" u ON u.id = g.user_id
  WHERE g.id = game_row_id
$$;

CREATE FUNCTION library_log_game() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed "user_games";
BEGIN
  IF TG_OP = 'UPDATE' AND library_game_data(OLD) = library_game_data(NEW) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN changed := OLD; ELSE changed := NEW; END IF;

  INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
  SELECT changed.user_id, changed.igdb_id, 'GAME',
    (CASE TG_OP WHEN 'INSERT' THEN 'ADDED' WHEN 'UPDATE' THEN 'CHANGED' ELSE 'REMOVED' END)::"LibraryEventKind",
    changed.id, library_game_data(changed)
  FROM "users" u WHERE u.id = changed.user_id;
  RETURN NULL;
END
$$;

CREATE FUNCTION library_log_platform() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed "user_game_platforms";
BEGIN
  IF TG_OP = 'UPDATE' AND library_platform_data(OLD) = library_platform_data(NEW) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN changed := OLD; ELSE changed := NEW; END IF;

  INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
  SELECT o.user_id, o.igdb_id, 'PLATFORM',
    (CASE TG_OP WHEN 'INSERT' THEN 'ADDED' WHEN 'UPDATE' THEN 'CHANGED' ELSE 'REMOVED' END)::"LibraryEventKind",
    changed.id, library_platform_data(changed)
  FROM library_owner(changed.user_game_id) o;

  -- Sem plataformas, voltam a valer os totais do jogo. Eles são registrados de
  -- novo porque podem não mudar agora, e o último registro deles seria antigo.
  IF TG_OP = 'DELETE' AND NOT EXISTS (
    SELECT 1 FROM "user_game_platforms" p WHERE p.user_game_id = changed.user_game_id
  ) THEN
    INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
    SELECT o.user_id, o.igdb_id, 'STATS', 'CHANGED', s.id, library_stats_data(s)
    FROM "user_game_stats" s, library_owner(changed.user_game_id) o
    WHERE s.user_game_id = changed.user_game_id;
  END IF;
  RETURN NULL;
END
$$;

-- Com plataformas, os totais do jogo são a soma delas: registrar seria repetir.
CREATE FUNCTION library_log_stats() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed "user_game_stats";
BEGIN
  IF TG_OP = 'UPDATE' AND library_stats_data(OLD) = library_stats_data(NEW) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN changed := OLD; ELSE changed := NEW; END IF;

  INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
  SELECT o.user_id, o.igdb_id, 'STATS',
    (CASE TG_OP WHEN 'INSERT' THEN 'ADDED' WHEN 'UPDATE' THEN 'CHANGED' ELSE 'REMOVED' END)::"LibraryEventKind",
    changed.id, library_stats_data(changed)
  FROM library_owner(changed.user_game_id) o
  WHERE NOT EXISTS (
    SELECT 1 FROM "user_game_platforms" p WHERE p.user_game_id = changed.user_game_id
  );
  RETURN NULL;
END
$$;

CREATE FUNCTION library_log_account_hours() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed "platform_account_hours";
BEGIN
  IF TG_OP = 'UPDATE' AND library_account_hours_data(OLD) = library_account_hours_data(NEW) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN changed := OLD; ELSE changed := NEW; END IF;

  INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
  SELECT o.user_id, o.igdb_id, 'ACCOUNT_HOURS',
    (CASE TG_OP WHEN 'INSERT' THEN 'ADDED' WHEN 'UPDATE' THEN 'CHANGED' ELSE 'REMOVED' END)::"LibraryEventKind",
    changed.id, library_account_hours_data(changed)
  FROM "user_game_platforms" p, library_owner(p.user_game_id) o
  WHERE p.id = changed.user_game_platform_id;
  RETURN NULL;
END
$$;

CREATE TRIGGER library_events_log AFTER INSERT OR UPDATE OR DELETE ON "user_games"
  FOR EACH ROW EXECUTE FUNCTION library_log_game();
CREATE TRIGGER library_events_log AFTER INSERT OR UPDATE OR DELETE ON "user_game_platforms"
  FOR EACH ROW EXECUTE FUNCTION library_log_platform();
CREATE TRIGGER library_events_log AFTER INSERT OR UPDATE OR DELETE ON "user_game_stats"
  FOR EACH ROW EXECUTE FUNCTION library_log_stats();
CREATE TRIGGER library_events_log AFTER INSERT OR UPDATE OR DELETE ON "platform_account_hours"
  FOR EACH ROW EXECUTE FUNCTION library_log_account_hours();

-- Estado inicial: sem ele não há de onde reconstruir o passado.
INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
SELECT g.user_id, g.igdb_id, 'GAME', 'BASELINE', g.id, library_game_data(g)
FROM "user_games" g;

INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
SELECT g.user_id, g.igdb_id, 'PLATFORM', 'BASELINE', p.id, library_platform_data(p)
FROM "user_game_platforms" p
JOIN "user_games" g ON g.id = p.user_game_id;

INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
SELECT g.user_id, g.igdb_id, 'STATS', 'BASELINE', s.id, library_stats_data(s)
FROM "user_game_stats" s
JOIN "user_games" g ON g.id = s.user_game_id
WHERE NOT EXISTS (SELECT 1 FROM "user_game_platforms" p WHERE p.user_game_id = g.id);

INSERT INTO "library_events" (user_id, igdb_id, entity, kind, row_id, data)
SELECT g.user_id, g.igdb_id, 'ACCOUNT_HOURS', 'BASELINE', h.id, library_account_hours_data(h)
FROM "platform_account_hours" h
JOIN "user_game_platforms" p ON p.id = h.user_game_platform_id
JOIN "user_games" g ON g.id = p.user_game_id;

COMMIT;
