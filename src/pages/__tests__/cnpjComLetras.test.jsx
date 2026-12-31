// @vitest-environment jsdom
// Desde julho de 2026 a Receita emite CNPJ com letras. Até o banco aceitar,
// quem tem um precisa achar o caminho na tela (31/12/2026).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ erroDoLink: '' }) }));
const { default: Login } = await import('../Login');
afterEach(cleanup);

const abrir = (botao) => { render(<MemoryRouter><Login /></MemoryRouter>); fireEvent.click(screen.getByRole('button', { name: botao })); };

describe('CNPJ com letras: a tela manda para o WhatsApp da Aurum', () => {
  it.each([[/criar conta|cadastrar/i, 'criar a conta'], [/esqueci/i, 'recuperar a senha']])('em %s', (botao, assunto) => {
    abrir(botao);
    const link = screen.getByRole('link', { name: /CNPJ tem letras/ });
    expect(decodeURIComponent(link.getAttribute('href'))).toContain(assunto);
  });
});
