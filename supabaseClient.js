import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? '';
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';

const supabaseListo =
  Boolean(supabaseUrl && supabaseKey) && /^https?:\/\/.+/.test(supabaseUrl);

export const supabase = supabaseListo ? createClient(supabaseUrl, supabaseKey) : null;

export const supabaseConfigurado = () => supabase !== null;

export const mensajeConfiguracionSupabase = () =>
  'Faltan las credenciales de Supabase. Creá un archivo .env en la raíz del proyecto con VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY (desde Supabase → Project Settings → API), guardá el archivo y reiniciá npm run dev.';

const formatearErrorSupabase = (error) => {
  if (error?.code === '42501') {
    return 'Supabase bloqueó el acceso por políticas RLS. Ejecutá el archivo supabase/setup.sql en el SQL Editor de Supabase.';
  }
  if (error?.code === 'PGRST205') {
    return `Falta la tabla en Supabase: ${error.message}. Ejecutá supabase/setup.sql en el SQL Editor.`;
  }
  if (error?.code === '23505' && error?.message?.includes('patente')) {
    return 'Esa patente ya está registrada. Usá la misma patente de antes o elegí otra.';
  }
  return error?.message || 'Error desconocido de Supabase';
};

const conTimeout = (promesa, ms = 8000, mensaje = 'La conexión con Supabase tardó demasiado.') =>
  Promise.race([
    promesa,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(mensaje)), ms)
    ),
  ]);

export const UMBRAL_USUARIO_FRECUENTE = 5;

export const esUsuarioFrecuente = (dispositivo) =>
  (dispositivo?.contador_usos ?? 0) >= UMBRAL_USUARIO_FRECUENTE;

const fragmentoTemporal = (fecha = new Date()) => ({
  dia_semana: fecha.getDay(),
  hora: fecha.getHours(),
});

const etiquetaLineas = (lineaIds = [], lineasCatalogo = []) =>
  lineaIds
    .map((id) => lineasCatalogo.find((l) => String(l.id) === String(id))?.numero ?? id)
    .join(', ');

export const registrarEventoEstadistico = async ({
  tipo,
  dispositivoId = null,
  solicitudId = null,
  choferId = null,
  linea = null,
  rol = null,
  metadata = {},
}) => {
  if (!supabase) return;

  const { error } = await supabase.from('eventos_estadisticos').insert({
    tipo,
    dispositivo_id: dispositivoId,
    solicitud_id: solicitudId,
    chofer_id: choferId,
    linea,
    rol,
    ...fragmentoTemporal(),
    metadata,
  });

  if (error) {
    console.warn('Evento estadístico no registrado:', error.message);
  }
};

export const registrarAccesoDispositivo = async (dispositivoId, rol = null) => {
  if (!supabase || !dispositivoId) return null;

  const ahora = new Date().toISOString();

  const { data, error } = await supabase
    .from('dispositivos')
    .update({ ultimo_acceso_at: ahora })
    .eq('id', dispositivoId)
    .select('*')
    .single();

  if (error?.code === 'PGRST204') return null;

  if (!error && data) {
    await registrarEventoEstadistico({
      tipo: 'app_abierta',
      dispositivoId,
      rol,
    });
    return data;
  }

  return null;
};

export const incrementarContadorUsos = async (dispositivoId) => {
  if (!supabase || !dispositivoId) return null;

  const { data: rpcData, error: rpcError } = await supabase.rpc('incrementar_contador_usos', {
    p_dispositivo_id: dispositivoId,
  });

  if (!rpcError && rpcData != null) {
    const { data } = await supabase.from('dispositivos').select('*').eq('id', dispositivoId).single();
    return data;
  }

  const { data: actual } = await supabase
    .from('dispositivos')
    .select('contador_usos')
    .eq('id', dispositivoId)
    .single();

  if (!actual) return null;

  const nuevoContador = (actual.contador_usos ?? 0) + 1;
  const { data, error } = await supabase
    .from('dispositivos')
    .update({
      contador_usos: nuevoContador,
      ultimo_acceso_at: new Date().toISOString(),
    })
    .eq('id', dispositivoId)
    .select('*')
    .single();

  if (error?.code === 'PGRST204') return null;

  return error ? null : data;
};

/**
 * Obtiene el ID del dispositivo del localStorage o crea uno nuevo en la base de datos si no existe.
 * @returns {Promise<{ data: object|null, error: string|null }>}
 */
export const obtenerORegistrarDispositivo = async () => {
  if (!supabase) return { data: null, error: mensajeConfiguracionSupabase() };

  let deviceUuid = localStorage.getItem('device_uuid');
  if (!deviceUuid) {
    deviceUuid = crypto.randomUUID();
    localStorage.setItem('device_uuid', deviceUuid);
  }

  try {
    const { data, error } = await conTimeout(
      supabase
        .from('dispositivos')
        .upsert([{ device_uuid: deviceUuid }], { onConflict: 'device_uuid' })
        .select()
        .single()
    );

    if (error) {
      console.error('Error al registrar el dispositivo en Supabase:', error);
      return {
        data: crearDispositivoLocal(deviceUuid),
        error: null,
        aviso: formatearErrorSupabase(error),
      };
    }

    const actualizado = await registrarAccesoDispositivo(data.id, data.rol);
    const registro = actualizado ?? data;

    return { data: registro, error: null, aviso: null };
  } catch (err) {
    console.error('Error al registrar el dispositivo:', err);
    return {
      data: crearDispositivoLocal(deviceUuid),
      error: null,
      aviso: err.message || 'Sin conexión a Supabase. Modo local activado.',
    };
  }
};

const crearDispositivoLocal = (deviceUuid) => ({
  device_uuid: deviceUuid,
  rol: localStorage.getItem('device_rol'),
});

/**
 * Actualiza el rol del dispositivo en Supabase y localStorage.
 */
export const actualizarRolDispositivo = async (deviceUuid, rol) => {
  localStorage.setItem('device_rol', rol);
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('dispositivos')
    .update({ rol })
    .eq('device_uuid', deviceUuid)
    .select()
    .single();

  if (error) {
    console.error('Error al actualizar el rol:', error);
    return null;
  }

  return data;
};

/**
 * Obtiene el rol guardado localmente o en la base de datos.
 */
export const obtenerRolDispositivo = () => localStorage.getItem('device_rol');

const MINUTOS_ESPERA = 10;

export const calcularTiempoLimite = () =>
  new Date(Date.now() + MINUTOS_ESPERA * 60 * 1000).toISOString();

export const solicitudVigente = (solicitud) =>
  solicitud?.estado === 'esperando' && new Date(solicitud.tiempo_limite) > new Date();

export const ESTADOS_SOLICITUD = {
  ESPERANDO: 'esperando',
  RECOGIDO: 'recogido',
  EN_RUTA: 'en_ruta',
  CANCELADO: 'cancelado',
  EXPIRADO: 'expirado',
};

const actualizarEstadoSolicitud = async (solicitudId, payload) => {
  let result = await supabase
    .from('solicitudes_pasajeros')
    .update(payload)
    .eq('id', solicitudId)
    .select('*')
    .single();

  if (result.error?.code === 'PGRST204') {
    const { cerrado_por, recogido_at, chofer_recogio_id, ...minimo } = payload;
    result = await supabase
      .from('solicitudes_pasajeros')
      .update(minimo)
      .eq('id', solicitudId)
      .select('*')
      .single();
  }

  return result;
};

export const coordsSolicitud = (solicitud) => ({
  lat: solicitud?.latitud ?? solicitud?.lat,
  lng: solicitud?.longitud ?? solicitud?.lng,
});

/**
 * Crea una solicitud de colectivo para el pasajero.
 * @returns {Promise<{ solicitud: object, dispositivo: object|null }|null>}
 */
export const crearSolicitudColectivo = async ({
  dispositivoId,
  lineasAceptadas,
  lat,
  lng,
  lineasCatalogo = [],
}) => {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('solicitudes_pasajeros')
    .insert({
      dispositivo_id: dispositivoId,
      lineas_aceptadas: lineasAceptadas,
      latitud: lat,
      longitud: lng,
      estado: 'esperando',
      tiempo_limite: calcularTiempoLimite(),
    })
    .select('*')
    .single();

  if (error) {
    console.error('Error al crear solicitud:', error);
    return null;
  }

  const lineaEtiqueta = etiquetaLineas(lineasAceptadas, lineasCatalogo);

  const [dispositivo] = await Promise.all([
    incrementarContadorUsos(dispositivoId),
    registrarEventoEstadistico({
      tipo: 'solicitud_creada',
      dispositivoId,
      solicitudId: data.id,
      linea: lineaEtiqueta || null,
      rol: 'pasajero',
      metadata: { lineas_aceptadas: lineasAceptadas },
    }),
  ]);

  return { solicitud: data, dispositivo };
};

/**
 * Marca una solicitud como expirada.
 */
export const expirarSolicitud = async (solicitudId, dispositivoId = null) => {
  if (!supabase) return null;

  const ahora = new Date().toISOString();
  let result = await supabase
    .from('solicitudes_pasajeros')
    .update({ estado: 'expirado', cerrado_por: 'timer' })
    .eq('id', solicitudId)
    .select()
    .single();

  if (result.error?.code === 'PGRST204') {
    result = await supabase
      .from('solicitudes_pasajeros')
      .update({ estado: 'expirado' })
      .eq('id', solicitudId)
      .select()
      .single();
  }

  if (result.error) {
    console.error('Error al expirar solicitud:', result.error);
    return null;
  }

  await registrarEventoEstadistico({
    tipo: 'solicitud_expirada',
    dispositivoId: dispositivoId ?? result.data?.dispositivo_id,
    solicitudId,
    rol: 'pasajero',
  });

  return result.data;
};

/**
 * Cancela la solicitud activa del pasajero (deja de aparecer en el mapa).
 */
export const cancelarSolicitud = async (solicitudId, dispositivoId = null) => {
  if (!supabase) return null;

  const result = await actualizarEstadoSolicitud(solicitudId, {
    estado: ESTADOS_SOLICITUD.CANCELADO,
    cerrado_por: 'pasajero',
  });

  if (result.error) {
    console.error('Error al cancelar solicitud:', result.error);
    return null;
  }

  await registrarEventoEstadistico({
    tipo: 'solicitud_cancelada',
    dispositivoId: dispositivoId ?? result.data?.dispositivo_id,
    solicitudId,
    rol: 'pasajero',
  });

  return result.data;
};

/**
 * Marca al pasajero como en ruta (manual o por detección de velocidad).
 */
export const marcarSolicitudEnRuta = async (
  solicitudId,
  dispositivoId = null,
  { automatico = false, choferId = null, lineaNumero = null } = {}
) => {
  if (!supabase) return null;

  const ahora = new Date().toISOString();
  const payload = {
    estado: ESTADOS_SOLICITUD.EN_RUTA,
    cerrado_por: automatico ? 'auto_velocidad' : 'pasajero',
    recogido_at: ahora,
  };
  if (choferId) payload.chofer_recogio_id = choferId;

  const result = await actualizarEstadoSolicitud(solicitudId, payload);

  if (result.error) {
    console.error('Error al marcar en ruta:', result.error);
    return null;
  }

  await registrarEventoEstadistico({
    tipo: automatico ? 'solicitud_auto_en_ruta' : 'solicitud_en_ruta',
    dispositivoId: dispositivoId ?? result.data?.dispositivo_id,
    solicitudId,
    choferId,
    linea: lineaNumero ? String(lineaNumero) : null,
    rol: 'pasajero',
    metadata: { automatico },
  });

  return result.data;
};

/**
 * Marca una solicitud como recogida por el chofer.
 */
export const marcarSolicitudRecogida = async (solicitudId, choferId = null, lineaNumero = null) => {
  if (!supabase) return null;

  const ahora = new Date().toISOString();
  const payload = {
    estado: 'recogido',
    recogido_at: ahora,
    cerrado_por: 'chofer',
  };
  if (choferId) payload.chofer_recogio_id = choferId;

  let result = await supabase
    .from('solicitudes_pasajeros')
    .update(payload)
    .eq('id', solicitudId)
    .eq('estado', 'esperando')
    .select('*')
    .single();

  if (result.error?.code === 'PGRST204') {
    result = await supabase
      .from('solicitudes_pasajeros')
      .update({ estado: 'recogido' })
      .eq('id', solicitudId)
      .eq('estado', 'esperando')
      .select('*')
      .single();
  }

  if (result.error) {
    console.error('Error al marcar solicitud como recogida:', result.error);
    return null;
  }

  await registrarEventoEstadistico({
    tipo: 'solicitud_recogida',
    dispositivoId: result.data?.dispositivo_id,
    solicitudId,
    choferId,
    linea: lineaNumero ? String(lineaNumero) : null,
    rol: 'chofer',
  });

  return result.data;
};

/**
 * Obtiene la solicitud activa del dispositivo, si existe.
 */
export const obtenerSolicitudActiva = async (dispositivoId) => {
  if (!supabase) return null;

  const ahora = new Date().toISOString();

  const { data, error } = await supabase
    .from('solicitudes_pasajeros')
    .select('*')
    .eq('dispositivo_id', dispositivoId)
    .eq('estado', 'esperando')
    .gt('tiempo_limite', ahora)
    .order('creado_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('Error al obtener solicitud activa:', error);
    return null;
  }

  return data;
};

/**
 * Última solicitud relevante para la UI del pasajero.
 */
export const obtenerSolicitudReciente = async (dispositivoId) => {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('solicitudes_pasajeros')
    .select('*')
    .eq('dispositivo_id', dispositivoId)
    .order('creado_at', { ascending: false })
    .limit(10);

  if (error) {
    console.error('Error al obtener solicitud reciente:', error);
    return null;
  }

  const haceUnaHora = Date.now() - 60 * 60 * 1000;

  for (const solicitud of data ?? []) {
    if (solicitud.estado === ESTADOS_SOLICITUD.ESPERANDO && solicitudVigente(solicitud)) {
      return solicitud;
    }
    if (solicitud.estado === ESTADOS_SOLICITUD.RECOGIDO) return solicitud;
    if (
      solicitud.estado === ESTADOS_SOLICITUD.EN_RUTA &&
      new Date(solicitud.creado_at).getTime() > haceUnaHora
    ) {
      return solicitud;
    }
  }

  return null;
};

const NOMBRES_DIA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

/**
 * Estadísticas agregadas para el panel del chofer (últimos 7 días).
 */
export const obtenerEstadisticasChofer = async () => {
  if (!supabase) return null;

  const hace7dias = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: eventos, error } = await supabase
    .from('eventos_estadisticos')
    .select('tipo, dia_semana, hora, linea, creado_at')
    .gte('creado_at', hace7dias)
    .order('creado_at', { ascending: false });

  if (error) {
    console.warn('Estadísticas no disponibles:', error.message);
    return null;
  }

  const resumen = {
    solicitudes: 0,
    recogidas: 0,
    canceladas: 0,
    enRuta: 0,
    autoEnRuta: 0,
    expiradas: 0,
    porHora: {},
    porDia: {},
  };

  for (const evento of eventos ?? []) {
    switch (evento.tipo) {
      case 'solicitud_creada':
        resumen.solicitudes++;
        break;
      case 'solicitud_recogida':
        resumen.recogidas++;
        break;
      case 'solicitud_cancelada':
        resumen.canceladas++;
        break;
      case 'solicitud_en_ruta':
        resumen.enRuta++;
        break;
      case 'solicitud_auto_en_ruta':
        resumen.autoEnRuta++;
        resumen.enRuta++;
        break;
      case 'solicitud_expirada':
        resumen.expiradas++;
        break;
      default:
        break;
    }

    if (evento.tipo === 'solicitud_creada') {
      const claveHora = `${evento.dia_semana}-${evento.hora}`;
      resumen.porHora[claveHora] = (resumen.porHora[claveHora] ?? 0) + 1;
      const dia = NOMBRES_DIA[evento.dia_semana] ?? '?';
      resumen.porDia[dia] = (resumen.porDia[dia] ?? 0) + 1;
    }
  }

  const horasPico = Object.entries(resumen.porHora)
    .map(([clave, total]) => {
      const [dia, hora] = clave.split('-').map(Number);
      return {
        etiqueta: `${NOMBRES_DIA[dia] ?? '?'} ${String(hora).padStart(2, '0')}:00`,
        total,
        dia,
        hora,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);

  const diasOrdenados = NOMBRES_DIA.map((nombre) => ({
    nombre,
    total: resumen.porDia[nombre] ?? 0,
  }));

  return { ...resumen, horasPico, diasOrdenados, periodoDias: 7 };
};

export const choferEstaConectado = (chofer) =>
  Boolean(chofer?.activo ?? chofer?.conectado);

export const choferTieneUbicacion = (chofer) =>
  chofer?.latitud != null && chofer?.longitud != null;

export const choferVisible = (chofer) =>
  choferEstaConectado(chofer) && choferTieneUbicacion(chofer);

export const coordsChofer = (chofer) => ({
  lat: chofer.latitud,
  lng: chofer.longitud,
});

export const parsearNombreAlias = (nombreAlias = '') => {
  const match = nombreAlias.match(/^(.+?)\s*\((.+?)\)\s*$/);
  if (match) return { nombre: match[1].trim(), alias: match[2].trim() };

  const partes = nombreAlias.split('|').map((s) => s.trim());
  if (partes.length >= 2) return { nombre: partes[0], alias: partes[1] };

  return { nombre: nombreAlias, alias: '' };
};

export const formatearNombreAlias = (nombre, alias) =>
  alias.trim() ? `${nombre.trim()} (${alias.trim()})` : nombre.trim();

export const normalizarChofer = (chofer, lineas = []) => {
  if (!chofer) return null;

  const { nombre, alias } = parsearNombreAlias(
    chofer.nombre_alias ?? chofer.nombre ?? ''
  );

  const lineaRegistro = lineas.find(
    (l) =>
      String(l.numero) === String(chofer.linea) ||
      String(l.id) === String(chofer.linea_id)
  );

  return {
    ...chofer,
    nombre,
    alias,
    linea_id: lineaRegistro?.id ?? chofer.linea_id,
    linea_numero: lineaRegistro?.numero ?? chofer.linea,
    conectado: choferEstaConectado(chofer),
  };
};

export const obtenerChoferPorDispositivo = async (dispositivoId) => {
  if (!supabase) return null;

  const { data: porDispositivo, error: errorDispositivo } = await supabase
    .from('choferes')
    .select('*')
    .eq('dispositivo_id', dispositivoId)
    .maybeSingle();

  if (!errorDispositivo && porDispositivo) return porDispositivo;

  const choferIdLocal = localStorage.getItem(`chofer_id_${dispositivoId}`);
  if (!choferIdLocal) return null;

  const { data, error } = await supabase
    .from('choferes')
    .select('*')
    .eq('id', choferIdLocal)
    .maybeSingle();

  if (error) {
    console.error('Error al obtener chofer:', error);
    return null;
  }

  return data;
};

export const guardarPerfilChofer = async ({
  dispositivoId,
  nombre,
  alias,
  patente,
  lineaNumero,
}) => {
  if (!supabase) return { data: null, error: mensajeConfiguracionSupabase() };

  const payload = {
    nombre_alias: formatearNombreAlias(nombre, alias),
    patente: patente.trim().toUpperCase(),
    linea: String(lineaNumero),
    activo: false,
    actualizado_at: new Date().toISOString(),
  };

  const vincularDispositivo = async (choferId) => {
    localStorage.setItem(`chofer_id_${dispositivoId}`, choferId);

    let result = await supabase
      .from('choferes')
      .update({ ...payload, dispositivo_id: dispositivoId })
      .eq('id', choferId)
      .select('*')
      .single();

    if (
      result.error?.code === 'PGRST204' &&
      result.error.message?.includes('dispositivo_id')
    ) {
      result = await supabase
        .from('choferes')
        .update(payload)
        .eq('id', choferId)
        .select('*')
        .single();
    }

    return result;
  };

  const buscarChoferExistente = async () => {
    const porDispositivo = await obtenerChoferPorDispositivo(dispositivoId);
    if (porDispositivo?.id) return porDispositivo.id;

    const { data: porPatente, error: errorPatente } = await supabase
      .from('choferes')
      .select('id')
      .eq('patente', payload.patente)
      .maybeSingle();

    if (!errorPatente && porPatente?.id) return porPatente.id;

    return null;
  };

  const choferExistenteId = await buscarChoferExistente();

  let result = choferExistenteId
    ? await vincularDispositivo(choferExistenteId)
    : await supabase
        .from('choferes')
        .insert({ ...payload, dispositivo_id: dispositivoId })
        .select('*')
        .single();

  if (
    result.error?.code === 'PGRST204' &&
    result.error.message?.includes('dispositivo_id')
  ) {
    result = await supabase.from('choferes').insert(payload).select('*').single();
    if (result.data?.id) {
      localStorage.setItem(`chofer_id_${dispositivoId}`, result.data.id);
    }
  }

  if (result.error?.code === '23505') {
    const choferId = await buscarChoferExistente();
    if (choferId) {
      result = await vincularDispositivo(choferId);
    }
  }

  if (result.error) {
    console.error('Error al guardar perfil del chofer:', result.error);
    const mensaje =
      result.error.code === 'PGRST204'
        ? `${result.error.message}. Ejecutá supabase/migrate_choferes.sql en Supabase.`
        : formatearErrorSupabase(result.error);
    return { data: null, error: mensaje };
  }

  if (result.data?.id) {
    localStorage.setItem(`chofer_id_${dispositivoId}`, result.data.id);
  }

  return { data: result.data, error: null };
};

export const actualizarUbicacionChofer = async ({ choferId, lat, lng }) => {
  if (!supabase) return { data: null, error: 'Supabase no configurado' };

  const base = {
    activo: true,
    actualizado_at: new Date().toISOString(),
  };

  let result = await supabase
    .from('choferes')
    .update({ ...base, latitud: lat, longitud: lng })
    .eq('id', choferId)
    .select('*')
    .single();

  if (result.error?.message?.includes('latitud')) {
    result = await supabase
      .from('choferes')
      .update(base)
      .eq('id', choferId)
      .select('*')
      .single();
  }

  if (result.error) {
    console.error('Error al actualizar ubicación del chofer:', result.error);
    return { data: null, error: result.error.message };
  }

  const sinGpsEnDb = !choferTieneUbicacion(result.data);

  return {
    data: result.data,
    error: sinGpsEnDb
      ? 'Conectado sin GPS en mapa. Ejecutá supabase/migrate_choferes.sql para ubicación en tiempo real.'
      : null,
  };
};

export const marcarChoferActivo = async (choferId) => {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('choferes')
    .update({
      activo: true,
      actualizado_at: new Date().toISOString(),
    })
    .eq('id', choferId)
    .select('*')
    .single();

  if (error) {
    console.error('Error al activar chofer:', error);
    return null;
  }

  return data;
};

export const desconectarChofer = async (choferId) => {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('choferes')
    .update({
      activo: false,
      actualizado_at: new Date().toISOString(),
    })
    .eq('id', choferId)
    .select('*')
    .single();

  if (error) {
    console.error('Error al desconectar chofer:', error);
    return null;
  }

  return data;
};

export const listarChoferesConectados = async (lineaIds = [], lineasCatalogo = []) => {
  if (!supabase || lineaIds.length === 0) return [];

  const numerosLinea = lineaIds.map((id) => {
    const linea = lineasCatalogo.find((l) => String(l.id) === String(id));
    return String(linea?.numero ?? id);
  });

  const { data, error } = await supabase
    .from('choferes')
    .select('*')
    .eq('activo', true)
    .in('linea', numerosLinea);

  if (error) {
    console.error('Error al listar choferes:', error);
    return [];
  }

  return (data ?? [])
    .filter(choferEstaConectado)
    .map((c) => normalizarChofer(c, lineasCatalogo));
};
