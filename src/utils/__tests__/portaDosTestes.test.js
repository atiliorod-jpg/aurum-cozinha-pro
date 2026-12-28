import { describe, it, expect } from 'vitest';
import { portaDosTestes } from '../produto';

// ⚠️ O Cozinha Pro está em teste e só o dono vê (28/12/2026). Se este arquivo
// falhar, alguém de fora consegue abrir a demonstração dele pelo endereço.
describe('a demonstração do Pro não abre no endereço publicado', () => {
  it.each(['app.aurumcozinha.com.br', 'atiliorod-jpg.github.io', 'localhost.exemplo.com', '192.168.0.10', ''])(
    'em %s, ?teste=pro não abre nada', (hostname) => {
      expect(portaDosTestes({ hostname, search: '?teste=pro' })).toBe(false);
    });

  it('no computador do robô abre, e só com ?teste=pro', () => {
    expect(portaDosTestes({ hostname: 'localhost', search: '?teste=pro' })).toBe(true);
    expect(portaDosTestes({ hostname: '127.0.0.1', search: '?teste=pro' })).toBe(true);
    expect(portaDosTestes({ hostname: 'localhost', search: '' })).toBe(false);
    expect(portaDosTestes({ hostname: 'localhost', search: '?produto=etiquetas' })).toBe(false);
    expect(portaDosTestes(null)).toBe(false);
  });
});
