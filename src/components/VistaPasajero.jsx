import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import {
  crearSolicitudColectivo,
  expirarSolicitud,
  cancelarSolicitud,
  marcarSolicitudEnRuta,
  obtenerSolicitudReciente,
  coordsSolicitud,
  listarChoferesConectados,
  choferEstaConectado,
  choferTieneUbicacion,
  coordsChofer,
  normalizarChofer,
  esUsuarioFrecuente,
  UMBRAL_USUARIO_FRECUENTE,
  ESTADOS_SOLICITUD,
  supabase,
} from '../../supabaseClient.js';
import { COORDENADAS_VINA, iconoChofer } from '../lib/leafletSetup.js';
import MapaCliente from './MapaCliente.jsx';
import { useCuentaRegresiva } from '../hooks/useCuentaRegresiva.js';
import { useDeteccionEnRuta } from '../hooks/useDeteccionEnRuta.js';
import { encontrarChoferMasCercano, formatearDistancia } from '../lib/geo.js';

export default function VistaPasajero({ dispositivo, onActualizarDispositivo }) {
  const [lineas, setLineas] = useState([]);
  const [lineasSeleccionadas, setLineasSeleccionadas] = useState([]);
  const [solicitud, setSolicitud] = useState(null);
  const [ubicacion, setUbicacion] = useState(null);
  const [ubicacionActual, setUbicacionActual] = useState(null);
  const [choferes, setChoferes] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [solicitando, setSolicitando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [marcandoRuta, setMarcandoRuta] = useState(false);
  const [avisoRuta, setAvisoRuta] = useState(null);
  const [error, setError] = useState(null);
  const watchIdRef = useRef(null);

  useEffect(() => {
    if (!supabase || !dispositivo?.id) {
      setCargando(false);
      return;
    }

    const cargarDatos = async () => {
      const [{ data: lineasData }, solicitudReciente] = await Promise.all([
        supabase.from('lineas').select('id, numero, nombre, color').order('numero'),
        dispositivo?.id ? obtenerSolicitudReciente(dispositivo.id) : null,
      ]);

      if (lineasData) setLineas(lineasData);
      if (solicitudReciente) {
        setSolicitud(solicitudReciente);
        setUbicacion(coordsSolicitud(solicitudReciente));
        if (solicitudReciente.lineas_aceptadas?.length) {
          setLineasSeleccionadas(solicitudReciente.lineas_aceptadas);
        }
      }

      setCargando(false);
    };

    cargarDatos();
  }, [dispositivo?.id]);

  useEffect(() => {
    if (!dispositivo?.id) return;

    supabase
      .from('dispositivos')
      .update({ lineas_seleccionadas: lineasSeleccionadas })
      .eq('id', dispositivo.id);
  }, [lineasSeleccionadas, dispositivo?.id]);

  useEffect(() => {
    if (lineasSeleccionadas.length === 0) {
      setChoferes([]);
      return;
    }

    const cargarChoferes = async () => {
      const lista = await listarChoferesConectados(lineasSeleccionadas, lineas);
      setChoferes(lista);
    };

    cargarChoferes();

    const canal = supabase
      .channel('choferes-pasajero')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'choferes' },
        (payload) => {
          setChoferes((prev) => {
            let lista = [...prev];

            if (payload.eventType === 'DELETE') {
              return lista.filter((c) => c.id !== payload.old.id);
            }

            const registro = payload.new;
            lista = lista.filter((c) => c.id !== registro.id);

            const lineaVisible = lineasSeleccionadas.some((id) => {
              const linea = lineas.find((l) => l.id === id);
              return (
                String(registro.linea) === String(linea?.numero) ||
                String(registro.linea_id) === String(id)
              );
            });

            if (lineaVisible && choferEstaConectado(registro)) {
              lista.push(normalizarChofer(registro, lineas));
            }

            return lista;
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(canal);
    };
  }, [lineasSeleccionadas, lineas]);

  useEffect(() => {
    if (lineasSeleccionadas.length === 0 || !navigator.geolocation) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (geo) => {
        setUbicacionActual({
          lat: geo.coords.latitude,
          lng: geo.coords.longitude,
          speed: geo.coords.speed,
          timestamp: geo.timestamp,
        });
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [lineasSeleccionadas]);

  useEffect(() => {
    if (!dispositivo?.id) return;

    const canal = supabase
      .channel(`solicitud-pasajero-${dispositivo.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'solicitudes_pasajeros',
          filter: `dispositivo_id=eq.${dispositivo.id}`,
        },
        (payload) => {
          setSolicitud(payload.new);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(canal);
    };
  }, [dispositivo?.id]);

  const manejarExpiracion = useCallback(async () => {
    if (!solicitud?.id) return;
    const actualizada = await expirarSolicitud(solicitud.id, dispositivo?.id);
    if (actualizada) setSolicitud(actualizada);
  }, [solicitud?.id, dispositivo?.id]);

  const { formateado, expirado } = useCuentaRegresiva(
    solicitud?.estado === ESTADOS_SOLICITUD.ESPERANDO ? solicitud.tiempo_limite : null,
    manejarExpiracion
  );

  const cancelarSolicitudActiva = async () => {
    if (!solicitud?.id) return;
    setCancelando(true);
    setError(null);
    const actualizada = await cancelarSolicitud(solicitud.id, dispositivo?.id);
    setCancelando(false);
    if (!actualizada) {
      setError('No se pudo cancelar la solicitud.');
      return;
    }
    setSolicitud(actualizada);
    setAvisoRuta(null);
  };

  const toggleLinea = (lineaId) => {
    setLineasSeleccionadas((prev) =>
      prev.includes(lineaId) ? prev.filter((id) => id !== lineaId) : [...prev, lineaId]
    );
  };

  const solicitarColectivo = async () => {
    setError(null);

    if (lineasSeleccionadas.length === 0) {
      setError('Seleccioná al menos una línea antes de solicitar.');
      return;
    }

    if (!navigator.geolocation) {
      setError('Tu navegador no soporta geolocalización.');
      return;
    }

    setSolicitando(true);

    navigator.geolocation.getCurrentPosition(
      async (geo) => {
        const coords = {
          lat: geo.coords.latitude,
          lng: geo.coords.longitude,
        };

        const resultado = await crearSolicitudColectivo({
          dispositivoId: dispositivo.id,
          lineasAceptadas: lineasSeleccionadas,
          lat: coords.lat,
          lng: coords.lng,
          lineasCatalogo: lineas,
        });

        setSolicitando(false);

        if (!resultado?.solicitud) {
          setError('No se pudo crear la solicitud. Revisá la tabla solicitudes_pasajeros.');
          return;
        }

        if (resultado.dispositivo && onActualizarDispositivo) {
          onActualizarDispositivo(resultado.dispositivo);
        }

        setUbicacion(coords);
        setSolicitud(resultado.solicitud);
        setAvisoRuta(null);
      },
      () => {
        setSolicitando(false);
        setError('No se pudo obtener tu ubicación. Activá el GPS.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const etiquetaLineasSolicitud = (solicitudActual) => {
    const ids = solicitudActual?.lineas_aceptadas ?? [];
    const numeros = ids
      .map((id) => lineas.find((l) => String(l.id) === String(id))?.numero ?? id)
      .join(', ');
    return numeros || null;
  };

  const ubicacionReferencia = ubicacion || ubicacionActual;
  const choferesEnMapa = choferes.filter(choferTieneUbicacion);

  const choferMasCercano = useMemo(
    () => encontrarChoferMasCercano(ubicacionReferencia, choferesEnMapa, coordsChofer),
    [ubicacionReferencia, choferesEnMapa]
  );
  const centroMapa = ubicacionReferencia
    ? [ubicacionReferencia.lat, ubicacionReferencia.lng]
    : COORDENADAS_VINA;

  const esperando =
    solicitud?.estado === ESTADOS_SOLICITUD.ESPERANDO && !expirado;
  const enRuta = solicitud?.estado === ESTADOS_SOLICITUD.EN_RUTA;
  const recogido = solicitud?.estado === ESTADOS_SOLICITUD.RECOGIDO;
  const cancelado = solicitud?.estado === ESTADOS_SOLICITUD.CANCELADO;
  const monitorearVelocidad = esperando || recogido;

  const marcarEnRuta = useCallback(
    async (automatico = false, chofer = null) => {
      if (!solicitud?.id) return;
      setMarcandoRuta(true);
      setError(null);

      const lineaNumero = chofer?.linea_numero ?? chofer?.linea;
      const actualizada = await marcarSolicitudEnRuta(solicitud.id, dispositivo?.id, {
        automatico,
        choferId: chofer?.id,
        lineaNumero,
      });

      setMarcandoRuta(false);

      if (!actualizada) {
        setError('No se pudo marcar el viaje en ruta.');
        return;
      }

      setSolicitud(actualizada);
      if (automatico) {
        setAvisoRuta('Detectamos movimiento en colectivo. Ya no aparecés en el mapa de espera.');
      }
    },
    [solicitud?.id, dispositivo?.id]
  );

  const onDetectadoEnRuta = useCallback(
    ({ chofer }) => {
      marcarEnRuta(true, chofer);
    },
    [marcarEnRuta]
  );

  useDeteccionEnRuta({
    activo: monitorearVelocidad && !marcandoRuta,
    ubicacion: ubicacionActual,
    choferes: choferesEnMapa,
    coordsChofer,
    onDetectado: onDetectadoEnRuta,
    requiereChoferCercano: esperando,
  });

  if (cargando) {
    return (
      <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-800">
        Cargando líneas de colectivo...
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 sm:p-6 space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold text-slate-800">Vista Pasajero</h2>
          {esUsuarioFrecuente(dispositivo) && (
            <span className="rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2.5 py-1">
              Usuario frecuente · {dispositivo.contador_usos} viajes
            </span>
          )}
        </div>
        <p className="text-sm text-slate-500 mt-1">
          Elegí tus líneas para ver colectivos en el mapa y solicitá un taxi. Tenés 10 minutos de espera.
          {!esUsuarioFrecuente(dispositivo) && (dispositivo?.contador_usos ?? 0) > 0 && (
            <> · {UMBRAL_USUARIO_FRECUENTE - (dispositivo.contador_usos ?? 0)} solicitud
            {UMBRAL_USUARIO_FRECUENTE - (dispositivo.contador_usos ?? 0) !== 1 ? 'es' : ''} para usuario frecuente</>
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {lineas.map((linea) => {
          const seleccionada = lineasSeleccionadas.includes(linea.id);
          return (
            <button
              key={linea.id}
              type="button"
              onClick={() => toggleLinea(linea.id)}
              className={`flex items-center gap-2 rounded-lg border-2 px-3 py-2 text-left text-sm transition ${
                seleccionada
                  ? 'border-blue-500 bg-blue-50 text-blue-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300'
              }`}
            >
              <span
                className="h-3 w-3 rounded-full shrink-0"
                style={{ background: linea.color || '#64748b' }}
              />
              <span>
                Línea {linea.numero}
                {linea.nombre ? ` — ${linea.nombre}` : ''}
              </span>
            </button>
          );
        })}
      </div>

      {lineas.length === 0 && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          No hay líneas cargadas. Creá la tabla <code className="font-mono">lineas</code> en Supabase.
        </div>
      )}

      {lineasSeleccionadas.length > 0 && (
        <div className="rounded-lg bg-blue-50 border border-blue-200 px-4 py-3 text-sm text-blue-800">
          {choferes.length} colectivo{choferes.length !== 1 ? 's' : ''} conectado
          {choferes.length !== 1 ? 's' : ''}
          {choferesEnMapa.length < choferes.length && (
            <> · {choferesEnMapa.length} con ubicación en el mapa</>
          )}
        </div>
      )}

      {choferes.length > 0 && choferesEnMapa.length === 0 && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
          Hay choferes conectados pero aún no transmiten ubicación. Ejecutá{' '}
          <code className="font-mono">supabase/migrate_choferes.sql</code> en Supabase para verlos en el mapa.
        </div>
      )}

      {choferMasCercano && (
        <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-5 py-4">
          <p className="text-xs uppercase tracking-wide text-indigo-500 font-medium">
            Colectivo más cercano
          </p>
          <p className="text-3xl font-bold text-indigo-900 tabular-nums mt-1">
            {formatearDistancia(choferMasCercano.distanciaMetros)}
          </p>
          <p className="text-sm text-indigo-700 mt-2">
            <strong>{choferMasCercano.chofer.nombre}</strong> ({choferMasCercano.chofer.alias})
            {' · '}
            Patente {choferMasCercano.chofer.patente}
            {' · '}
            Línea{' '}
            {choferMasCercano.chofer.linea_numero ?? choferMasCercano.chofer.linea_id ?? choferMasCercano.chofer.linea}
          </p>
        </div>
      )}

      {lineasSeleccionadas.length > 0 && choferes.length > 0 && !ubicacionReferencia && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
          Activá el GPS para calcular la distancia al colectivo más cercano.
        </div>
      )}

      {esperando && (
        <div className="rounded-xl bg-blue-600 text-white px-5 py-4 text-center">
          <p className="text-sm uppercase tracking-wide text-blue-100">Tiempo restante</p>
          <p className="text-4xl font-bold tabular-nums mt-1">{formateado}</p>
          <p className="text-sm text-blue-100 mt-2">
            Esperando colectivo
            {etiquetaLineasSolicitud(solicitud) ? ` de la línea ${etiquetaLineasSolicitud(solicitud)}` : ''}...
          </p>
        </div>
      )}

      {(esperando || recogido) && (
        <div className="flex flex-col sm:flex-row gap-2">
          {esperando && (
            <button
              type="button"
              onClick={cancelarSolicitudActiva}
              disabled={cancelando || marcandoRuta}
              className="flex-1 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 transition"
            >
              {cancelando ? 'Cancelando...' : 'Cancelar solicitud'}
            </button>
          )}
          <button
            type="button"
            onClick={() => marcarEnRuta(false)}
            disabled={marcandoRuta || cancelando}
            className="flex-1 rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-700 disabled:bg-slate-300 transition"
          >
            {marcandoRuta ? 'Marcando...' : 'En ruta'}
          </button>
        </div>
      )}

      {monitorearVelocidad && (
        <p className="text-xs text-slate-500 text-center">
          Si subís al colectivo, tocá &quot;En ruta&quot; o se detectará automáticamente por velocidad y GPS.
        </p>
      )}

      {avisoRuta && (
        <div className="rounded-lg bg-violet-50 border border-violet-200 px-4 py-3 text-sm text-violet-800">
          {avisoRuta}
        </div>
      )}

      {solicitud?.estado === ESTADOS_SOLICITUD.EXPIRADO && (
        <div className="rounded-lg bg-slate-100 border border-slate-200 px-4 py-3 text-sm text-slate-600">
          Tu solicitud expiró sin ser recogida. Podés solicitar nuevamente.
        </div>
      )}

      {cancelado && (
        <div className="rounded-lg bg-orange-50 border border-orange-200 px-4 py-3 text-sm text-orange-800">
          Cancelaste la solicitud. Podés solicitar nuevamente cuando quieras.
        </div>
      )}

      {recogido && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-5 py-4 text-center">
          <p className="text-lg font-semibold text-emerald-800">¡Colectivo en camino!</p>
          <p className="text-sm text-emerald-600 mt-1">
            Un chofer marcó tu solicitud. Tocá &quot;En ruta&quot; al subir al vehículo.
          </p>
        </div>
      )}

      {enRuta && (
        <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-5 py-4 text-center">
          <p className="text-lg font-semibold text-indigo-800">Viaje en curso</p>
          <p className="text-sm text-indigo-600 mt-1">
            Ya no aparecés como pasajero en espera en el mapa. ¡Buen viaje!
          </p>
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={solicitarColectivo}
        disabled={solicitando || esperando}
        className="w-full rounded-xl bg-emerald-600 px-4 py-3 font-semibold text-white hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition"
      >
        {solicitando ? 'Obteniendo ubicación...' : esperando ? 'Solicitud en curso' : 'Solicitar Colectivo'}
      </button>

      <MapaCliente className="h-80 sm:h-96 rounded-xl overflow-hidden border border-slate-200">
        <MapContainer
          key="mapa-pasajero"
          center={centroMapa}
          zoom={15}
          style={{ height: '100%', width: '100%' }}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {choferesEnMapa.map((chofer) => {
            const { lat, lng } = coordsChofer(chofer);
            const lineaNumero = chofer.linea_numero ?? chofer.linea ?? chofer.linea_id;
            const esElMasCercano = choferMasCercano?.chofer.id === chofer.id;
            const distanciaTexto =
              ubicacionReferencia && esElMasCercano
                ? formatearDistancia(choferMasCercano.distanciaMetros)
                : null;

            return (
              <Marker key={chofer.id} position={[lat, lng]} icon={iconoChofer}>
                <Popup>
                  <strong>{chofer.nombre}</strong> ({chofer.alias})
                  {esElMasCercano && distanciaTexto && (
                    <>
                      <br />
                      <em>Más cercano · {distanciaTexto}</em>
                    </>
                  )}
                  <br />
                  Patente: {chofer.patente}
                  <br />
                  Línea {lineaNumero}
                </Popup>
              </Marker>
            );
          })}
          {ubicacionReferencia && (
            <Marker position={[ubicacionReferencia.lat, ubicacionReferencia.lng]}>
              <Popup>
                {ubicacion ? 'Tu ubicación de espera' : 'Tu ubicación actual'}
              </Popup>
            </Marker>
          )}
        </MapContainer>
      </MapaCliente>
    </div>
  );
}
