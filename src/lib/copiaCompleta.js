// =====================================================================
//  O QUE FALTAVA NA CÓPIA DE SEGURANÇA (24/12/2026)
//
//  Os Termos prometem "a íntegra dos dados", e a cópia levava só a cozinha
//  aberta: as etiquetas impressas, o desperdício e os lançamentos das outras
//  cozinhas ficavam de fora, sem ninguém avisar.
//
//  ⚠️ ESTA PARTE É SÓ PARA LER: "Restaurar" não a usa. Etiqueta e desperdício
//  são registro do que aconteceu, e devolvê-los contaria tudo de novo.
//  ⚠️ O QUE NÃO DEU PARA LER VOLTA EM `faltou`, e quem baixa fica sabendo: meia
//  cópia não pode passar por inteira. A conta vencida, por exemplo, não abre a
//  Administração, e o banco não mostra o desperdício sem ela.
// =====================================================================
import { supabase } from './supabase';
import { buscarTodasPorId } from './paginar';
import { listarDescartes } from './descartes';
import { hoje } from '../utils/formatters';

const LISTAS = ['compras', 'entradas', 'saidas', 'aparas', 'desperdicio', 'ajustes', 'recebimentos'];
// antes disso o app não existia: o começo de todas as leituras
const INICIO = '2026-01-01';

/** Os lançamentos das cozinhas que não estão abertas, do que já está no aparelho. */
export const outrasCozinhas = (estoques, visoes, aberta) => (estoques || [])
  .filter(e => e.id !== aberta && visoes?.[e.id])
  .map(e => {
    const v = visoes[e.id];
    return { id: e.id, nome: e.nome, itens: v.produtos, ...Object.fromEntries(LISTAS.map(l => [l, v[l] || []])) };
  });

/** Etiquetas impressas e desperdício, do banco: { etiquetasImpressas, desperdicioRegistrado, faltou }. */
export async function lerParaACopia({ rid, demo, emSuporte, impressasAqui }) {
  const ou = (ler) => ler().catch(() => null); // null = não deu para ler
  const [etiquetas, desperdicio] = await Promise.all([
    demo ? impressasAqui || [] : ou(async () => {
      const { data, error } = await buscarTodasPorId(() => supabase.from('etiquetas')
        .select('id, cozinha, status, baixadas, dados').eq('restaurante_id', rid).is('apagada_em', null));
      if (error) throw error;
      return data.map(({ id, cozinha, status, baixadas, dados }) => ({ ...dados, codigo: id, cozinha, status, baixadas }));
    }),
    ou(() => listarDescartes({ demo, restaurante: emSuporte ? rid : null }, INICIO, hoje())),
  ]);
  return {
    etiquetasImpressas: etiquetas || [], desperdicioRegistrado: desperdicio || [],
    faltou: [!etiquetas && 'as etiquetas impressas', !desperdicio && 'o desperdício'].filter(Boolean),
  };
}
