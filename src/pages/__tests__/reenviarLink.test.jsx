// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// "Confirme seu e-mail": quando o reenvio falha, a tela fica no lugar e depois
// explica (31/12/2026). O aviso era uma promessa sem `await`. No app a entrada
// não fica dentro de um Suspense, e o React segurava a tela; dentro de um, ela
// sumiria até a frase ficar pronta. O teste usa o Suspense para guardar isso.
let soltar;
const auth = {
  login: vi.fn(), esqueceuSenha: vi.fn(), entrarDemo: vi.fn(), erroDoLink: '',
  criarPrimeiroAdmin: vi.fn(async () => ({ confirmarEmail: true })),
  reenviarConfirmacao: vi.fn(async () => 'falhou'),
};
vi.mock('../../store/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../utils/conexao', async (original) => ({
  ...(await original()),
  explicarErroAuth: () => new Promise(r => { soltar = r; }),
}));
import { Suspense } from 'react';
import Login from '../Login';

afterEach(cleanup);

const escrever = (rotulo, valor) => fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });

describe('reenviar o link de confirmação', () => {
  it('falhou: a tela continua ali e depois diz o motivo', async () => {
    render(<MemoryRouter><Suspense fallback={<p>abrindo</p>}><Login /></Suspense></MemoryRouter>);
    fireEvent.click(screen.getByText(/Cadastrar meu restaurante/));
    escrever(/Nome do restaurante/i, 'Casa de Teste');
    escrever(/CNPJ/i, '11.222.333/0001-81');
    escrever(/WhatsApp/i, '(81) 99999-0000');
    escrever(/Cidade/i, 'Recife');
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    escrever(/Seu nome/i, 'Pessoa Teste');
    escrever(/E-mail/i, 'pessoa@example.invalid');
    escrever(/^(Crie uma senha|Senha)/i, 'uma-senha-de-teste');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Criar|Cadastrar/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reenviar link' }));

    await waitFor(() => expect(soltar).toBeTruthy());
    await new Promise(r => setTimeout(r, 30));
    const titulo = screen.queryByText('Confirme seu e-mail');
    expect(titulo).not.toBeNull();
    expect(getComputedStyle(titulo).display).not.toBe('none');
    expect(screen.getByRole('button', { name: 'Reenviando…' }).disabled).toBe(true);
    soltar('Muitos pedidos. Espere um pouco.');
    expect((await screen.findByRole('alert')).textContent).toBe('Muitos pedidos. Espere um pouco.');
    expect(screen.getByRole('button', { name: 'Reenviar link' }).disabled).toBe(false);
  });
});
