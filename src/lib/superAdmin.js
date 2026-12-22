// ⚠️ QUEM É A AURUM NO APP (21/12/2026). Era o E-MAIL PESSOAL do dono, escrito
// no AuthContext e no painel — e ia junto no JavaScript que qualquer visitante
// do site baixa. Agora é o identificador da conta, o MESMO da trava do banco
// (sou_super_admin(), M24 e M51), que já estava nas migrações.
//
// A tela só decide o que MOSTRAR (o painel, o pedido do código de duas
// etapas). Quem trava de verdade é o banco, que exige este identificador E a
// verificação em duas etapas. Se a conta da Aurum for recriada, o identificador
// muda: troque aqui e na função do banco juntos (o painel deixa de abrir).
export const SUPER_ADMIN_ID = '318071c2-49c0-41d0-89aa-235f0672e1ad';

/** A conta logada é a da Aurum? Só para a tela — ver o aviso acima. */
export const eContaDaAurum = (usuarioId) => !!usuarioId && usuarioId === SUPER_ADMIN_ID;
