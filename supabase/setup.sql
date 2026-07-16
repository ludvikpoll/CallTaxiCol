-- Ejecutá este script en Supabase → SQL Editor

-- ─── Tabla lineas (si no existe) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS lineas (
  id serial PRIMARY KEY,
  numero text NOT NULL,
  nombre text,
  color text DEFAULT '#2563eb'
);

INSERT INTO lineas (numero, nombre, color)
SELECT v.numero, v.nombre, v.color
FROM (VALUES
  ('1', 'Reñaca - Centro', '#e11d48'),
  ('2', 'Foresta - Terminal', '#2563eb'),
  ('3', 'Limache - Viña del Mar', '#16a34a')
) AS v(numero, nombre, color)
WHERE NOT EXISTS (SELECT 1 FROM lineas l WHERE l.numero = v.numero);

-- ─── Columnas extra en dispositivos (si faltan) ────────────────────────────
ALTER TABLE dispositivos
  ADD COLUMN IF NOT EXISTS rol text CHECK (rol IN ('pasajero', 'chofer')),
  ADD COLUMN IF NOT EXISTS lineas_seleccionadas integer[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS contador_usos integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ultimo_acceso_at timestamptz;

-- ─── Políticas RLS: dispositivos ───────────────────────────────────────────
ALTER TABLE dispositivos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_insert_dispositivos" ON dispositivos;
DROP POLICY IF EXISTS "anon_select_dispositivos" ON dispositivos;
DROP POLICY IF EXISTS "anon_update_dispositivos" ON dispositivos;

CREATE POLICY "anon_insert_dispositivos"
  ON dispositivos FOR INSERT TO anon
  WITH CHECK (true);

CREATE POLICY "anon_select_dispositivos"
  ON dispositivos FOR SELECT TO anon
  USING (true);

CREATE POLICY "anon_update_dispositivos"
  ON dispositivos FOR UPDATE TO anon
  USING (true) WITH CHECK (true);

-- ─── Políticas RLS: solicitudes_pasajeros ────────────────────────────────────
ALTER TABLE solicitudes_pasajeros ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_insert_solicitudes" ON solicitudes_pasajeros;
DROP POLICY IF EXISTS "anon_select_solicitudes" ON solicitudes_pasajeros;
DROP POLICY IF EXISTS "anon_update_solicitudes" ON solicitudes_pasajeros;

CREATE POLICY "anon_insert_solicitudes"
  ON solicitudes_pasajeros FOR INSERT TO anon
  WITH CHECK (true);

CREATE POLICY "anon_select_solicitudes"
  ON solicitudes_pasajeros FOR SELECT TO anon
  USING (true);

CREATE POLICY "anon_update_solicitudes"
  ON solicitudes_pasajeros FOR UPDATE TO anon
  USING (true) WITH CHECK (true);

-- ─── Políticas RLS: lineas (solo lectura) ────────────────────────────────────
ALTER TABLE lineas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_lineas" ON lineas;

CREATE POLICY "anon_select_lineas"
  ON lineas FOR SELECT TO anon
  USING (true);

-- ─── Realtime ────────────────────────────────────────────────────────────────
ALTER PUBLICATION supabase_realtime ADD TABLE solicitudes_pasajeros;

-- ─── Tabla choferes ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS choferes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispositivo_id uuid REFERENCES dispositivos(id) UNIQUE NOT NULL,
  nombre text NOT NULL,
  alias text NOT NULL,
  patente text NOT NULL,
  linea_id integer REFERENCES lineas(id) NOT NULL,
  latitud double precision,
  longitud double precision,
  conectado boolean DEFAULT false,
  creado_at timestamptz DEFAULT now(),
  actualizado_at timestamptz DEFAULT now()
);

-- Columnas GPS si la tabla ya existía con otro esquema
ALTER TABLE choferes ADD COLUMN IF NOT EXISTS latitud double precision;
ALTER TABLE choferes ADD COLUMN IF NOT EXISTS longitud double precision;
ALTER TABLE choferes ADD COLUMN IF NOT EXISTS dispositivo_id uuid;

ALTER TABLE choferes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_insert_choferes" ON choferes;
DROP POLICY IF EXISTS "anon_select_choferes" ON choferes;
DROP POLICY IF EXISTS "anon_update_choferes" ON choferes;

CREATE POLICY "anon_insert_choferes"
  ON choferes FOR INSERT TO anon
  WITH CHECK (true);

CREATE POLICY "anon_select_choferes"
  ON choferes FOR SELECT TO anon
  USING (true);

CREATE POLICY "anon_update_choferes"
  ON choferes FOR UPDATE TO anon
  USING (true) WITH CHECK (true);

ALTER PUBLICATION supabase_realtime ADD TABLE choferes;

-- ─── Estadísticas y usuario frecuente ────────────────────────────────────────
ALTER TABLE solicitudes_pasajeros ADD COLUMN IF NOT EXISTS recogido_at timestamptz;
ALTER TABLE solicitudes_pasajeros ADD COLUMN IF NOT EXISTS chofer_recogio_id uuid;
ALTER TABLE solicitudes_pasajeros ADD COLUMN IF NOT EXISTS cerrado_por text;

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

ALTER TABLE eventos_estadisticos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_insert_eventos" ON eventos_estadisticos;
DROP POLICY IF EXISTS "anon_select_eventos" ON eventos_estadisticos;

CREATE POLICY "anon_insert_eventos"
  ON eventos_estadisticos FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "anon_select_eventos"
  ON eventos_estadisticos FOR SELECT TO anon USING (true);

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
  