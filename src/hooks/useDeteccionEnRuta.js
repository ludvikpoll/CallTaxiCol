import { useEffect, useRef } from 'react';
import {
  encontrarChoferMasCercano,
  velocidadKmh,
  velocidadEntrePuntos,
  DISTANCIA_MAX_CHOFER_EN_RUTA_M,
  VELOCIDAD_MIN_EN_RUTA_KMH,
  DURACION_MIN_EN_RUTA_MS,
} from '../lib/geo.js';

/**
 * Detecta si el pasajero viaja en colectivo (velocidad sostenida + cercanía a un chofer).
 */
export function useDeteccionEnRuta({
  activo,
  ubicacion,
  choferes,
  coordsChofer,
  onDetectado,
  requiereChoferCercano = true,
}) {
  const altaVelocidadDesde = useRef(null);
  const ubicacionPrevia = useRef(null);
  const procesado = useRef(false);

  useEffect(() => {
    procesado.current = false;
    altaVelocidadDesde.current = null;
    ubicacionPrevia.current = null;
  }, [activo]);

  useEffect(() => {
    if (!activo || !ubicacion || procesado.current) return;

    const ahora = ubicacion.timestamp ?? Date.now();
    let kmh = velocidadKmh(ubicacion.speed);

    if (kmh == null && ubicacionPrevia.current) {
      kmh = velocidadEntrePuntos(
        ubicacionPrevia.current,
        ubicacion,
        ahora - ubicacionPrevia.current.timestamp
      );
    }

    ubicacionPrevia.current = { ...ubicacion, timestamp: ahora };

    if (kmh == null || kmh < VELOCIDAD_MIN_EN_RUTA_KMH) {
      altaVelocidadDesde.current = null;
      return;
    }

    const cercano = encontrarChoferMasCercano(ubicacion, choferes, coordsChofer);
    const cercaDelChofer =
      !requiereChoferCercano ||
      (cercano && cercano.distanciaMetros <= DISTANCIA_MAX_CHOFER_EN_RUTA_M);

    if (!cercaDelChofer) {
      altaVelocidadDesde.current = null;
      return;
    }

    if (!altaVelocidadDesde.current) {
      altaVelocidadDesde.current = ahora;
      return;
    }

    if (ahora - altaVelocidadDesde.current >= DURACION_MIN_EN_RUTA_MS) {
      procesado.current = true;
      onDetectado?.({
        chofer: cercano?.chofer ?? null,
        velocidadKmh: Math.round(kmh),
      });
    }
  }, [activo, ubicacion, choferes, coordsChofer, onDetectado, requiereChoferCercano]);
}
