// Relógio da app. Em uso normal é a hora do dispositivo. Para testar o fim automático sem esperar,
// pode ser adiantado (Definições → Dados de teste): fica um aviso sempre visível até se repor a hora.
// O adiantamento guarda-se no localStorage para sobreviver a fechar e voltar a abrir a app.
const CHAVE = 'treino:relogio';
export function desvioMin() {
  try { return Number(localStorage.getItem(CHAVE)) || 0; } catch { return 0; }
}
export const agoraMs = () => Date.now() + desvioMin() * 60000;
export function adiantarRelogio(min) {
  try { localStorage.setItem(CHAVE, String(desvioMin() + min)); } catch { /* sem storage */ }
}
export function reporRelogio() {
  try { localStorage.removeItem(CHAVE); } catch { /* sem storage */ }
}
