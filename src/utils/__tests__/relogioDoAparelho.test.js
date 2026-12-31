import { describe, it, expect } from 'vitest';
import { relogioErrado, fusosDaCasa } from '../relogioDoAparelho';

const H = 3600_000, DIA = 24 * H;
const CERTO = Date.UTC(2026, 11, 31, 17, 5); // 14:05 no Recife
// o aparelho marca `parede` (hora da tela, lida como UTC) com o fuso dado
const aparelho = (parede, fuso = 180, cidade = 'Recife - PE') => {
  const agora = parede + fuso * 60_000;
  return relogioErrado({ desvioMs: Math.abs(CERTO - agora) <= 600_000 ? 0 : CERTO - agora, cidade }, agora, fuso);
};
const tela = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m);

describe('o relógio do aparelho (31/12/2026)', () => {
  it('certo, ou uns minutos fora: nada a dizer', () => {
    expect(aparelho(tela(31, 14, 5))).toBeNull();
    expect(aparelho(tela(31, 14, 12))).toBeNull();
    expect(aparelho(tela(31, 13, 57))).toBeNull();
  });

  it('dia errado, hora errada, ano velho de quem descarregou', () => {
    expect(aparelho(tela(29, 10, 20))).toEqual({ marca: { dia: '29/12/2026', hora: '10:20' }, certo: { dia: '31/12/2026', hora: '14:05' } });
    expect(aparelho(tela(31, 15, 5))).toMatchObject({ marca: { hora: '15:05' }, certo: { hora: '14:05' } });
    expect(aparelho(Date.UTC(2020, 0, 1))).toMatchObject({ marca: { dia: '01/01/2020' }, certo: { dia: '31/12/2026' } });
  });

  it('fuso de outro país com o relógio na rede: avisa, porque a tela está errada', () => {
    // China: o instante está certo, e a tela marca 01:05 do dia seguinte
    expect(aparelho(CERTO + 8 * H, -480)).toMatchObject({ marca: { dia: '01/01/2027', hora: '01:05' }, certo: { dia: '31/12/2026', hora: '14:05' } });
  });

  it('fuso errado com a hora acertada à mão: a etiqueta sai certa, e não há alarme', () => {
    expect(aparelho(tela(31, 14, 5), -480)).toBeNull();
    expect(aparelho(tela(31, 14, 5), 0)).toBeNull();
  });

  it('cada estado na sua hora; sem estado, qualquer uma do Brasil', () => {
    expect(aparelho(tela(31, 13, 5), 240, 'Manaus - AM')).toBeNull();
    expect(aparelho(tela(31, 13, 5), 240)).not.toBeNull(); // no Recife seria 1 h a menos
    expect(aparelho(tela(31, 15, 5), 120, 'Fernando de Noronha - PE')).toBeNull();
    expect(aparelho(tela(31, 15, 5), 120)).not.toBeNull();
    expect(aparelho(tela(31, 13, 5), 240, '')).toBeNull();
    expect(aparelho(tela(29, 14, 5), 180, '')).toMatchObject({ certo: { dia: '31/12/2026', hora: '14:05' } });
    expect(fusosDaCasa('Rio Branco/ac')).toEqual([-5]);
    expect(fusosDaCasa('São Paulo - SP')).toEqual([-3]);
    for (const semEstado of ['', null, undefined, 'Recife', 'Bananal XX']) expect(fusosDaCasa(semEstado)).toHaveLength(4);
  });

  it('30 mil sorteios: avisa se, e só se, a tela está mais de 10 minutos fora', () => {
    let semente = 7; const acaso = (n) => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente % n; };
    for (let i = 0; i < 30_000; i++) {
      const fuso = [180, 180, 0, -480, 240, 300][acaso(6)];
      const fora = (acaso(2) ? 1 : -1) * acaso([20, 600, 3 * 1440, 400 * 1440][acaso(4)]) * 60_000;
      const r = aparelho(tela(31, 14, 5) + fora, fuso);
      // com menos de 10 min de diferença a medição é zero: não soma com a folga
      expect(!!r, `${fora / 60_000} min, fuso ${fuso}`).toBe(Math.abs(fora) > 600_000);
    }
    expect(DIA).toBe(86_400_000);
  });
});
