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

// Impressora travada: a escrita não volta e a conexão não cai (31/12/2026).
it('a escrita que não volta tem limite de tempo, com aviso em português', async () => {
  vi.useFakeTimers();
  try {
    const a = impressora('A');
    const original = a.gatt.connect;
    a.gatt.connect = async () => {
      await original();
      return { getPrimaryService: async () => ({ getCharacteristics: async () => [{ properties: { write: true }, writeValue: () => new Promise(() => {}) }] }) };
    };
    fila = [a];
    await ble.escolherImpressora();
    const envio = ble.enviarTSPL('PRINT 1,1').catch(e => e);
    await vi.advanceTimersByTimeAsync(ble.LIMITE_ENVIO_MS - 100);
    expect(ble.impressoraConectada()).toBe(true); // papel andando não é travamento
    await vi.advanceTimersByTimeAsync(200);
    expect(await envio).toMatchObject({ message: ble.ERRO_ENVIO_PAROU, emPortugues: true });
    expect(ble.impressoraConectada()).toBe(false);
  } finally { vi.useRealTimers(); }
});

it('o envio interrompido não continua na conexão nova', async () => {
  const a = impressora('A'), b = impressora('B');
  let soltar; const recebidoB = [];
  a.gatt.connect = async () => { a.gatt.connected = true; return { getPrimaryService: async () => ({ getCharacteristics: async () => [{ properties: { write: true }, writeValue: () => new Promise(r => { soltar = r; }) }] }) }; };
  b.gatt.connect = async () => { b.gatt.connected = true; return { getPrimaryService: async () => ({ getCharacteristics: async () => [{ properties: { write: true }, writeValue: async d => { recebidoB.push(d); } }] }) }; };
  fila = [a, b];
  await ble.escolherImpressora();
  const envio = ble.enviarTSPL('X'.repeat(60)).catch(e => e);
  await Promise.resolve();
  ble.desconectar();
  await ble.escolherImpressora();
  soltar(); // a escrita antiga volta atrasada, com a impressora nova já ligada
  expect((await envio).message).toBe(ble.ERRO_CONEXAO_PERDIDA);
  expect(recebidoB).toHaveLength(0);
});
