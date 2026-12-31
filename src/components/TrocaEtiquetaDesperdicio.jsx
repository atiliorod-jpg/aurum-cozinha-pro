import { Link } from 'react-router-dom';
import Icon from './Icons';

// =====================================================================
//  ETIQUETAS | DESPERDÍCIO (24/11/2026, decisão do dono: botões no topo)
//  Dois botões grandes no alto da tela inicial do Aurum Etiquetas. A barra de
//  baixo continua com as 3 abas; a pessoa que entrou pelo nome vale nas duas
//  telas, sem digitar a senha de novo.
// =====================================================================
const MODOS = [
  { id: 'etiquetas', para: '/', rotulo: 'Etiquetas', icone: 'etiqueta' },
  { id: 'desperdicio', para: '/desperdicio', rotulo: 'Desperdício', icone: 'perda' },
];

// ⚠️ REDESIGN (25/11/2026): controle segmentado de 56 px; a tela aberta em
// navy com o ícone dourado NAS DUAS (o vermelho fica só para descartar).
// ⚠️ A letra acompanha a largura (14 a 16): com 16 fixo, "DESPERDÍCIO" estourava
// o botão num celular de 360 px. Mais estreito que isso (letra do Android
// aumentada), o ícone sai e ficam as palavras.
export default function TrocaEtiquetaDesperdicio({ atual }) {
  return (
    <nav aria-label="Etiquetas ou desperdício" className="grid grid-cols-2 gap-1.5 bg-white border-2 border-polo-linha rounded-2xl p-1.5">
      {MODOS.map(m => {
        const ativo = m.id === atual;
        return (
          <Link key={m.id} to={m.para} aria-current={ativo ? 'page' : undefined}
            className={`min-h-14 rounded-xl font-titulo font-black uppercase text-[clamp(13px,4vw,16px)] sm:tracking-wide
              inline-flex items-center justify-center gap-1.5 sm:gap-2 active:scale-[0.98] transition-transform
              ${ativo ? 'bg-polo-navy text-white' : 'text-polo-navy hover:bg-polo-beige'}`}>
            <span className={`estreito:hidden ${ativo ? 'text-polo-gold' : ''}`}><Icon name={m.icone} size={22} /></span>{m.rotulo}
          </Link>
        );
      })}
    </nav>
  );
}
