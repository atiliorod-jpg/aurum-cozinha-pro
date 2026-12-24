// A versão dos Termos que está no app. O robô não lê .jsx, e escrita à mão ela
// ficaria velha na próxima mudança do contrato.
import { readFileSync } from 'node:fs';

export const TERMOS_VERSAO = readFileSync(new URL('../src/pages/Termos.jsx', import.meta.url), 'utf8')
  .match(/TERMOS_VERSAO = '([\d.]+)'/)[1];
