-- Estadísticas y usuario frecuente — ejecutá en Supabase → SQL Editor

-- ─── Dispositivos: contador y último acceso ───────────────────────────────────
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS contador_usos integer DEFAULT 0;
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS ultimo_acceso_at timestamptz;

-- ─── Solicitudes: cierre y chofer que recogió ───────────────────────────────
ALTER TABLE solicitudes_pasajeros ADD COLUMN IF NOT EXISTS recogido_at timestamptz;
ALTER TABLE solicitudes_pasajeros ADD COLUMN IF NOT EXISTS chofer_recogio_id uuid;
ALTER TABLE solicitudes_pasajeros ADD COLUMN IF NOT EXISTS cerrado_por text;

-- ─── Tabla de eventos para estadísticas ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS eventos_estadisticos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo text NOT NULL,
  dispositivo_id uuid REFERENCES dispositivos(id),
  solicitud_id uuid,
  chofer_id uuid,
  linea text,
  rol text,
  dia_semana smallint NOT NULL,
  hora smallint NOT NULL,
  metadata jsonb DEFAULT '{}',
  creado_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_eventos_tipo ON eventos_estadisticos (tipo);
CREATE INDEX IF NOT EXISTS idx_eventos_dia_hora ON eventos_estadisticos (dia_semana, hora);
CREATE INDEX IF NOT EXISTS idx_eventos_creado_at ON eventos_estadisticos (creado_at);

ALTER TABLE eventos_estadisticos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_insert_eventos" ON eventos_estadisticos;
DROP POLICY IF EXISTS "anon_select_eventos" ON eventos_estadisticos;

CREATE POLICY "anon_insert_eventos"
  ON eventos_estadisticos FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "anon_select_eventos"
  ON eventos_estadisticos FOR SELECT TO anon USING (true);

-- ─── Función atómica para incrementar contador ──────────────────────────────
CREATE OR REPLACE FUNCTION incrementar_contador_usos(p_dispositivo_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  nuevo integer;
BEGIN
  UPDATE dispositivos
  SET contador_usos = COALESCE(contador_usos, 0) + 1,
      ultimo_acceso_at = now()
  WHERE id = p_dispositivo_id
  RETURNING contador_usos INTO nuevo;
  RETURN nuevo;
END;
$$;

GRANT EXECUTE ON FUNCTION incrementar_contador_usos(uuid) TO anon;

-- ─── Vista: solicitudes por día y hora (para reportes) ───────────────────────
CREATE OR REPLACE VIEW estadistica_solicitudes_por_hora AS
SELECT
  dia_semana,
  hora,
  COUNT(*) AS total
FROM eventos_estadisticos
WHERE tipo = 'solicitud_creada'
GROUP BY dia_semana, hora
ORDER BY dia_semana, hora;

-- ─── Realtime (opcional) ──────────────────────────────────────────────────────
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE eventos_estadisticos;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';

-- Verificación
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'dispositivos'
  AND column_name IN ('contador_usos', 'ultimo_acceso_at')
ORDER BY column_name;
