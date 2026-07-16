import { useEffect, useState } from 'react';
import {
  obtenerORegistrarDispositivo,
  actualizarRolDispositivo,
  obtenerRolDispositivo,
  supabaseConfigurado,
  mensajeConfiguracionSupabase,
} from '../supabaseClient.js';
import VistaPasajero from './components/VistaPasajero.jsx';
import VistaChofer from './components/VistaChofer.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';

const ROLES = {
  PASAJERO: 'pasajero',
  CHOFER: 'chofer',
};

export default function App() {
  const [dispositivo, setDispositivo] = useState(null);
  const [rol, setRol] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);

  useEffect(() => {
    let activo = true;

    const inicializar = async () => {
      try {
        if (!supabaseConfigurado()) {
          if (activo) setError(mensajeConfiguracionSupabase());
          return;
        }

        const { data: registro, error: errorRegistro, aviso: avisoRegistro } =
          await obtenerORegistrarDispositivo();

        if (!activo) return;

        if (!registro) {
          setError(errorRegistro || 'No se pudo registrar el dispositivo.');
          return;
        }

        setDispositivo(registro);
        setAviso(avisoRegistro || null);
        setRol(registro.rol || obtenerRolDispositivo() || null);
      } catch (err) {
        if (activo) setError(err.message || 'Error inesperado al iniciar la app.');
      } finally {
        if (activo) setCargando(false);
      }
    };

    inicializar();

    return () => {
      activo = false;
    };
  }, []);

  const cambiarRol = async (nuevoRol) => {
    if (!dispositivo?.device_uuid) return;

    setRol(nuevoRol);
    const actualizado = await actualizarRolDispositivo(dispositivo.device_uuid, nuevoRol);
    if (actualizado) setDispositivo(actualizado);
  };

  if (cargando) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-100">
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-6 py-4 text-amber-800">
          Inicializando dispositivo...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-100">
        <div className="rounded-2xl bg-white border border-red-200 shadow-sm px-6 py-5 text-red-700 max-w-lg space-y-3">
          <h2 className="text-lg font-semibold text-red-800">No se pudo iniciar la app</h2>
          <p className="text-sm leading-relaxed">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-100">
        <div className="max-w-3xl mx-auto px-4 py-6">
          <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-800">CallTaxiCol</h1>
              <p className="text-sm text-slate-500">Viña del Mar, Chile</p>
            </div>

            {dispositivo && (
              <div className="inline-flex rounded-xl bg-slate-200 p-1 self-start">
                {[
                  { id: ROLES.PASAJERO, label: 'Pasajero' },
                  { id: ROLES.CHOFER, label: 'Chofer' },
                ].map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => cambiarRol(id)}
                    className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                      rol === id
                        ? 'bg-white text-blue-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </header>

          {aviso && (
            <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
              {aviso}
            </div>
          )}

          {!dispositivo ? (
            <div className="rounded-xl bg-white border border-slate-200 px-4 py-3 text-slate-600">
              Esperando registro del dispositivo...
            </div>
          ) : !rol ? (
            <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-6 space-y-4">
              <p className="text-slate-700">Elegí cómo vas a usar la app:</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => cambiarRol(ROLES.PASAJERO)}
                  className="rounded-xl bg-blue-600 px-5 py-2.5 text-white font-medium hover:bg-blue-700 transition"
                >
                  Soy pasajero
                </button>
                <button
                  type="button"
                  onClick={() => cambiarRol(ROLES.CHOFER)}
                  className="rounded-xl bg-slate-800 px-5 py-2.5 text-white font-medium hover:bg-slate-900 transition"
                >
                  Soy chofer
                </button>
              </div>
            </div>
          ) : rol === ROLES.PASAJERO ? (
            <VistaPasajero
              dispositivo={dispositivo}
              onActualizarDispositivo={setDispositivo}
            />
          ) : (
            <VistaChofer dispositivo={dispositivo} />
          )}
        </div>
      </div>
    </ErrorBoundary>
  );
}
