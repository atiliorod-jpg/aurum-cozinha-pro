// =====================================================================
//  O RELÓGIO DO APARELHO ESTÁ CERTO? (31/12/2026)
//
//  A data e a hora da etiqueta são as do aparelho. Tablet que descarregou até
//  o fim, ou que veio com o fuso de outro país, imprimia o rolo inteiro com o
//  dia errado, e nada avisava. O app já mede a diferença para o servidor a cada
//  confirmação (M47); aqui ela vira um aviso onde se imprime.
//
//  ⚠️ SÓ AVISA, NÃO CORRIGE SOZINHO. A diferença é a da última medição: se a
//  pessoa acabou de acertar o relógio, somar a diferença velha estragaria uma
//  etiqueta que já sairia certa.
//  ⚠️ COMPARA O QUE A TELA MOSTRA, e não o instante. Com o fuso errado e a hora
//  acertada à mão, o instante está horas fora, mas a etiqueta sai certa.
//  Desde 2019 o Brasil não tem horário de verão: a hora do estado é fixa.
// =====================================================================
import { FOLGA_DO_RELOGIO_MS } from './semInternet';

const H = 60 * 60 * 1000;
const FUSOS = { AC: [-5], AM: [-4, -5], MT: [-4], MS: [-4], RO: [-4], RR: [-4] };
const ESTADOS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

/** Os fusos possíveis da casa, pelo fim de "Recife - PE". Sem estado, qualquer um do Brasil. */
export function fusosDaCasa(cidade) {
  if (/noronha/i.test(String(cidade || ''))) return [-2];
  const uf = /(?:^|[^A-Za-zÀ-ÿ])([A-Za-z]{2})\s*$/.exec(String(cidade || ''))?.[1].toUpperCase();
  return ESTADOS.has(uf) ? FUSOS[uf] || [-3] : [-3, -4, -5, -2];
}

// `parede` já vem com o fuso somado: lido como UTC, dá os números da tela
const escrever = (parede) => {
  const t = new Date(parede).toISOString();
  return { dia: `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`, hora: t.slice(11, 16) };
};

/** null = certo. Senão { marca, certo }, cada um { dia, hora }. */
export function relogioErrado({ desvioMs = 0, cidade = '' } = {}, agoraAparelho = Date.now(), fusoEmMinutos = new Date(agoraAparelho).getTimezoneOffset()) {
  const daTela = agoraAparelho - fusoEmMinutos * 60 * 1000;
  const certa = agoraAparelho + (Number(desvioMs) || 0);
  const fusos = fusosDaCasa(cidade);
  if (fusos.some(f => Math.abs(daTela - (certa + f * H)) <= FOLGA_DO_RELOGIO_MS)) return null;
  return { marca: escrever(daTela), certo: escrever(certa + fusos[0] * H) };
}
