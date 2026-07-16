import { useEffect, useState } from 'react';
import { obtenerEstadisticasChofer } from '../../supabaseClient.js';

export default function EstadisticasChofer() {
  const [stats, setStats] = useState(null);
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    const cargar = async () => {
      const datos = await obtenerEstadisticasChofer();
      setStats(datos);
      setCargando(false);
    };

    cargar();
    const intervalo = setInterval(cargar, 60000);
    return () => clearInterval(intervalo);
  }, []);

  if (cargando) {
    return (
      <div className="px-4 sm:px-6 py-4 border-t border-slate-100 text-sm text-slate-500">
        Cargando estadísticas...
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="px-4 sm:px-6 py-4 border-t border-slate-100 text-sm text-amber-700 bg-amber-50">
        Estadísticas no disponibles. Ejecutá <code className="font-mono">supabase/migrate_estadisticas.sql</code>.
      </div>
    );
  }

  const maxHora = Math.max(...stats.horasPico.map((h) => h.total), 1);
  const maxDia = Math.max(...stats.diasOrdenados.map((d) => d.total), 1);

  return (
    <div className="px-4 sm:px-6 py-5 border-t border-slate-100 space-y-5 bg-slate-50">
      <div>
        <h3 className="text-lg font-semibold text-slate-800">Estadísticas</h3>
        <p className="text-sm text-slate-500">Últimos {stats.periodoDias} días de uso de la app</p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {[
          { label: 'Solicitudes', valor: stats.solicitudes, color: 'bg-blue-100 text-blue-800' },
          { label: 'Recogidas', valor: stats.recogidas, color: 'bg-emerald-100 text-emerald-800' },
          { label: 'En ruta', valor: stats.enRuta, color: 'bg-indigo-100 text-indigo-800' },
          { label: 'Canceladas', valor: stats.canceladas, color: 'bg-red-100 text-red-800' },
          { label: 'Expiradas', valor: stats.expiradas, color: 'bg-slate-200 text-slate-700' },
          { label: 'Auto en ruta', valor: stats.autoEnRuta, color: 'bg-violet-100 text-violet-800' },
        ].map(({ label, valor, color }) => (
          <div key={label} className={`rounded-xl px-3 py-3 ${color}`}>
            <p className="text-2xl font-bold tabular-nums">{valor}</p>
            <p className="text-xs font-medium mt-0.5 opacity-80">{label}</p>
          </div>
        ))}
      </div>

      {stats.horasPico.length > 0 && (
        <div>
          <p className="text-sm font-medium text-slate-700 mb-2">Horarios con más solicitudes</p>
          <div className="space-y-2">
            {stats.horasPico.map((hora) => (
              <div key={hora.etiqueta} className="flex items-center gap-3">
                <span className="text-xs text-slate-600 w-20 shrink-0">{hora.etiqueta}</span>
                <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-blue-500 transition-all"
                    style={{ width: `${(hora.total / maxHora) * 100}%` }}
                  />
                </div>
                <span className="text-xs font-medium text-slate-700 w-6 text-right">{hora.total}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <p className="text-sm font-medium text-slate-700 mb-2">Solicitudes por día de la semana</p>
        <div className="flex items-end gap-1.5 h-24">
          {stats.diasOrdenados.map((dia) => (
            <div key={dia.nombre} className="flex-1 flex flex-col items-center gap-1">
              <div
                className="w-full rounded-t-md bg-emerald-500 min-h-[4px] transition-all"
                style={{ height: `${(dia.total / maxDia) * 100}%` }}
                title={`${dia.nombre}: ${dia.total}`}
              />
              <span className="text-[10px] text-slate-500">{dia.nombre}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
