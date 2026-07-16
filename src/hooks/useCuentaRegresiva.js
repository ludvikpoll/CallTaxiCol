import { useEffect, useRef, useState } from 'react';

export function formatearTiempoRestante(ms) {
  if (ms <= 0) return '00:00';
  const minutos = Math.floor(ms / 60000);
  const segundos = Math.floor((ms % 60000) / 1000);
  return `${String(minutos).padStart(2, '0')}:${String(segundos).padStart(2, '0')}`;
}

export function useCuentaRegresiva(tiempoLimite, onExpirado) {
  const [restanteMs, setRestanteMs] = useState(null);
  const expiradoRef = useRef(false);

  useEffect(() => {
    expiradoRef.current = false;

    if (!tiempoLimite) {
      setRestanteMs(null);
      return;
    }

    const tick = () => {
      const diff = new Date(tiempoLimite).getTime() - Date.now();

      if (diff <= 0) {
        setRestanteMs(0);
        if (!expiradoRef.current) {
          expiradoRef.current = true;
          onExpirado?.();
        }
        return;
      }

      setRestanteMs(diff);
    };

    tick();
    const intervalo = setInterval(tick, 1000);
    return () => clearInterval(intervalo);
  }, [tiempoLimite, onExpirado]);

  return {
    restanteMs,
    formateado: restanteMs === null ? null : formatearTiempoRestante(restanteMs),
    expirado: restanteMs === 0,
  };
}
