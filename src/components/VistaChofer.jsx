import { useEffect, useState, useCallback, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import {
  supabase,
  solicitudVigente,
  marcarSolicitudRecogida,
  coordsSolicitud,
  obtenerChoferPorDispositivo,
  guardarPerfilChofer,
  actualizarUbicacionChofer,
  desconectarChofer,
  marcarChoferActivo,
  normalizarChofer,
  choferEstaConectado,
  choferTieneUbicacion,
} from '../../supabaseClient.js';
import { COORDENADAS_VINA, iconoPasajero } from '../lib/leafletSetup.js';
import MapaCliente from './MapaCliente.jsx';
import EstadisticasChofer from './EstadisticasChofer.jsx';

function AjustarVista({ puntos }) {
  const map = useMap();

  useEffect(() => {
    if (puntos.length === 0) return;
    const bounds = L.latLngBounds(puntos.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
  }, [puntos, map]);

  return null;
}

function PopupPasajero({ solicitud, lineas, onRecoger, marcando }) {
  const limite = new Date(solicitud.tiempo_limite).toLocaleTimeString();
  const etiquetaLineas = (solicitud.lineas_aceptadas ?? [])
    .map((id) => lineas.find((l) => String(l.id) === String(id))?.numero ?? id)
    .join(', ');

  return (
    <div className="min-w-[10rem] space-y-2">
      <p className="font-semibold text-slate-800">Pasajero esperando</p>
      <p className="text-sm text-slate-600">Línea(s) {etiquetaLineas || '—'}</p>
      <p className="text-sm text-slate-500">Vence: {limite}</p>
      <button
        type="button"
        onClick={() => onRecoger(solicitud.id)}
        disabled={marcando}
        className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:bg-slate-300 transition"
      >
        {marcando ? 'Marcando...' : 'Marcar como recogido'}
      </button>
    </div>
  );
}

export default function VistaChofer({ dispositivo }) {
  const [solicitudes, setSolicitudes] = useState([]);
  const [lineas, setLineas] = useState([]);
  const [chofer, setChofer] = useState(null);
  const [perfil, setPerfil] = useState({ nombre: '', alias: '', patente: '', lineaId: '' });
  const [cargando, setCargando] = useState(true);
  const [marcandoId, setMarcandoId] = useState(null);
  const [conectado, setConectado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const watchIdRef = useRef(null);

  const filtrarVigentes = useCallback((lista) => lista.filter(solicitudVigente), []);

  const detenerGps = useCallback(async () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (chofer?.id) {
      const actualizado = await desconectarChofer(chofer.id);
      if (actualizado) setChofer(normalizarChofer(actualizado, lineas));
    }
    setConectado(false);
  }, [chofer?.id]);

  useEffect(() => {
    if (!supabase || !dispositivo?.id) {
      setCargando(false);
      return;
    }

    const cargar = async () => {
      const ahora = new Date().toISOString();

      const [{ data: lineasData }, { data: solicitudesData }, perfilChofer] = await Promise.all([
        supabase.from('lineas').select('id, numero, nombre').order('numero'),
        supabase
          .from('solicitudes_pasajeros')
          .select('id, dispositivo_id, latitud, longitud, lineas_aceptadas, estado, tiempo_limite, creado_at')
          .eq('estado', 'esperando')
          .gt('tiempo_limite', ahora),
        dispositivo?.id ? obtenerChoferPorDispositivo(dispositivo.id) : null,
      ]);

      if (lineasData) setLineas(lineasData);
      if (solicitudesData) setSolicitudes(filtrarVigentes(solicitudesData));

      if (perfilChofer) {
        const normalizado = normalizarChofer(perfilChofer, lineasData ?? []);
        setChofer(normalizado);
        setPerfil({
          nombre: normalizado?.nombre ?? '',
          alias: normalizado?.alias ?? '',
          patente: perfilChofer.patente ?? '',
          lineaId: String(normalizado?.linea_id ?? ''),
        });
        setConectado(choferEstaConectado(perfilChofer));
      }

      setCargando(false);
    };

    cargar();

    const canal = supabase
      .channel('solicitudes-chofer')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'solicitudes_pasajeros' },
        (payload) => {
          setSolicitudes((prev) => {
            let lista = [...prev];
            if (payload.eventType === 'DELETE') {
              lista = lista.filter((s) => s.id !== payload.old.id);
            } else {
              const registro = payload.new;
              lista = lista.filter((s) => s.id !== registro.id);
              if (solicitudVigente(registro)) lista.push(registro);
            }
            return filtrarVigentes(lista);
          });
        }
      )
      .subscribe();

    const limpieza = setInterval(() => {
      setSolicitudes((prev) => filtrarVigentes(prev));
    }, 5000);

    return () => {
      supabase.removeChannel(canal);
      clearInterval(limpieza);
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, [dispositivo?.id, filtrarVigentes]);

  const recogerPasajero = async (solicitudId) => {
    setMarcandoId(solicitudId);
    const lineaNumero = chofer?.linea_numero ?? chofer?.linea;
    const actualizada = await marcarSolicitudRecogida(solicitudId, chofer?.id, lineaNumero);
    if (actualizada) {
      setSolicitudes((prev) => prev.filter((s) => s.id !== solicitudId));
    }
    setMarcandoId(null);
  };

  const conectarChofer = async () => {
    setError(null);

    if (!perfil.nombre.trim() || !perfil.alias.trim() || !perfil.patente.trim() || !perfil.lineaId) {
      setError('Completá nombre, alias, patente y línea antes de conectarte.');
      return;
    }

    if (!navigator.geolocation) {
      setError('Tu navegador no soporta geolocalización.');
      return;
    }

    const lineaElegida = lineas.find((l) => String(l.id) === String(perfil.lineaId));
    if (!lineaElegida) {
      setError('Seleccioná una línea válida.');
      return;
    }

    setGuardando(true);

    const { data: guardado, error: errorGuardado } = await guardarPerfilChofer({
      dispositivoId: dispositivo.id,
      nombre: perfil.nombre.trim(),
      alias: perfil.alias.trim(),
      patente: perfil.patente.trim(),
      lineaNumero: lineaElegida.numero,
    });

    setGuardando(false);

    if (!guardado) {
      setError(errorGuardado || 'No se pudo guardar el perfil del chofer.');
      return;
    }

    const normalizado = normalizarChofer(guardado, lineas);
    setChofer(normalizado);
    setConectado(true);

    const activado = await marcarChoferActivo(guardado.id);
    if (activado) setChofer(normalizarChofer(activado, lineas));

    watchIdRef.current = navigator.geolocation.watchPosition(
      async (geo) => {
        const { data: actualizado, error: errorGps } = await actualizarUbicacionChofer({
          choferId: guardado.id,
          lat: geo.coords.latitude,
          lng: geo.coords.longitude,
        });
        if (actualizado) setChofer(normalizarChofer(actualizado, lineas));
        if (errorGps) setError(errorGps);
      },
      () => {
        setError('No se pudo obtener tu ubicación GPS.');
        detenerGps();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  };

  const puntosMapa = solicitudes.map((s) => coordsSolicitud(s));

  if (cargando) {
    return (
      <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-800">
        Cargando vista chofer...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-800">Perfil del chofer</h2>
          <p className="text-sm text-slate-500 mt-1">
            Completá tus datos y conectate para que los pasajeros te vean en el mapa.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <label className="text-sm text-slate-600 space-y-1">
            Nombre
            <input
              type="text"
              value={perfil.nombre}
              onChange={(e) => setPerfil((p) => ({ ...p, nombre: e.target.value }))}
              disabled={conectado}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100"
              placeholder="Juan Pérez"
            />
          </label>
          <label className="text-sm text-slate-600 space-y-1">
            Alias
            <input
              type="text"
              value={perfil.alias}
              onChange={(e) => setPerfil((p) => ({ ...p, alias: e.target.value }))}
              disabled={conectado}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100"
              placeholder="Juancho"
            />
          </label>
          <label className="text-sm text-slate-600 space-y-1">
            Patente
            <input
              type="text"
              value={perfil.patente}
              onChange={(e) => setPerfil((p) => ({ ...p, patente: e.target.value }))}
              disabled={conectado}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100 uppercase"
              placeholder="ABCD12"
            />
          </label>
          <label className="text-sm text-slate-600 space-y-1">
            Línea
            <select
              value={perfil.lineaId}
              onChange={(e) => setPerfil((p) => ({ ...p, lineaId: e.target.value }))}
              disabled={conectado}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100"
            >
              <option value="">— Elegir línea —</option>
              {lineas.map((linea) => (
                <option key={linea.id} value={linea.id}>
                  Línea {linea.numero}{linea.nombre ? ` — ${linea.nombre}` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>

        {error && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {conectado ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-700 flex-1">
              Conectado · los pasajeros pueden ver tu ubicación en tiempo real
            </div>
            <button
              type="button"
              onClick={detenerGps}
              className="rounded-xl bg-slate-700 px-5 py-2.5 text-white font-medium hover:bg-slate-800 transition"
            >
              Desconectar
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={conectarChofer}
            disabled={guardando}
            className="w-full rounded-xl bg-blue-600 px-4 py-3 font-semibold text-white hover:bg-blue-700 disabled:bg-slate-300 transition"
          >
            {guardando ? 'Guardando...' : 'Conectarme y transmitir ubicación'}
          </button>
        )}
      </div>

      <div className="rounded-2xl bg-white shadow-sm border border-slate-200 overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-slate-800">Pasajeros en espera</h2>
            <p className="text-sm text-slate-500 mt-0.5">Solicitudes activas con tiempo vigente</p>
          </div>
          <span className="rounded-full bg-emerald-100 text-emerald-800 text-sm font-medium px-3 py-1">
            {solicitudes.length} activo{solicitudes.length !== 1 ? 's' : ''}
          </span>
        </div>

        <MapaCliente className="h-[24rem] sm:h-[28rem]">
          <MapContainer
            key="mapa-chofer"
            center={COORDENADAS_VINA}
            zoom={13}
            style={{ height: '100%', width: '100%' }}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <AjustarVista puntos={puntosMapa} />
            {solicitudes.map((solicitud) => {
              const { lat, lng } = coordsSolicitud(solicitud);
              return (
                <Marker key={solicitud.id} position={[lat, lng]} icon={iconoPasajero}>
                  <Popup>
                    <PopupPasajero
                      solicitud={solicitud}
                      lineas={lineas}
                      onRecoger={recogerPasajero}
                      marcando={marcandoId === solicitud.id}
                    />
                  </Popup>
                </Marker>
              );
            })}
          </MapContainer>
        </MapaCliente>

        <EstadisticasChofer />
      </div>
    </div>
  );
}
