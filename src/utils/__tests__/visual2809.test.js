// =====================================================================
//  LOTE A — VISUAL E ACESSIBILIDADE (28/09/2026)
//
//  Travas de regressão: nenhum emoji na interface (ícone sai de Icons.jsx),
//  nenhum campo ou botão sem nome para o leitor de tela, toques de 44 px nos
//  pontos da bancada, contraste nos avisos que mais importam.
// =====================================================================

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { plural } from '../formatters';

const RAIZ = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ler = (caminho) => readFileSync(new URL(caminho, import.meta.url), 'utf8');

function arquivos(dir, ext = /\.jsx?$/) {
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== '__tests__') out.push(...arquivos(p, ext)); }
    else if (ext.test(f)) out.push(p);
  }
  return out;
}

// o código sem os comentários (é neles que os emojis de explicação ficam)
function semComentarios(s) {
  return s.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
}

describe('sem emoji na interface', () => {
  it('nenhum arquivo de tela usa emoji fora de comentário', () => {
    const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{23E9}-\u{23FA}]/u;
    const achados = [];
    for (const p of arquivos(RAIZ)) {
      semComentarios(readFileSync(p, 'utf8')).split('\n').forEach((l, i) => {
        if (EMOJI.test(l)) achados.push(`${p}:${i + 1}: ${l.trim().slice(0, 80)}`);
      });
    }
    expect(achados, achados.join('\n')).toEqual([]);
  });
});

describe('todo campo e todo botão tem nome para o leitor de tela', () => {
  it('campos: aria-label, id (ligado a um label) ou dentro de um <label>', () => {
    const achados = [];
    for (const p of arquivos(RAIZ, /\.jsx$/)) {
      const s = readFileSync(p, 'utf8');
      const re = /<(input|select|textarea)\b/g;
      let m;
      while ((m = re.exec(s))) {
        const resto = s.slice(m.index);
        const fim = Math.min(...['/>', '<option', '</select', '</textarea', '{opcoes', '{[', '{('].map(t => { const i = resto.indexOf(t, 1); return i < 0 ? 1e9 : i; }));
        const tag = resto.slice(0, fim);
        if (/type=["']?(hidden|file|checkbox|radio)/.test(tag)) continue;
        if (/aria-label|aria-labelledby|\bid=/.test(tag)) continue;
        const antes = s.slice(Math.max(0, m.index - 500), m.index);
        if (antes.lastIndexOf('<label') > antes.lastIndexOf('</label>')) continue;
        achados.push(`${p}:${s.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(achados, achados.join('\n')).toEqual([]);
  });
});

describe('toques e contraste nos pontos que importam', () => {
  // desde 23/11/2026 (jeito do Magurō, e a janela inteira na tela sem rolar):
  // − e + de 44 px, campos de 48 px com letra de 18 px, a validade em destaque
  // redesign (25/11/2026): − e + de 48 px no celular e 56 em tela maior; a
  // validade numa faixa verde-clara, em letra grande
  it('janela de imprimir: + e − de 44 px (56 em tela alta), campos de 18 px (sem zoom no iPhone), validade em destaque', () => {
    const t = ler('../../components/EtiquetaPrint.jsx');
    expect(t).not.toMatch(/w-9 h-9 rounded-full/);
    expect(t.match(/className="w-11 h-11 alto:w-14 alto:h-14 rounded-xl /g)).toHaveLength(2);
    expect(t).toMatch(/const inputCls = 'w-full min-h-12 [^']*text-lg /);
    expect(t).toMatch(/bg-ok-suave text-ok-tinta px-3 py-1 alto:py-2/);
    expect(t).toMatch(/<strong className="font-black text-lg whitespace-nowrap alto:font-titulo alto:text-2xl alto:block estreito:text-base">\{campos\.validadeFmt\}<\/strong>/);
  });

  it('filtros e categorias com 44 px e aria-pressed', () => {
    // ⚠️ Desde o Lote 7 (14/10/2026) os filtros são UMA peça (ui/Filtros),
    // testada pelo toque em components/__tests__/pecasPadrao.test.jsx; o
    // tamanho e o contraste são medidos pelo robô em todas as telas.
    const f = ler('../../components/ui/Filtros.jsx');
    expect(f).toMatch(/aria-pressed=\{valor === v\}/);
    // redesign (25/11/2026): pílula redonda de 44 px
    expect(f).toMatch(/min-h-11 px-4 rounded-full/);
    // "Grupo" desde o Lote 11, parte 2 (os grupos da casa)
    expect(ler('../../pages/Etiquetas.jsx')).toMatch(/<Filtros rotulo="Grupo" valor=\{catAtiva\} aoTrocar=\{setCatAtiva\}/);
    expect(ler('../../pages/Validades.jsx')).toMatch(/aria-pressed=\{filtro === v\}/);
    expect(ler('../../pages/Pagamento.jsx')).toMatch(/role="radiogroup" aria-label="Duração do plano"/);
  });

  it('contraste: título branco no cartão vermelho, erro do login e prazo curto em tons fortes', () => {
    expect(ler('../../pages/Pagamento.jsx')).toMatch(/'text-white' : 'text-polo-gold'/);
    expect(ler('../../pages/Login.jsx')).toMatch(/text-sm text-red-700 font-semibold/);
    expect(ler('../../pages/Validades.jsx')).toMatch(/d <= 3 \? 'text-orange-800'/);
  });

  it('o aviso de vencimento não cobre os botões da direita, e fecha com 44 px', () => {
    const a = ler('../../components/AvisoVencimento.jsx');
    expect(a).toMatch(/fixed bottom-20 left-3/);
    expect(a).toMatch(/w-11 h-11 flex items-center justify-center/);
  });

  it('"carregando" não é "vazio": esqueleto enquanto a nuvem não responde', () => {
    expect(ler('../../pages/Etiquetas.jsx')).toMatch(/!nuvemCarregada && <Esqueleto rotulo="Carregando os itens" \/>/);
    expect(ler('../../pages/etiquetas/Impressas.jsx')).toMatch(/vazio && !nuvemCarregada \?/);
  });
});

describe('textos', () => {
  it('plural de verdade no lugar de "dia(s)"', () => {
    expect(plural(1, 'dia', 'dias')).toBe('1 dia');
    expect(plural(3, 'dia', 'dias')).toBe('3 dias');
    // o app inteiro, e o painel da Aurum também (22/12/2026)
    const fontes = import.meta.glob(['../../**/*.{js,jsx}', '!../../**/__tests__/**'], { query: '?raw', import: 'default', eager: true });
    const comParenteses = /(dia|aparelho|item|conta|login|erro|parcela|ocorrência|novo|adicionado|removida|diferente|etiqueta)\((s|ns|a)\)/;
    const semComentario = (t) => t.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join('\n');
    expect(Object.keys(fontes).length).toBeGreaterThan(100);
    expect(Object.entries(fontes).filter(([, t]) => comParenteses.test(semComentario(t))).map(([f]) => f)).toEqual([]);
  });

  it('o plano se chama Cozinha Pro em todo lugar; sem "tablet"; sem menu "Config" que não existe', () => {
    expect(ler('../../pages/Admin.jsx')).not.toMatch(/'Completo'/);
    expect(ler('../../pages/Etiquetas.jsx')).not.toMatch(/tablet/);
    expect(ler('../../pages/Validades.jsx')).not.toMatch(/Config →/);
  });
});
