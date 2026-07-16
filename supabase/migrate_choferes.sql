-- Migración choferes — ejecutá TODO en Supabase → SQL Editor → Run
-- Si tu tabla ya existía sin GPS, esto agrega las columnas una por una.

-- 1) GPS (lo más importante — sin dependencias)
ALTER TABLE choferes ADD COLUMN IF NOT EXISTS latitud double precision;
ALTER TABLE choferes ADD COLUMN IF NOT EXISTS longitud double precision;

-- 2) Vincular con dispositivo (sin FK primero, para no bloquear el paso 1)
ALTER TABLE choferes ADD COLUMN IF NOT EXISTS dispositivo_id uuid;

-- 3) FK opcional hacia dispositivos (si falla, latitud/longitud ya quedaron)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'choferes_dispositivo_id_fkey'
  ) THEN
    ALTER TABLE choferes
      ADD CONSTRAINT choferes_dispositivo_id_fkey
      FOREIGN KEY (dispositivo_id) REFERENCES dispositivos(id);
  END IF;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'FK dispositivo_id no aplicada: %', SQLERRM;
END $$;

-- 4) Un chofer por dispositivo
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'choferes_dispositivo_id_key'
  ) THEN
    ALTER TABLE choferes ADD CONSTRAINT choferes_dispositivo_id_key UNIQUE (dispositivo_id);
  END IF;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'UNIQUE dispositivo_id no aplicada: %', SQLERRM;
END $$;

-- 5) RLS
ALTER TABLE choferes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_insert_choferes" ON choferes;
DROP POLICY IF EXISTS "anon_select_choferes" ON choferes;
DROP POLICY IF EXISTS "anon_update_choferes" ON choferes;

CREATE POLICY "anon_insert_choferes"
  ON choferes FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "anon_select_choferes"
  ON choferes FOR SELECT TO anon USING (true);

CREATE POLICY "anon_update_choferes"
  ON choferes FOR UPDATE TO anon USING (true) WITH CHECK (true);

-- 6) Realtime
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE choferes;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 7) Recargar caché de la API (importante para que la app vea las columnas nuevas)
NOTIFY pgrst, 'reload schema';

-- 8) Verificación — deberías ver latitud y longitud en el resultado
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'choferes'
  AND column_name IN ('latitud', 'longitud', 'dispositivo_id')
ORDER BY column_name;
