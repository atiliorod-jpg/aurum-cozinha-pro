import { describe, it, expect, vi } from 'vitest';
import { buscaDoServidor } from '../buscaDoServidor';

// O porquê de cada cuidado está em lib/buscaDoServidor.js; o app inteiro
// passando por eles está em src/__tests__/appInteiro2312.test.jsx.
const API = 'https://x.invalid';
const RENOVAR = `${API}/auth/v1/token?grant_type=refresh_token`;
const responder = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

describe('renovar o acesso com o servidor fora do ar', () => {
  it('500, 429, 540 e 408 viram 503, a falha que não apaga a sessão', async () => {
    for (const status of [500, 429, 540, 408, 503]) {
      const r = await buscaDoServidor(async () => responder(status, { message: 'x' }))(RENOVAR);
      expect(r.status, String(status)).toBe(503);
    }
  });
  it('recusa de verdade passa como veio: aí a pessoa tem de entrar de novo', async () => {
    for (const status of [400, 401, 403]) {
      const r = await buscaDoServidor(async () => responder(status, { code: 'refresh_token_not_found' }))(RENOVAR);
      expect(r.status).toBe(status);
      expect((await r.json()).code).toBe('refresh_token_not_found');
    }
  });
  it('entrar com senha não é renovar: "muitas tentativas" continua chegando à tela', async () => {
    const r = await buscaDoServidor(async () => responder(429, { code: 'over_request_rate_limit' }))(`${API}/auth/v1/token?grant_type=password`);
    expect(r.status).toBe(429);
  });
});

describe('o relógio do aparelho', () => {
  it('a validade conta da hora do aparelho: tira o expires_at, deixa a duração', async () => {
    const corpo = { access_token: 'a', refresh_token: 'r', expires_in: 3600, expires_at: 1_700_000_000, user: { id: 'u1' } };
    const r = await buscaDoServidor(async () => responder(200, corpo))(RENOVAR);
    expect(await r.json()).toEqual({ access_token: 'a', refresh_token: 'r', expires_in: 3600, user: { id: 'u1' } });
  });

  const vencido = () => responder(401, { code: 'PGRST303', message: 'JWT expired' });
  it('"JWT expired": renova e repete uma vez, com o acesso novo e o mesmo corpo', async () => {
    const buscar = vi.fn().mockResolvedValueOnce(vencido()).mockResolvedValueOnce(responder(200, [1]));
    const r = await buscaDoServidor(buscar, async () => 'novo')(`${API}/rest/v1/rpc/x`, { method: 'POST', body: '{"a":1}', headers: { Authorization: 'Bearer velho', apikey: 'k' } });
    expect(await r.json()).toEqual([1]);
    const [, opcoes] = buscar.mock.calls[1];
    expect(opcoes.headers.get('Authorization')).toBe('Bearer novo');
    expect(opcoes.headers.get('apikey')).toBe('k');
    expect(opcoes).toMatchObject({ method: 'POST', body: '{"a":1}' });
  });
  it('não insiste: se o acesso novo também é recusado, ou não deu para renovar, devolve a recusa', async () => {
    const buscar = vi.fn(async () => vencido());
    expect((await buscaDoServidor(buscar, async () => 'novo')(`${API}/rest/v1/x`)).status).toBe(401);
    expect(buscar).toHaveBeenCalledTimes(2);
    buscar.mockClear();
    const r = await buscaDoServidor(buscar, async () => { throw new Error('sem rede'); })(`${API}/rest/v1/x`);
    expect((await r.json()).message).toBe('JWT expired');
    expect(buscar).toHaveBeenCalledTimes(1);
  });
  it('401 por outro motivo não renova', async () => {
    const renovar = vi.fn();
    await buscaDoServidor(async () => responder(401, { code: '42501', message: 'permission denied' }), renovar)(`${API}/rest/v1/x`);
    expect(renovar).not.toHaveBeenCalled();
  });
});
