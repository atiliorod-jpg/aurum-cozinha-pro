// Trocar de impressora e desligar a antiga não derruba a nova (31/12/2026).
import { it, expect, vi, beforeEach, afterEach } from 'vitest';

const impressora = (id) => {
  const ouvintes = [];
  const canal = { uuid: '00002af1-0000-1000-8000-00805f9b34fb', properties: { write: true }, writeValue: vi.fn(async () => {}) };
  const dev = {
    id, name: `MDK-${id}`,
    addEventListener: (_, fn) => ouvintes.push(fn),
    gatt: {
      connected: false,
      connect: async () => {
        dev.gatt.connected = true;
        return { getPrimaryService: async () => ({ getCharacteristics: async () => [canal] }) };
      },
      disconnect: () => dev.cair(),
    },
    cair: () => { dev.gatt.connected = false; ouvintes.forEach(fn => fn()); },
  };
  return dev;
};

let ble, fila;
beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => fila.shift() } });
  ble = await import('../impressoraBLE');
});
afterEach(() => vi.unstubAllGlobals());

it('a antiga desligada não derruba a nova', async () => {
  const antiga = impressora('A'), nova = impressora('B');
  fila = [antiga, nova];
  await ble.escolherImpressora();
  await ble.escolherImpressora();
  expect(ble.nomeImpressora()).toBe('MDK-B');
  antiga.cair();
  expect(ble.impressoraConectada()).toBe(true);
  nova.cair();
  expect(ble.impressoraConectada()).toBe(false);
});
