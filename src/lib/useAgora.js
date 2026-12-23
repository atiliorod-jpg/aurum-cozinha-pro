import { useEffect, useState } from 'react';
import { hoje, fmtHora } from '../utils/formatters';

const lerRelogio = () => ({ dia: hoje(), hora: fmtHora() });

/**
 * O dia e a hora de AGORA ({ dia: 'AAAA-MM-DD', hora: 'HH:MM' }) para a tela
 * que fica aberta: muda sozinho, uma vez por minuto.
 *
 * ⚠️ POR QUE EXISTE (22/12/2026). A lista de Validades é a que fica aberta na
 * bancada, e ela parava no relógio de quando abriu: o pote de prazo em horas
 * vencia com a tela dizendo "válida", e a virada do dia também passava batida.
 *
 * Com o app atrás de outro ou a tela apagada não há relógio nenhum rodando; na
 * volta ele acerta na hora.
 */
export function useAgora() {
  const [agora, setAgora] = useState(lerRelogio);

  useEffect(() => {
    let relogio = null;
    // na VIRADA do minuto, e não "a cada 60 s desde que abriu": senão o pote das
    // 12:00 podia passar quase um minuto como válido
    const marcar = () => {
      clearTimeout(relogio);
      if (document.visibilityState === 'hidden') return;
      relogio = setTimeout(conferir, 60_000 - (Date.now() % 60_000));
    };
    const conferir = () => {
      const novo = lerRelogio();
      // o mesmo minuto devolve o mesmo objeto: a tela não é redesenhada à toa
      setAgora(antes => (antes.dia === novo.dia && antes.hora === novo.hora ? antes : novo));
      marcar();
    };
    marcar();
    document.addEventListener('visibilitychange', conferir);
    return () => { clearTimeout(relogio); document.removeEventListener('visibilitychange', conferir); };
  }, []);

  return agora;
}
