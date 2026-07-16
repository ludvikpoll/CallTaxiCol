import { useEffect, useState } from 'react';

/**
 * Leaflet solo puede inicializarse en el navegador.
 * Evita pantallas en blanco al montar MapContainer antes de que el DOM esté listo.
 */
export default function MapaCliente({ className, children }) {
  const [listo, setListo] = useState(false);

  useEffect(() => {
    setListo(true);
  }, []);

  if (!listo) {
    return (
      <div className={`flex items-center justify-center bg-slate-100 text-slate-500 text-sm ${className ?? ''}`}>
        Cargando mapa...
      </div>
    );
  }

  return <div className={className}>{children}</div>;
}
