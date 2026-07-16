const RADIO_TIERRA_M = 6371000;

export const distanciaMetros = (lat1, lng1, lat2, lng2) => {
  const aLat = (lat1 * Math.PI) / 180;
  const aLng = (lng1 * Math.PI) / 180;
  const bLat = (lat2 * Math.PI) / 180;
  const bLng = (lng2 * Math.PI) / 180;

  const dLat = bLat - aLat;
  const dLng = bLng - aLng;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat) * Math.cos(bLat) * Math.sin(dLng / 2) ** 2;

  return 2 * RADIO_TIERRA_M * Math.asin(Math.sqrt(h));
};

export const formatearDistancia = (metros) => {
  if (metros < 1000) return `${Math.round(metros)} m`;
  return `${(metros / 1000).toFixed(1)} km`;
};

export const encontrarChoferMasCercano = (ubicacion, choferes, coordsFn) => {
  if (!ubicacion || choferes.length === 0) return null;

  let masCercano = null;
  let menorDistancia = Infinity;

  for (const chofer of choferes) {
    const { lat, lng } = coordsFn(chofer);
    const distancia = distanciaMetros(ubicacion.lat, ubicacion.lng, lat, lng);

    if (distancia < menorDistancia) {
      menorDistancia = distancia;
      masCercano = chofer;
    }
  }

  return { chofer: masCercano, distanciaMetros: menorDistancia };
};

/** Convierte velocidad del GPS (m/s) a km/h. */
export const velocidadKmh = (metrosPorSegundo) => {
  if (metrosPorSegundo == null || Number.isNaN(metrosPorSegundo) || metrosPorSegundo < 0) {
    return null;
  }
  return metrosPorSegundo * 3.6;
};

/** Velocidad estimada entre dos puntos GPS (km/h). */
export const velocidadEntrePuntos = (prev, curr, deltaMs) => {
  if (!prev || !curr || !deltaMs || deltaMs < 1000) return null;
  const metros = distanciaMetros(prev.lat, prev.lng, curr.lat, curr.lng);
  return (metros / deltaMs) * 3600;
};

export const DISTANCIA_MAX_CHOFER_EN_RUTA_M = 80;
export const VELOCIDAD_MIN_EN_RUTA_KMH = 15;
export const DURACION_MIN_EN_RUTA_MS = 45000;
