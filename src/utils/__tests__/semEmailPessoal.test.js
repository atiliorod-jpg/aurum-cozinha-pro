import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SUPER_ADMIN_ID, eContaDaAurum } from '../../lib/superAdmin.js';

// ⚠️ 21/12/2026: o e-mail pessoal do dono estava escrito no app (para saber
// quem é a Aurum) e ia no JavaScript que qualquer visitante do site baixa.
// Esta trava falha se um e-mail de provedor pessoal voltar ao código da tela.
const PESSOAL = /[a-z0-9._%+-]+@(gmail|hotmail|outlook|live|yahoo|icloud|bol|uol)\.com(\.br)?/i;

function arquivos(dir) {
  return readdirSync(dir).flatMap(nome => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return nome === '__tests__' ? [] : arquivos(caminho);
    return /\.(js|jsx)$/.test(nome) && !/\.test\.js$/.test(nome) ? [caminho] : [];
  });
}

describe('nenhum e-mail pessoal no código do app', () => {
  it('src/ não tem endereço de provedor pessoal', () => {
    const achados = arquivos('src').filter(f => PESSOAL.test(readFileSync(f, 'utf8')));
    expect(achados).toEqual([]);
  });

  it('a Aurum é reconhecida pelo identificador da conta, o mesmo da trava do banco', () => {
    expect(SUPER_ADMIN_ID).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const trava = readFileSync('src/lib/migration51_super_admin_duas_etapas.sql', 'utf8');
    expect(trava).toContain(SUPER_ADMIN_ID);
    expect(eContaDaAurum(SUPER_ADMIN_ID)).toBe(true);
    expect(eContaDaAurum('00000000-0000-0000-0000-000000000000')).toBe(false);
    expect(eContaDaAurum(null)).toBe(false);
  });
});
