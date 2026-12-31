import { NavLink, useLocation } from 'react-router-dom';
import { useApp } from '../store/AppContext';
import { useAuth } from '../store/AuthContext';
import { statusEstoque } from '../utils/calculos';
import { pode } from '../utils/permissoes';
import { temRecurso } from '../utils/modulos';
import Icon from './Icons';
import { plural } from '../utils/formatters';
import { ativoNoEstoque } from '../utils/itens';

const NAV = [
  { to: '/',              icon: 'inicio',    label: 'Início' },
  // ⚠️ IMPRIMIR NA BARRA (Lote 3 da auditoria, decisão do dono, 14/10/2026):
  // é o gesto mais repetido do dia e ficava dentro de Registrar. No plano
  // Etiquetas ele já era a primeira aba — o Pro é o Etiquetas com estoque, e
  // passa a ter o mesmo atalho. No Seco imprime a etiqueta de abertura.
  { to: '/etiquetas',     icon: 'etiqueta',  label: 'Imprimir', recurso: 'etiquetas' },
  { to: '/registrar',     icon: 'registrar', label: 'Registrar' },
  // Fechar Turno é a AÇÃO CENTRAL da Finalização e estava enterrada na última
  // seção do hub Registrar, enquanto a barra mostrava Relatório — que lá é
  // quase vazio. Aparece só onde o recurso existe, então Produção e Seco não
  // ganham um botão que não faz nada.
  // ícone próprio (o mesmo do cartão em Registrar): era o '+' de Registrar repetido
  { to: '/fechar-turno',  icon: 'frigideira', label: 'Fechar turno', recurso: 'fecharTurno' },
  // "O que vence hoje" é a pergunta mais repetida de uma cozinha — merece a
  // barra, não um card dentro de Registrar. O histórico geral saiu daqui: cada
  // tela já tem a aba "Histórico" dela, e ele continua no hub Registrar.
  { to: '/validades',     icon: 'validade',  label: 'Validades' },
  // Relatório e Configurações SAÍRAM da barra: moram só na Administração.
  // Os dois são gesto de GESTÃO, não de operação, e ocupavam dois dos cinco
  // lugares da barra num tablet que a cozinha usa de mão suja. Quem opera
  // precisa de Início, Registrar, Validades e (na finalização) Fechar turno.
  //
  // A Administração TAMBÉM não entra aqui: a porta dela é o seletor de estoque,
  // uma só. Repetir o mesmo destino na barra de todos os três estoques polui a
  // navegação e faz parecer que são telas diferentes — é o mesmo defeito que
  // "Validades" tinha, aparecendo na barra e como card no hub.
];

// A Administração NÃO tem barra — o Layout nem chama este componente lá.
// Ela tinha dois itens: "Início", que repetia o cartão do próprio hub, e
// "Voltar ao estoque", que repetia o seletor do cabeçalho. Um destino, um
// caminho: o seletor do cabeçalho é a porta entre as áreas, nos dois sentidos.

// Barra do plano AURUM ETIQUETAS — TRÊS itens, e a conta é essa:
//
//  • Imprimir é a tela inicial (`/`). Antes havia "Início" E "Imprimir" como
//    destinos separados, e o dono derrubou com razão: eram a mesma coisa. Num
//    app cuja função é imprimir etiqueta, a tela de abertura É a de imprimir.
//  • "Validades" saiu de vez. Este produto NÃO controla o que está vencendo —
//    ele imprime a etiqueta com a data. Quem quer acompanhar vencimento
//    compra o Aurum Cozinha Pro. Ter a aba aqui prometia um controle que o
//    produto não entrega.
//  • A Administração tem lugar fixo: neste plano não há seletor de área no
//    cabeçalho, então a barra é a única porta dela.
const NAV_ETIQUETAS = [
  // o Desperdício (24/11/2026) é a outra metade da tela inicial: os botões
  // Etiquetas | Desperdício no topo trocam; a aba continua acesa
  { to: '/',        icon: 'etiqueta', label: 'Imprimir', tambem: ['/desperdicio'] },
  // ⚠️ MESMA REGRA DO /ajustes, e ela faltava aqui. O cargo Cozinha não tem
  // `gerenciarProdutos` por padrão: a rota redirecionava em silêncio e a
  // pessoa tocava, a tela piscava e ela voltava sem entender. Pior, na conta
  // nova o vazio da tela de imprimir manda "Cadastrar itens" e apontava para
  // a mesma tela negada — um laço fechado.
  { to: '/itens',   icon: 'caixa',    label: 'Meus itens', cap: 'gerenciarProdutos' },
  // ⚠️ "IMPRESSAS" SAIU DA BARRA (23/11/2026, pedido do dono): a lista virou
  // a aba Impressas do Relatório de etiquetas, dentro da Administração.
  // ⚠️ ERA `soDono` (só a diretoria) e virou CAPACIDADE, a pedido do dono: ele
  // quis poder liberar a Administração para outros cargos. O que é contrato e
  // chave da casa — assinatura, contas da equipe, matriz de acessos e suporte
  // remoto — continua aparecendo só para a conta dona, decidido lá dentro
  // (store/acessosAdmin.js), não aqui na porta.
  // ⚠️ "Administração" e não "Configurações": ali dentro se controla quem tem
  // acesso, a assinatura e o suporte remoto. Chamar de configuração sugere
  // ajuste fino de tela, e a pessoa não procura conta de funcionário ali.
  // ⚠️ /administracao, a MESMA do Pro desde o Lote 4 (era /ajustes, uma tela
  // só deste plano). Os grupos ficam em /administracao/..., e a aba continua
  // acesa dentro deles (NavLink sem `end`).
  // `tambem`: o relatório de etiquetas é aberto da Administração — a aba
  // continua acesa lá dentro.
  { to: '/administracao', icon: 'config', label: 'Administração', cap: 'configurarSistema', tambem: ['/relatorio-etiquetas', '/relatorio-desperdicio', '/folha-vigilancia'] },
];

export default function NavBar({ soEtiquetas = false }) {
  const { produtos, estoque, producoes, permissoes, modulo } = useApp();
  const { sessao, temPermissao, administracaoComSenha } = useAuth();
  // ⚠️ Os badges de estoque ficam FORA do ramo de etiquetas: além de serem
  // sempre 0 lá (não há entrada nem saída), rodavam dois .filter sobre o
  // catálogo inteiro a cada render, de graça.
  // ⚠️ Só o ativo que controla estoque: sem o filtro, item DESATIVADO com
  // mínimo e saldo zero contava como alerta para sempre (achado do Lote 4).
  // ⚠️ E só onde as metas valem: na Finalização o mínimo é o da Produção, e a
  // bolinha ficava acesa para sempre (D5).
  const comMetas = temRecurso(modulo, 'metasDeEstoque');
  const alertas = soEtiquetas || !comMetas ? 0 : produtos.filter(p => {
    if (!ativoNoEstoque(p)) return false;
    const s = statusEstoque(estoque[p.id] ?? 0, p.min, p.max);
    return s === 'critico' || s === 'zerado';
  }).length;
  // badge de produção: receitas cujo produto final está abaixo do mínimo
  const precisaProduzir = soEtiquetas ? 0 : producoes.filter(r => {
    const p = produtos.find(x => x.id === r.produtoFinalId);
    return ativoNoEstoque(p) && p.min > 0 && (estoque[p.id] ?? 0) < p.min;
  }).length;

  // Sem badge de vencimento: este produto não acompanha validade (ver acima).
  if (soEtiquetas) {
    // ⚠️ Duas travas diferentes na mesma lista, de propósito: `soDono` é
    // NÍVEL DE CARGO (só a diretoria abre a Administração) e `cap` é uma
    // CAPACIDADE que o dono pode ligar para a cozinha na matriz de acessos.
    // Usar cargo para as duas tiraria do dono a chance de liberar o cadastro
    // de itens para quem ele quiser.
    // ⚠️ COM A SENHA DA ADMINISTRAÇÃO (23/11/2026) as três abas aparecem para
    // todos, como a engrenagem do Magurō: Meus itens e Administração pedem a
    // senha na própria tela. Banco sem a M62: a trava de antes.
    return <BarraNav itens={NAV_ETIQUETAS.filter(n => administracaoComSenha
      || ((!n.soDono || temPermissao('diretoria')) && (!n.cap || pode(sessao, permissoes, n.cap))),
    )} />;
  }

  const itens = NAV.filter(n => {
    // recurso do módulo primeiro: não adianta ter permissão para uma tela que
    // não existe no estoque aberto
    if (n.recurso && !temRecurso(modulo, n.recurso)) return false;
    if (n.semRecurso && temRecurso(modulo, n.semRecurso)) return false;
    if (!n.cap) return true;
    return pode(sessao, permissoes, n.cap);
  });

  return (
    <BarraNav itens={itens} badges={{
      '/': [
        alertas > 0 && { lado: 'direita', texto: alertas > 9 ? '9+' : String(alertas), cor: 'bg-red-700',
          rotulo: `${plural(alertas, 'produto', 'produtos')} abaixo do mínimo` },
        precisaProduzir > 0 && { lado: 'esquerda', icone: 'producao', cor: 'bg-amber-700',
          rotulo: `${plural(precisaProduzir, 'receita precisa', 'receitas precisam')} ser produzida${precisaProduzir === 1 ? '' : 's'}` },
      ].filter(Boolean),
    }} />
  );
}

// A marcação da barra, uma vez só. As duas variantes (app completo e plano
// etiquetas) usam esta — duas cópias divergiriam, que é o defeito já
// registrado nas abas de Configurações.
function BarraNav({ itens, badges = {} }) {
  const { pathname } = useLocation();
  const listaDe = (to) => {
    const b = badges[to];
    if (!b) return [];
    return Array.isArray(b) ? b.filter(Boolean) : [b].filter(Boolean);
  };
  return (
    <nav aria-label="Navegação principal"
      className="fixed bottom-0 left-0 right-0 z-50 bg-polo-navy/95 backdrop-blur-md border-t border-white/10 shadow-[0_-4px_20px_rgba(0,0,0,0.25)]">
      <div className="flex max-w-3xl mx-auto px-1">
        {itens.map(({ to, icon, label, tambem = [] }) => {
          // acesa também nas telas que se abrem dela (`tambem`)
          const tambemAqui = tambem.some(p => pathname === p || pathname.startsWith(`${p}/`));
          return (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            // ⚠️ REDESIGN (25/11/2026): a aba acesa é um BLOCO DOURADO com texto
            // navy — o círculo claro de antes mal se via
            className={({ isActive }) =>
              `flex-1 my-1.5 deitado:my-1 mx-1 min-h-14 deitado:min-h-11 flex flex-col deitado:flex-row items-center justify-center py-1.5 deitado:py-0 gap-1 deitado:gap-2 text-sm estreito:text-xs font-semibold transition-colors relative
               focus-visible:outline focus-visible:outline-2 focus-visible:outline-polo-gold rounded-xl
               ${isActive || tambemAqui ? 'bg-polo-gold text-polo-navy' : 'text-white/90 active:text-white'}`
            }
          >
            {({ isActive: acesa }) => {
              const isActive = acesa || tambemAqui;
              return (
              <>
                <Icon name={icon} size={20} strokeWidth={isActive ? 2.4 : 2} />
                <span className="leading-none text-center">{label}</span>
                {listaDe(to).map((b, i) => (
                  <span key={i} aria-label={b.rotulo}
                    className={`absolute top-0.5 ${b.lado === 'esquerda' ? 'left-1/4' : 'right-1/4'} ${b.cor || 'bg-red-700'}
                      text-white text-xs rounded-full min-w-5 h-5 px-1 flex items-center justify-center font-bold ring-2 ring-polo-navy`}>
                    {b.icone ? <Icon name={b.icone} size={11} strokeWidth={2.5} /> : b.texto}
                  </span>
                ))}
              </>
              );
            }}
          </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
