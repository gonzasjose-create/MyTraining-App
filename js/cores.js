// Cor de destaque (botões, separador ativo, ligações) a partir da cor principal da marca:
// mantém o TOM da marca mas numa versão viva, para se destacar, e com contraste AA (≥ 4,5:1) nos dois
// temas. Uma marca cinzenta ou preta (sem tom) dá azul. Muda-se num só sítio: Definições → Marca.
const lerHex = (hex) => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const paraHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();

function luminancia(hex) {
  const [r, g, b] = lerHex(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contraste(a, b) {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const misturar = (hex, alvo, p) => { const a = lerHex(hex), b = lerHex(alvo); return paraHex(a.map((v, i) => v + (b[i] - v) * p)); };

function hsl(hex) {
  const [r, g, b] = lerHex(hex).map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (!d) return [0, 0, l];
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function deHsl(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return paraHex([f(0), f(8), f(4)].map((v) => v * 255));
}
// Versão viva da cor: mesmo tom, saturada e com luminosidade média.
export function corViva(hex) {
  const [h, s, l] = hsl(hex);
  return s < 0.08 ? deHsl(211, 0.95, 0.47) : deHsl(h, Math.max(s, 0.9), Math.min(0.56, Math.max(0.46, l)));
}

// Aproxima a cor do branco/preto até ter contraste suficiente com o fundo.
export function legivelSobre(hex, fundo, minimo = 4.5) {
  const alvo = luminancia(fundo) < 0.2 ? '#FFFFFF' : '#000000';
  for (let p = 0; p <= 1; p += 0.04) { const c = misturar(hex, alvo, p); if (contraste(c, fundo) >= minimo) return c; }
  return alvo;
}

// fundo/texto: botões preenchidos (iguais nos dois temas) · claro/escuro: texto e ícones de destaque.
export function destaques(principal) {
  const viva = corViva(principal);
  // Branco por cima sempre que a cor o permita (escurecendo-a um pouco); cores muito claras (amarelo) levam texto escuro.
  const comBranco = contraste('#FFFFFF', viva) >= 2.6;
  return {
    fundo: comBranco ? legivelSobre(viva, '#FFFFFF') : viva,
    texto: comBranco ? '#FFFFFF' : '#111111',
    claro: legivelSobre(viva, '#F2F2F7'),
    escuro: legivelSobre(viva, '#2C2C2E'),
  };
}

// Tema em uso: escolha manual (data-tema no <html>) ou, em automático, o do sistema.
export const temaEscuro = () => {
  const t = document.documentElement.dataset.tema;
  return t ? t === 'escuro' : !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
};
export function definirTema(tema) {
  if (tema === 'claro' || tema === 'escuro') document.documentElement.dataset.tema = tema;
  else delete document.documentElement.dataset.tema;
  try { localStorage.setItem('treino:tema', tema || 'auto'); } catch { /* sem storage */ } // lido em index.html, para não piscar ao abrir
}
