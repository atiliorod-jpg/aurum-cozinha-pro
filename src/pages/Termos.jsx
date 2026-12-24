import { useNavigate } from 'react-router-dom';

/**
 * Termos de uso — página inteira, imprimível, em formato de contrato.
 *
 * ⚠️ Por que página e não modal: os termos anteriores eram um resumo
 * explicativo dentro de um modal do login. Não falavam de propriedade
 * intelectual, cópia, rescisão nem responsabilidade, e não dava para guardar
 * nem imprimir. Um cliente que assina uma mensalidade espera poder salvar o que
 * aceitou.
 *
 * ⚠️ "Como se fosse PDF" NÃO gera PDF. Usa `window.print()` + o `@media print`
 * global (`src/index.css`), e o navegador oferece "Salvar como PDF". É o mesmo
 * mecanismo do guia de impressora, já testado — sem biblioteca nova, sem peso
 * a mais no bundle do tablet.
 */

// ⚠️ VERSÃO E DATA. O aceite é gravado junto com a versão: sem ela, não há como
// dizer o que a pessoa aceitou no dia em que o texto mudar. Desde a M69
// (24/12/2026) ele mora na tabela `aceites_termos`, com a hora do servidor, e o
// app PEDE DE NOVO quando este número muda: na Administração, nunca na frente
// de imprimir (components/AceiteDosTermos.jsx). Só suba o número quando o texto
// mudar para o cliente.
//
// 1.2 (10/09/2026) — o texto voltou a descrever o que o app faz: o teste
// deixou de ser automático (M41) e é liberado pela Aurum; a Aurum pode abrir a
// conta com senha inicial que ela conhece e trocar o e-mail a pedido; os
// nomes dos responsáveis e o registro de cada impressão (relatório, M43)
// entraram nos dados tratados.
// Complemento no mesmo dia, AINDA na 1.2, a pedido do dono: o contrato anual
// com impressora (prevalência do contrato, encargos de atraso, impressora em
// comodato, uma por grupo econômico, e a exceção de fidelidade na cl. 10),
// e as regras do "Indique e ganhe" (cl. 2), que a tela de pagamento anuncia.
// Complemento de 22/09/2026, ainda na 1.2: unidades adicionais (cl. 2) —
// outro CNPJ na mesma conta, 1/3 do plano por unidade por mês (M46).
//
// 1.3 (30/09/2026, decisão do dono) — a impressora deixou de ser CEDIDA em
// comodato no plano anual por contrato e passou a ser VENDIDA em parcelas no
// 1º ano, no mesmo Pix do sistema (M60): 12 × R$ 60, 2 × R$ 290 ou 1 × R$ 560.
// Saem a regra de "uma impressora por grupo econômico" e a devolução; entra
// o saldo das parcelas cobrado conforme o contrato quando se encerra antes.
// Versão nova porque muda o que se compra, não só como se escreve.
//
// 1.4 (24/11/2026, decisão do dono) — saem as UNIDADES ADICIONAIS (outro CNPJ
// na mesma conta): cada CNPJ passa a ser uma conta. Entram os APARELHOS
// CONECTADOS (M64): o plano inclui até 3 aparelhos com a conta aberta; cada
// aparelho a mais custa R$ 20 por mês, com o 1º mês pago antes de liberar.
// Complemento no mesmo dia, ainda na 1.4: os registros de desperdício entram
// nos dados tratados (cl. 12) — o checklist do Magurō no Aurum Etiquetas.
export const TERMOS_VERSAO = '1.4';
export const TERMOS_VIGENCIA = '24 de novembro de 2026';

function Clausula({ n, titulo, children }) {
  return (
    <section className="mb-5 break-inside-avoid">
      <h2 className="font-bold text-polo-navy text-sm mb-1.5">{n}. {titulo}</h2>
      <div className="space-y-2 text-sm text-gray-700 leading-relaxed">{children}</div>
    </section>
  );
}

export default function Termos() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-polo-beige">
      <div className="max-w-3xl mx-auto p-5 print:p-0 print:max-w-none">

        <div className="flex items-center justify-between gap-3 mb-5 print:hidden">
          <button onClick={() => navigate(-1)}
            className="text-sm font-semibold text-polo-navy flex items-center gap-1 min-h-11">
            <span aria-hidden="true" className="text-lg leading-none">‹</span> Voltar
          </button>
          <button onClick={() => window.print()}
            className="bg-polo-navy text-polo-gold font-bold text-xs px-4 py-2.5 rounded-lg">
            Salvar em PDF
          </button>
        </div>

        <div className="bg-white rounded-2xl p-6 print:p-0 print:rounded-none">
          <header className="border-b border-gray-200 pb-4 mb-5">
            <p className="text-xs font-bold text-polo-navy uppercase tracking-wide">
              Aurum Serviços Gastronômicos
            </p>
            <h1 className="text-xl font-bold text-polo-navy mt-1">
              Termos de Uso, Licença de Software e Política de Privacidade
            </h1>
            <p className="text-xs text-gray-600 mt-1">
              Versão {TERMOS_VERSAO} · em vigor desde {TERMOS_VIGENCIA}
            </p>
          </header>

          {/* A base normativa vem no começo: é o que explica por que o produto
              existe, e é o argumento mais forte que ele tem. */}
          <div className="bg-polo-beige rounded-lg p-4 mb-6 break-inside-avoid">
            <p className="font-bold text-polo-navy text-sm mb-1.5">Base normativa</p>
            <p className="text-sm text-gray-700 leading-relaxed">
              A <strong>RDC nº 216/2004 da ANVISA</strong>, que regula os serviços de alimentação
              em todo o país, determina no item <strong>4.8.18</strong> que o alimento preparado e
              conservado sob refrigeração ou congelamento traga na embalagem, no mínimo:{' '}
              <strong>designação do produto, data de preparo e prazo de validade</strong>. Estados e
              municípios podem exigir mais — em São Paulo, a Portaria CVS 3/2026 substitui a CVS
              5/2013 a partir de 04/10/2026 e passa a determinar que se observe o prazo indicado
              pelo fabricante no rótulo.
            </p>
            <p className="text-sm text-gray-700 leading-relaxed mt-2">
              O Aurum imprime a etiqueta com esses campos. <strong>O cumprimento da norma, porém,
              é do estabelecimento</strong> — ver cláusula 7.
            </p>
          </div>

          <Clausula n="1" titulo="Objeto e partes">
            <p>
              Este instrumento regula o uso do software <strong>Aurum</strong> ("o sistema"),
              fornecido pela <strong>Aurum Serviços Gastronômicos</strong> ("a contratada"), pelo
              estabelecimento que realiza o cadastro ("o contratante").
            </p>
            <p>
              O cadastro e o uso do sistema implicam aceitação integral destes termos. O aceite é
              registrado com data e versão.
            </p>
          </Clausula>

          <Clausula n="2" titulo="Produtos, preços e pagamento">
            <p>
              O sistema tem dois produtos, contratados separadamente:{' '}
              <strong>Aurum Etiquetas</strong>, restrito ao cadastro de itens e à impressão de
              etiquetas de validade; e <strong>Aurum Cozinha Pro</strong>, que acrescenta estoque,
              recebimento, produção, relatórios e demais funções. O Aurum Cozinha Pro está em
              pré-lançamento e só é contratado mediante liberação da contratada.
            </p>
            <p>
              Os valores vigentes são apresentados no momento da contratação e na tela de
              assinatura, nos planos mensal, semestral e anual. O pagamento é feito por Pix, com
              ativação manual pela contratada após a confirmação. A contratada pode reajustar os valores mediante aviso prévio de 30 dias,
              sem efeito sobre período já pago.
            </p>
            {/* ⚠️ Complemento de 10/09/2026, na MESMA versão 1.2 (pedido do
                dono): a Aurum passou a fechar plano anual por contrato assinado,
                com impressora em comodato, fidelidade e multa. Sem estes
                parágrafos, os Termos diziam o contrário do contrato — a cl. 10
                prometia sair "a qualquer tempo, sem multa". */}
            <p>
              <strong>Contratação por contrato assinado.</strong> A compra da impressora em parcelas, e
              qualquer outra contratação feita por contrato assinado entre as partes, é regida também
              pelo respectivo contrato, que define a forma de pagamento, os encargos de atraso e o que
              acontece no encerramento antes do prazo. Havendo conflito, <strong>prevalece o
              contrato</strong>.
            </p>
            <p>
              Nas contratações pagas em parcelas, o atraso sujeita o contratante a multa de 2%, juros
              de 1% ao mês calculados dia a dia e correção pelo IPCA. Esses encargos podem ser cobrados
              em separado ou somados à parcela seguinte, inclusive no QR Code de pagamento exibido no
              sistema. Com mais de 10 dias de atraso, o acesso pode ser suspenso, com os dados
              preservados.
            </p>
            {/* ⚠️ 1.3 (30/09/2026): a impressora é VENDIDA em parcelas (M60),
                não mais cedida. Os valores estão aqui porque são cobrados no
                QR do sistema, como o dos aparelhos a mais. */}
            <p>
              <strong>Impressora (opcional).</strong> A contratada vende a impressora térmica de
              etiquetas em parcelas, somadas à cobrança do sistema no primeiro ano:{' '}
              <strong>12 parcelas mensais de R$ 60,00, 2 parcelas semestrais de R$ 290,00 ou 1 parcela
              anual de R$ 560,00</strong>, conforme a forma de pagamento escolhida, que fica mantida
              enquanto houver parcela da impressora a pagar. Quitadas as parcelas, a impressora passa a
              ser do contratante e a cobrança volta a ser somente a do sistema. Cada impressora a mais
              segue os mesmos valores. Se a contratação for encerrada
              antes da quitação, <strong>o saldo das parcelas da impressora é cobrado conforme o
              contrato</strong>.
            </p>
            {/* ⚠️ 1.4 (24/11/2026, pedido do dono): no lugar das unidades
                adicionais (outro CNPJ na mesma conta, M46), os aparelhos
                conectados (M64). O valor está nos Termos porque é cobrado no
                QR do sistema. */}
            <p>
              <strong>Aparelhos conectados.</strong> Cada conta corresponde a um estabelecimento, com o
              seu CNPJ. O plano Aurum Etiquetas inclui <strong>até 3 (três) aparelhos</strong> com a conta
              aberta ao mesmo tempo. Cada aparelho a mais acrescenta <strong>R$ 20,00 (vinte reais) por
              mês</strong> à assinatura: o primeiro mês é pago antes de o aparelho ser liberado, e os
              seguintes entram no valor cobrado no sistema, com os mesmos descontos dos planos semestral
              e anual. Sair da conta num aparelho libera a vaga dele; o aparelho sem uso por 30 (trinta)
              dias também a libera.
            </p>
            <p>
              <strong>Indique e ganhe.</strong> O contratante que indicar outro estabelecimento ganha{' '}
              <strong>1 (um) mês grátis</strong> quando o indicado contratar qualquer plano pago e tiver o
              primeiro pagamento confirmado. A indicação vale quando o indicado informa quem o indicou no
              primeiro contato com a contratada — a mensagem de indicação do sistema já faz isso. Cada
              estabelecimento indicado gera um único mês grátis, e não conta a indicação de
              estabelecimento do mesmo grupo econômico do contratante nem de quem já foi cliente. O mês
              grátis equivale a 30 (trinta) dias a mais de acesso e, no pagamento mensal, dispensa a
              parcela seguinte; não é convertido em dinheiro. A contratada pode alterar ou encerrar o
              programa mediante aviso, mantidos os meses já conquistados.
            </p>
          </Clausula>

          <Clausula n="3" titulo="Período de teste">
            {/* ⚠️ Dizia "contado da criação da conta" — regra que acabou em
                03/09/2026 (M41). Hoje a conta nasce esperando liberação e a
                Aurum escolhe a data do teste conta a conta. */}
            <p>
              O acesso é <strong>liberado pela contratada</strong>: a conta criada fica aguardando
              liberação até que a contratada conceda o período de teste gratuito ou registre o
              pagamento. A duração do teste é informada no momento da liberação.
            </p>
            <p>
              Cada estabelecimento tem direito a <strong>um único período de teste gratuito</strong>,
              vinculado ao <strong>CNPJ</strong> informado no cadastro: um mesmo CNPJ não obtém novo
              período de teste mediante criação de nova conta.
            </p>
            <p>
              Encerrado o teste sem contratação, o acesso é suspenso e{' '}
              <strong>os dados são preservados</strong>, ficando disponíveis caso o contratante
              assine posteriormente.
            </p>
          </Clausula>

          <Clausula n="4" titulo="Propriedade intelectual">
            <p>
              O sistema, seu código-fonte, sua interface, seus textos, o layout das etiquetas, a
              biblioteca de itens e as tabelas de referência são de{' '}
              <strong>propriedade exclusiva da contratada</strong> e protegidos pela Lei nº
              9.610/1998 (direitos autorais) e pela Lei nº 9.609/1998 (software).
            </p>
            <p><strong>É expressamente vedado ao contratante:</strong></p>
            <ul className="list-disc pl-5 space-y-1">
              <li>copiar, reproduzir ou distribuir o sistema, no todo ou em parte;</li>
              <li>revender, sublicenciar, ceder, alugar ou emprestar o acesso a terceiros;</li>
              <li>fazer engenharia reversa, descompilar ou tentar obter o código-fonte;</li>
              <li>
                extrair a biblioteca de itens, as tabelas de validade ou o layout das etiquetas
                para uso fora do sistema;
              </li>
              <li>
                utilizar o sistema, seu conteúdo ou sua estrutura para desenvolver, direta ou
                indiretamente, <strong>produto ou serviço concorrente</strong>;
              </li>
              <li>remover ou alterar marcas, avisos de titularidade ou identificação da contratada.</li>
            </ul>
            <p>
              O descumprimento autoriza a <strong>suspensão imediata do acesso</strong>, sem
              devolução de valores, e sujeita o infrator às sanções civis e penais cabíveis.
            </p>
            <p>
              <strong>Os dados operacionais lançados pelo contratante</strong> (itens, prazos,
              registros, etiquetas emitidas) <strong>são dele</strong>, e podem ser exportados a
              qualquer momento.
            </p>
          </Clausula>

          <Clausula n="5" titulo="Licença de uso">
            <p>
              A contratada concede licença <strong>não exclusiva, intransferível e revogável</strong>,
              limitada ao estabelecimento identificado no cadastro e válida enquanto durar a
              assinatura ou o período de teste. A licença não transfere propriedade sobre o sistema.
            </p>
          </Clausula>

          <Clausula n="6" titulo="Obrigações do contratante">
            <ul className="list-disc pl-5 space-y-1">
              <li>fornecer dados cadastrais verdadeiros, incluindo CNPJ próprio e válido;</li>
              <li>manter a guarda das credenciais, respondendo pelo uso feito com elas;</li>
              <li>
                quando a conta for entregue pela contratada, <strong>trocar a senha inicial</strong>{' '}
                no primeiro acesso (Administração → Trocar minha senha);
              </li>
              <li>conceder acesso apenas a pessoal autorizado do estabelecimento;</li>
              <li>
                <strong>conferir e definir os prazos de validade</strong> aplicáveis aos seus
                produtos, conforme a cláusula 7.
              </li>
            </ul>
          </Clausula>

          {/* ⚠️ A cláusula que mais protege o dono. Não prometer conformidade
              seria omissão perigosa: quem responde pela validade é o RT do
              estabelecimento, e o app não tem como validar processo nenhum. */}
          <Clausula n="7" titulo="Limitação de responsabilidade e responsabilidade sanitária">
            <p>
              O sistema é uma <strong>ferramenta de registro e impressão</strong>. Ele imprime a
              etiqueta com os dados que o contratante cadastra.
            </p>
            <p>
              <strong>
                O sistema não valida processos produtivos, não realiza análise laboratorial e não
                garante conformidade sanitária.
              </strong>{' '}
              Os prazos e as faixas de temperatura oferecidos na biblioteca de itens são{' '}
              <strong>sugestões de partida</strong>, baseadas em referências públicas do setor, e
              devem ser conferidos e ajustados ao processo, à embalagem e aos equipamentos de cada
              cozinha.
            </p>
            <p>
              <strong>
                A definição da validade de cada preparo e o cumprimento da legislação sanitária são
                de responsabilidade exclusiva do contratante e do seu responsável técnico.
              </strong>
            </p>
            <p>
              A contratada não responde por perdas decorrentes de prazo cadastrado incorretamente,
              de uso indevido do sistema, de falha de equipamento de impressão ou de indisponibilidade
              temporária de conexão. A responsabilidade da contratada, em qualquer hipótese, fica
              limitada ao total pago nos 3 meses anteriores ao problema.
            </p>
            <p>
              <strong>Impressora vendida pela contratada.</strong> A impressora é térmica e se desgasta
              com o uso. Ela conta com a garantia legal e a do fabricante; o desgaste pelo uso, a guarda,
              os cuidados de uso e limpeza e a compra de etiquetas são do contratante, conforme o
              contrato.
            </p>
          </Clausula>

          <Clausula n="8" titulo="Disponibilidade e suporte">
            <p>
              O sistema funciona também <strong>sem conexão</strong>, sincronizando quando a
              internet retorna. A contratada empenha-se em manter o serviço disponível, sem garantia
              de operação ininterrupta, podendo haver paradas para manutenção.
            </p>
            <p>
              O suporte é prestado por WhatsApp em horário comercial. A equipe pode acessar os dados
              da conta para prestar suporte, e{' '}
              <strong>todo acesso fica registrado no histórico do próprio contratante</strong>.
              Para <em>editar</em> qualquer dado, depende de autorização expressa, limitada a 24
              horas e revogável.
            </p>
            {/* ⚠️ Desde 10/09/2026 o painel mostra a senha sorteada à Aurum,
                para ela montar a conta antes de entregar. Esse acesso é um
                login comum — NÃO passa pelo modo suporte e não aparece como
                "Suporte Aurum". O contrato tem de dizer isso com todas as
                letras, e dizer como o cliente fecha essa porta. */}
            <p>
              <strong>Conta aberta pela contratada.</strong> A pedido do contratante, a contratada
              pode criar a conta e configurá-la antes da entrega. Nesse caso a conta é entregue com
              uma <strong>senha inicial gerada pelo sistema e conhecida pela contratada</strong>; os
              acessos feitos com ela não aparecem como “Suporte Aurum”. A troca da senha pelo
              contratante (cláusula 6) encerra esse acesso.
            </p>
            <p>
              A contratada também pode alterar o e-mail de acesso da conta principal,{' '}
              <strong>somente a pedido do contratante</strong>. A alteração fica registrada.
            </p>
          </Clausula>

          <Clausula n="9" titulo="Dados pessoais (LGPD)">
            <p>
              O tratamento de dados pessoais observa a Lei nº 13.709/2018 e está detalhado na{' '}
              <strong>Parte II — Política de Privacidade</strong>, ao final deste documento.
            </p>
          </Clausula>

          <Clausula n="10" titulo="Vigência, rescisão e devolução de dados">
            <p>
              A contratação vigora por prazo indeterminado e pode ser encerrada por qualquer das
              partes, a qualquer tempo, sem multa — <strong>salvo o previsto em contrato
              assinado</strong>, como o saldo das parcelas da impressora, que é cobrado mesmo quando a
              contratação se encerra antes da quitação. Não há reembolso proporcional de período já
              pago, ressalvado o que o contrato assinado dispuser.
            </p>
            <p>
              Encerrada a relação, o contratante pode <strong>exportar seus dados</strong> pelo
              próprio sistema. A contratada mantém os dados por 90 dias após o encerramento e, em
              seguida, pode eliminá-los definitivamente. A exclusão imediata pode ser solicitada
              pelo canal de atendimento.
            </p>
            <p>
              A contratada pode suspender o acesso em caso de inadimplência ou de violação da
              cláusula 4, mediante aviso.
            </p>
          </Clausula>

          <Clausula n="11" titulo="Foro">
            <p>
              Fica eleito o foro da comarca de <strong>Recife, Pernambuco</strong>, para dirimir
              questões oriundas destes termos, com renúncia a qualquer outro.
            </p>
          </Clausula>

          {/* ── PARTE II ─────────────────────────────────────────────
              A política de privacidade estava num modal separado, com link
              próprio. O dono pediu um documento só — mas ela continua como
              SEÇÃO identificável, e não diluída entre as cláusulas: se um
              cliente ou fiscal pedir "a política de dados", tem que dar para
              apontar. O texto veio do modal, já revisado. */}
          <div className="border-t-2 border-polo-navy/20 pt-5 mt-7">
            <h2 className="font-bold text-polo-navy text-base mb-1">Parte II — Política de Privacidade</h2>
            <p className="text-xs text-gray-600 mb-4">Tratamento de dados pessoais, conforme a Lei nº 13.709/2018 (LGPD).</p>
          </div>

          <Clausula n="12" titulo="Dados tratados">
            <p>
              Nome e e-mail dos usuários vinculados à conta, os nomes dos responsáveis que assinam
              as etiquetas, os dados cadastrais do estabelecimento (razão social, CNPJ, WhatsApp,
              cidade) e os registros operacionais — itens, prazos, etiquetas emitidas (com data,
              hora, item e responsável, que formam o relatório de etiquetas), os registros de
              desperdício (item, quantidade, motivo, data, hora, turno e responsável) e, no plano
              completo, estoque, produção e movimentações.
            </p>
          </Clausula>

          <Clausula n="13" titulo="Finalidade">
            <p>
              Os dados são tratados exclusivamente para a prestação do serviço contratado.
              <strong> Não há venda, cessão ou compartilhamento com terceiros para fins comerciais.</strong>
            </p>
          </Clausula>

          <Clausula n="14" titulo="Armazenamento e segurança">
            <p>
              Os dados residem em infraestrutura de nuvem, com criptografia em trânsito e isolamento
              por estabelecimento aplicado na camada do banco de dados — cada conta acessa somente os
              próprios registros.
            </p>
            {/* ⚠️ Este parágrafo já dizia que o acesso do suporte "ocorre apenas
                mediante autorização expressa". Não era verdade: só a EDIÇÃO
                exige autorização; a leitura sempre foi livre. Desde a migração
                25 todo acesso fica registrado, e o texto descreve o que de fato
                acontece. Não reescrever para soar melhor. */}
            <p>
              A equipe Aurum pode acessar os dados da conta para prestar suporte, e
              <strong> todo acesso fica registrado no Histórico de mudanças do próprio contratante</strong>,
              identificado como “Suporte Aurum”. Para <em>editar</em> qualquer dado, a equipe depende de
              autorização expressa do contratante, limitada a 24 horas e revogável a qualquer momento.
            </p>
            <p>
              São exceções, ambas a pedido do contratante e descritas na cláusula 8: a configuração
              da conta aberta pela contratada, antes da troca da senha inicial, e a alteração do
              e-mail de acesso.
            </p>
          </Clausula>

          <Clausula n="15" titulo="Direitos do titular">
            <p>
              A conta permite exportar a íntegra dos dados a qualquer momento. Pedidos de correção ou
              de exclusão definitiva da conta e dos dados podem ser feitos pelo canal oficial de
              atendimento (WhatsApp da Aurum) e são atendidos em até <strong>4 dias úteis</strong>.
            </p>
          </Clausula>

          <footer className="border-t border-gray-200 pt-4 mt-6 text-xs text-gray-600">
            <p>Aurum Serviços Gastronômicos · Recife/PE · atendimento por WhatsApp</p>
            <p className="mt-0.5">
              Termos de Uso e Política de Privacidade versão {TERMOS_VERSAO}, em vigor desde {TERMOS_VIGENCIA}.
            </p>
          </footer>
        </div>
      </div>
    </div>
  );
}
