// @vitest-environment jsdom
// A cópia de segurança de ponta a ponta: baixa numa casa e restaura na mesma ou
// em outra, com o servidor de mentira (23/12/2026, auditoria). O cartão promete
// "itens, prazos, equipe e configurações", e das configurações só voltava o guia.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';

const palco = vi.hoisted(() => ({ servidor: null, auth: null, guardados: null }));
vi.mock('../../lib/supabase', () => ({ supabase: new Proxy({}, { get: (_a, nome) => palco.servidor.supabase[nome] }) }));
vi.mock('../AuthContext', () => ({ useAuth: () => palco.auth }));
vi.mock('../../lib/presenca', () => ({ iniciarPresenca: () => () => {} }));
vi.mock('../../lib/relatarErro', () => ({ relatarErro: vi.fn() }));
vi.mock('../../lib/registrosLocais', () => ({
  lerRegistrosLocais: async (c) => palco.guardados.get(c) || null,
  gravarRegistrosLocais: async (c, linhas, ate) => { palco.guardados.set(c, JSON.parse(JSON.stringify({ linhas, ate }))); },
  apagarRegistrosLocais: async () => palco.guardados.clear(),
}));

import { AppProvider, useApp } from '../AppContext';
import { criarServidor } from './servidorDeMentira';
import { outboxGet } from '../../lib/cache';
import { prefsDaCopia, avisarDaCopia } from '../../utils/copiaDeSeguranca';

vi.setConfig({ testTimeout: 30_000 });
let app;
const espiar = (v) => { app = v; };
const Sonda = () => { espiar(useApp()); return null; };
const fazer = async (g) => { let r; await act(async () => { r = await g(); }); return r; };

const MARCAS = { gramaturasMigradas: true, avulsasMigradas: true, produtoVisto: 'completo' };
const DA_CASA = {
  guia: false, autoMinMax: true, diasMin: 4,
  armazenamentos: [
    { id: 'congelado', nome: 'Congelado', faixa: '-18°C', ativo: true },
    { id: 'camara_1', nome: 'Câmara fria 1', faixa: '0 a 4°C', ativo: true },
  ],
  estadosConservacao: [{ id: 'buffet', nome: 'Buffet', ativo: true }],
  motivosDescarte: ['Caiu no chão', 'Devolvido'],
  etiquetaConfig: { exigirResponsavel: true, campos: { sif: false } },
};
const ENDERECO = { endereco: 'Rua das Flores, 10', cidade: 'Recife', uf: 'PE' };
const PRECOS = { molho: { custo: 12, unidade: 'kg' } };

const abrir = async (rid, prefs, mais = {}) => {
  cleanup(); localStorage.clear();
  palco.servidor = criarServidor({ rid });
  palco.servidor.admAberta = true;
  palco.guardados = new Map();
  palco.auth = {
    sessao: { usuarioId: 'u1', nome: 'Dona', cargo: 'diretoria', cargoDaConta: 'diretoria', restauranteId: rid, restauranteNome: rid, produto: 'completo' },
    impersonando: null, administracaoAberta: true,
  };
  palco.servidor.gravarDoc('prefs', { ...MARCAS, ...prefs });
  Object.entries(mais).forEach(([chave, dados]) => palco.servidor.gravarDoc(chave, dados));
  render(<AppProvider><Sonda /></AppProvider>);
  await waitFor(() => expect(app.nuvemCarregada).toBe(true));
};
const semFila = (rid) => waitFor(() => expect(outboxGet(rid)).toEqual([]));

/** O arquivo que "Baixar uma cópia" gera. */
async function baixar() {
  let texto = '';
  const BlobReal = globalThis.Blob;
  vi.stubGlobal('Blob', class { constructor(partes) { texto = partes.join(''); } });
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
  const clique = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await fazer(() => app.exportarBackup());
  clique.mockRestore();
  vi.stubGlobal('Blob', BlobReal);
  return JSON.parse(texto);
}

beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response(''));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('baixar e restaurar', () => {
  const produtos = [{ id: 'molho', nome: 'Molho', categoria: 'MOLHOS', unidade: 'kg', ativo: true, prazos: { camara_1: 5 } }];

  it('na mesma conta: configurações, custos e endereço voltam, e chegam ao servidor', async () => {
    await abrir('casa-a', { ...DA_CASA, estabelecimento: ENDERECO }, { produtos, precos: PRECOS });
    const arquivo = await baixar();
    await fazer(() => app.setPrefs({ armazenamentos: [{ id: 'congelado', nome: 'Freezer' }], motivosDescarte: ['Outro'], autoMinMax: false, estabelecimento: { endereco: 'Errado' } }));
    await fazer(() => app.setPrecos({}));
    const r = await fazer(() => app.importarBackup(arquivo));
    await semFila('casa-a');
    expect(r).toEqual({ enderecoFicou: false });
    expect(app.prefs).toMatchObject({ ...DA_CASA, estabelecimento: ENDERECO });
    expect(palco.servidor.doc('prefs').dados).toMatchObject({ ...DA_CASA, estabelecimento: ENDERECO });
    expect(palco.servidor.doc('precos').dados).toEqual(PRECOS);
  });

  it('em outra conta: as configurações entram, o endereço de lá não, e a resposta avisa', async () => {
    await abrir('casa-a', { ...DA_CASA, estabelecimento: ENDERECO }, { produtos });
    const arquivo = await baixar();
    await abrir('casa-b', { guia: true, estabelecimento: { endereco: 'Rua da casa B' } });
    const r = await fazer(() => app.importarBackup(arquivo));
    await semFila('casa-b');
    expect(r).toEqual({ enderecoFicou: true });
    expect(app.produtos.map(p => p.nome)).toEqual(['Molho']);
    expect(palco.servidor.doc('prefs').dados).toMatchObject({ ...DA_CASA, estabelecimento: { endereco: 'Rua da casa B' } });
  });
});

describe('a cópia leva tudo o que é da casa', () => {
  const comTudo = async () => {
    await abrir('casa-a', DA_CASA);
    const s = palco.servidor;
    for (let i = 0; i < 1005; i++) s.gravarEtiqueta({ id: `e${String(i).padStart(4, '0')}`, nome: 'Molho', copias: 1, cozinha: 'producao', fabricacao: '2026-10-01', validade: '2026-10-04' });
    s.bd.descartes.push({ id: 'd1', dia: '2026-11-30', quando: '2026-11-30T15:00:00Z', item_nome: 'Arroz', quantidade: 2, unidade: 'kg', motivo: 'Queimou' });
    s.gravarRegistro({ id: 'r1', restaurante_id: 'casa-a', tipo: 'compra_seco', ts: 1, dados: { produtoId: 'seco_sal', quantidade: 3 } });
  };

  it('etiquetas impressas (mais de mil), desperdício e as outras cozinhas', async () => {
    await comTudo();
    const { soParaLeitura: so } = await baixar();
    expect(so.faltou).toEqual([]);
    expect(so.etiquetasImpressas).toHaveLength(1005);
    expect(so.etiquetasImpressas[0]).toMatchObject({ codigo: 'e0000', nome: 'Molho', validade: '2026-10-04', cozinha: 'producao' });
    expect(so.desperdicioRegistrado).toMatchObject([{ item_nome: 'Arroz', quantidade: 2 }]);
    expect(so.outrasCozinhas.map(c => c.id)).toContain('seco');
    expect(so.outrasCozinhas.map(c => c.id)).not.toContain(app.modulo);
  });

  it('o que o banco não mostrou é dito, no arquivo e na resposta', async () => {
    await comTudo();
    palco.servidor.admAberta = false;
    const arquivo = await baixar();
    expect(arquivo.soParaLeitura.faltou).toEqual(['o desperdício']);
    expect(arquivo.soParaLeitura.etiquetasImpressas).toHaveLength(1005);
    palco.servidor.modo = 'semRede';
    expect((await baixar()).soParaLeitura.faltou).toEqual(['as etiquetas impressas', 'o desperdício']);
    const toast = vi.fn();
    avisarDaCopia(toast, { faltou: ['as etiquetas impressas', 'o desperdício'] });
    expect(toast.mock.calls[0][0]).toMatch(/^Cópia baixada sem as etiquetas impressas e o desperdício\./);
  });

  it('restaurar não devolve etiqueta nem desperdício: contaria duas vezes', async () => {
    await comTudo();
    const arquivo = await baixar();
    const antes = [palco.servidor.bd.etiquetas.length, palco.servidor.bd.descartes.length];
    await fazer(() => app.importarBackup(arquivo));
    await semFila('casa-a');
    expect([palco.servidor.bd.etiquetas.length, palco.servidor.bd.descartes.length]).toEqual(antes);
  });
});

describe('o que uma cópia pode mudar', () => {
  it('nunca a autorização do suporte, o plano nem as marcas internas', () => {
    const { patch } = prefsDaCopia({
      conta: { id: 'a' },
      prefs: { suporteAtivo: 9e15, suportePermissao: 'mexer', upgradeEm: '2026-01-01', responsavel: 'Zé', ...MARCAS, qualquer: 1, guia: true },
    }, 'a');
    expect(patch).toEqual({ guia: true });
  });

  it('valor com a forma errada não entra, e a linha ruim sai da lista', () => {
    const { patch } = prefsDaCopia({ prefs: {
      guia: 'sim', diasMin: '4', diasMax: -1, etiquetaConfig: [], armazenamentos: 'x', motivosDescarte: [null, 'Caiu', 3],
      estadosConservacao: [null], turnosDescarte: [{ nome: 'Manhã' }],
    } }, 'a');
    expect(patch).toEqual({ motivosDescarte: ['Caiu'] });
  });

  it('cópia antiga, que não diz de que conta é: o endereço fica como está', () => {
    expect(prefsDaCopia({ prefs: { estabelecimento: ENDERECO } }, 'a')).toEqual({ patch: {}, enderecoFicou: true });
    expect(prefsDaCopia({ prefs: { estabelecimento: { endereco: '' } } }, 'a').enderecoFicou).toBe(false);
    expect(prefsDaCopia({ produtos: [] }, 'a')).toEqual({ patch: {}, enderecoFicou: false });
  });
});
