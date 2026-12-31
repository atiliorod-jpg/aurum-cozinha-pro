import { describe, it, expect } from 'vitest';
import { descartesDeExemplo, etiquetasDeExemplo } from '../demoExemplos';
import { PRODUTOS_DEMO_ETIQUETAS } from '../demo';
import { itensForaDaLista, MOTIVOS_PADRAO } from '../../utils/desperdicio';

const HOJE = '2026-12-31';

describe('os dias de exemplo da demonstração', () => {
  const perdas = descartesDeExemplo(HOJE);
  const etiquetas = etiquetasDeExemplo(HOJE, PRODUTOS_DEMO_ETIQUETAS);

  it('hoje fica vazio: ali só aparece o que o visitante fez', () => {
    expect(perdas.length).toBeGreaterThan(30);
    expect(etiquetas.length).toBeGreaterThan(50);
    expect([...perdas.map(l => l.dia), ...etiquetas.map(e => e.impressoEm)].every(d => d < HOJE)).toBe(true);
  });

  it('os itens são os da demonstração, e os motivos são os da casa', () => {
    expect(itensForaDaLista(perdas, PRODUTOS_DEMO_ETIQUETAS)).toEqual([]);
    expect(perdas.every(l => MOTIVOS_PADRAO.includes(l.motivo) && l.quantidade > 0)).toBe(true);
  });

  it('a mesma data dá sempre os mesmos números, e nenhum id repete', () => {
    expect(descartesDeExemplo(HOJE)).toEqual(perdas);
    expect(new Set(perdas.map(l => l.id)).size).toBe(perdas.length);
    expect(etiquetas.every(e => e.validade > e.fabricacao)).toBe(true);
  });
});
