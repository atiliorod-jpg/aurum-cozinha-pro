// =====================================================================
//  AS TRAVAS DO BANCO (M68, 23/12/2026) — o que o app precisa ter igual
//
//  A prova das regras é contra o banco de verdade (scripts/pentest-*.mjs).
//  Aqui ficam as contas puras e as paridades entre o app, o banco e a função.
// =====================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { codigoVenceu, HORAS_DO_CODIGO } from '../duasEtapas';
import { recusouPelaAdministracao } from '../docsNaFila';
import { DIAS_SEM_USO } from '../usoEquipe';

const ler = (caminho) => readFileSync(new URL(caminho, import.meta.url), 'utf8');
const sql = ler('../../lib/migration68_travas_no_banco.sql');

describe('o código do painel', () => {
  const H = 3600;
  const iat = 1_800_000_000;
  const token = (amr) => `x.${btoa(JSON.stringify({ iat, amr })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`;

  it('vence 1 hora antes do banco, e vale o código mais novo', () => {
    expect(codigoVenceu(token([{ method: 'totp', timestamp: iat }]))).toBe(false);
    expect(codigoVenceu(token([{ method: 'totp', timestamp: iat - 11 * H + 1 }]))).toBe(false);
    expect(codigoVenceu(token([{ method: 'totp', timestamp: iat - 11 * H }]))).toBe(true);
    expect(codigoVenceu(token([{ method: 'totp', timestamp: iat - 40 * H }, { method: 'totp', timestamp: iat - H }]))).toBe(false);
  });

  it('sem a hora do código, ou token estragado: pede', () => {
    for (const t of [token([{ method: 'password', timestamp: iat }]), token(undefined), '', null, 'a.b.c']) expect(codigoVenceu(t)).toBe(true);
  });

  it('as mesmas 12 horas no app, no banco e na função que abre contas', () => {
    expect(HORAS_DO_CODIGO).toBe(12);
    expect(sql).toMatch(/extract\(epoch from now\(\)\)::bigint - 12 \* 3600/);
    expect(ler('../../../supabase/functions/restaurante/index.ts')).toMatch(/codigoEm <= Date\.now\(\) \/ 1000 - 12 \* 3600/);
  });
});

describe('os ajustes da Administração', () => {
  // o corpo do gatilho, sem os comentários
  const gatilho = sql.slice(sql.indexOf('function _ajuste_pede_administracao()'), sql.indexOf('drop trigger if exists')).replace(/--.*$/gm, '');

  it('o app reconhece todas as recusas do gatilho: a mudança espera, em vez de virar erro', () => {
    const recusas = [...gatilho.matchAll(/raise exception '([^']+)'/g)].map(m => m[1]).filter(t => t !== 'O documento não troca de nome.');
    expect(recusas.length).toBeGreaterThanOrEqual(7);
    expect(recusas.filter(message => !recusouPelaAdministracao({ message }))).toEqual([]);
    expect(recusouPelaAdministracao({ message: 'Sem permissão para alterar preços e custos.' })).toBe(false);
    expect(recusouPelaAdministracao(null)).toBe(false);
  });

  it('o prazo do nome parado é o mesmo dos dois lados', () => {
    expect(gatilho).toMatch(new RegExp(`< ${DIAS_SEM_USO} then`));
  });

  it('todo ajuste que a tela da Administração grava está protegido no banco', () => {
    const telas = ['CartoesConfig', 'CartoesDesperdicio', 'CartoesEstoque'].map(n => ler(`../../components/config/${n}.jsx`)).join('\n');
    const gravados = new Set([...telas.matchAll(/setPref\('(\w+)'/g)].map(m => m[1]));
    for (const m of telas.matchAll(/setPrefs\(\{([^}]*)\}\)/g)) for (const k of m[1].matchAll(/(\w+):/g)) gravados.add(k[1]);
    // `guia` só liga uma dica na tela
    const livres = [...gravados].filter(k => k !== 'guia' && !gatilho.includes(`'${k}'`));
    expect(gravados.size).toBeGreaterThanOrEqual(10);
    expect(livres).toEqual([]);
  });
});
