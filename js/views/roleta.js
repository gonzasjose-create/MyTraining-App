// Roleta vertical de valores (componente reutilizável; no Modo Treino escolhe a carga).
// - Encaixe nativo do browser (CSS scroll-snap); a inércia é a do próprio telemóvel.
// - Virtualizada: a posição de scroll é sempre índice × ALTURA, mas só existem no ecrã os itens à volta
//   do valor atual. Nunca é preciso "recentrar" (isso cortaria a inércia no iPhone).
// - O valor só muda quando o movimento TERMINA (scrollend; onde não existe, pausa sem toques).
//   Valores intermédios nunca chegam ao onMudar.
import { num, lerNum, aviso } from '../util.js';

export const ALTURA = 44; // px de cada item (alvo de toque)
const VISIVEIS = 5;
const MARGEM = 12;        // itens a mais, acima e abaixo da zona visível
const arred = (v) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------- Valores (funções puras, testadas)
// Valores de passo em passo entre min e max, contados a partir da âncora: 72,3 dá … 71,8 · 72,3 · 72,8 …
// (nunca se arredonda o valor de partida). O mínimo e o zero existem sempre, para se poder voltar a "sem carga".
export function grelhaValores({ min, max, passo, ancora = null }) {
  const a = ancora ?? min;
  const conjunto = new Set([min, arred(a)]);
  if (min < 0 && max > 0) conjunto.add(0);
  const de = Math.ceil((min - a) / passo - 1e-9), ate = Math.floor((max - a) / passo + 1e-9);
  for (let k = de; k <= ate; k++) conjunto.add(arred(a + k * passo));
  const valores = [...conjunto].sort((x, y) => x - y);
  return {
    total: valores.length,
    valor: (i) => valores[i],
    indice: (v) => valores.reduce((m, x, i) => (Math.abs(x - v) < Math.abs(valores[m] - v) ? i : m), 0), // o mais próximo
  };
}

// ---------------------------------------------------------------- Componente
// Devolve { valor, definir(v), fixar(), elemento }.
// vazio: valor quando não há nenhum (ou se apaga o que está escrito). formatar(v): texto de cada valor.
// sinal: mostra um botão ± ao escrever (o teclado decimal do iPhone não tem "−").
// fixar(): assume já o valor que está ao centro (ex.: tocar em "Série concluída" com a roleta a rolar).
export function criarRoleta(alvo, { valor = null, min = 0, max = 300, passo = 0.5, rotulo = 'Valor', unidade = '', textoZero = '', vibrar = false, casas = 2, vazio = min, formatar = null, sinal = false, onMudar = () => {} } = {}) {
  let atual = valor;                      // último valor assumido (null = sem valor)
  let g = grelhaValores({ min, max, passo, ancora: valor });
  let central = g.indice(valor ?? vazio);
  let tocando = false, porUtilizador = false, espera = null, roda = 0;
  const itens = new Map();                // índice → elemento
  const reduzido = window.matchMedia('(prefers-reduced-motion: reduce)');

  alvo.classList.add('roleta');
  alvo.innerHTML = `<div class="roleta-faixa" aria-hidden="true"></div>
    <div class="roleta-janela" role="spinbutton" tabindex="0"><div class="roleta-calha"></div></div>
    <span class="roleta-unidade" aria-hidden="true"></span>
    <input class="roleta-teclado" inputmode="decimal" autocomplete="off" enterkeyhint="done" hidden>
    ${sinal ? '<button type="button" class="roleta-sinal" aria-label="Trocar entre carga extra e assistência">±</button>' : ''}`;
  const janela = alvo.querySelector('.roleta-janela');
  const calha = alvo.querySelector('.roleta-calha');
  const teclado = alvo.querySelector('.roleta-teclado');
  alvo.querySelector('.roleta-unidade').textContent = unidade;
  janela.setAttribute('aria-label', rotulo);
  teclado.setAttribute('aria-label', `${rotulo}: escrever valor exato`);

  const texto = (v) => (v === 0 && textoZero ? textoZero : formatar ? formatar(v) : num(v, casas));
  const indiceVisivel = () => Math.min(g.total - 1, Math.max(0, Math.round(janela.scrollTop / ALTURA)));

  function desenhar() {
    const i = indiceVisivel();
    const de = Math.max(0, i - MARGEM), ate = Math.min(g.total - 1, i + MARGEM);
    for (const [k, el] of itens) if (k < de || k > ate) { el.remove(); itens.delete(k); }
    for (let k = de; k <= ate; k++) {
      if (itens.has(k)) continue;
      const el = document.createElement('div');
      el.className = 'roleta-item';
      el.setAttribute('aria-hidden', 'true');
      el.dataset.i = k;
      el.style.top = `${(k + (VISIVEIS - 1) / 2) * ALTURA}px`;
      el.textContent = texto(g.valor(k));
      if (g.valor(k) === 0 && textoZero) el.classList.add('texto');
      calha.appendChild(el);
      itens.set(k, el);
    }
    for (const [k, el] of itens) el.classList.toggle('central', k === i);
  }
  function aria(v) {
    janela.setAttribute('aria-valuemin', min);
    janela.setAttribute('aria-valuemax', Math.max(max, v ?? 0));
    janela.setAttribute('aria-valuenow', v ?? 0);
    janela.setAttribute('aria-valuetext', v ? `${texto(v)} ${unidade}` : textoZero || `0 ${unidade}`);
  }
  // Reconstrói a grelha a partir de um valor (o inicial ou um escrito à mão).
  function reconstruir(v) {
    g = grelhaValores({ min, max, passo, ancora: v });
    for (const el of itens.values()) el.remove();
    itens.clear();
    calha.style.height = `${(g.total + VISIVEIS - 1) * ALTURA}px`;
    central = g.indice(v ?? vazio);
    janela.scrollTop = central * ALTURA;
    desenhar();
    aria(v);
  }
  function irPara(i, suave = true) {
    i = Math.min(g.total - 1, Math.max(0, i));
    porUtilizador = true;
    janela.scrollTo({ top: i * ALTURA, behavior: suave && !reduzido.matches ? 'smooth' : 'auto' });
    agendarFim();
  }

  // ---- Fim do movimento
  // forcar: assume o valor mais próximo do centro mesmo que ainda esteja a rolar.
  function terminar(forcar = false) {
    clearTimeout(espera);
    if (!forcar && (tocando || Math.abs(janela.scrollTop - indiceVisivel() * ALTURA) > 3)) return void (tocando || agendarFim());
    porUtilizador = false;
    const v = g.valor(indiceVisivel());
    aria(v);
    if (v === (atual ?? vazio)) return;
    atual = v;
    onMudar(v);
  }
  // Recurso para browsers sem scrollend (Safari antigo): 160 ms sem scroll E sem o dedo no ecrã.
  function agendarFim() {
    clearTimeout(espera);
    espera = setTimeout(() => terminar(), 'onscrollend' in window ? 700 : 160);
  }

  janela.addEventListener('scroll', () => {
    const i = indiceVisivel();
    if (i !== central) {
      central = i;
      desenhar();
      if (porUtilizador && vibrar && navigator.vibrate) { try { navigator.vibrate(6); } catch { /* sem suporte */ } }
    }
    agendarFim();
  }, { passive: true });
  janela.addEventListener('scrollend', () => terminar());
  janela.addEventListener('touchstart', () => { tocando = true; porUtilizador = true; }, { passive: true });
  for (const ev of ['touchend', 'touchcancel']) janela.addEventListener(ev, () => { tocando = false; agendarFim(); }, { passive: true });

  // ---- Rato e teclado (computador)
  janela.addEventListener('wheel', (ev) => {
    if (ev.ctrlKey) return;
    ev.preventDefault();
    roda += ev.deltaMode ? ev.deltaY * 40 : ev.deltaY; // um "clique" da roda = um valor; touchpad acumula
    const passos = Math.trunc(roda / 60);
    if (!passos) return;
    roda = 0;
    irPara(central + Math.sign(passos), false);
  }, { passive: false });
  janela.addEventListener('keydown', (ev) => {
    const d = { ArrowUp: 1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[ev.key];
    if (d) irPara(central + d, false);
    else if (ev.key === 'Home') irPara(0, false);
    else if (ev.key === 'End') irPara(g.total - 1, false);
    else if (ev.key === 'Enter' || /^\d$/.test(ev.key)) abrirTeclado(ev.key === 'Enter' ? null : ev.key);
    else return;
    ev.preventDefault();
  });

  // ---- Tocar: no valor central escreve-se um valor exato; noutro valor visível, a roleta vai até ele
  janela.addEventListener('click', (ev) => {
    const y = ev.clientY - janela.getBoundingClientRect().top;
    const d = Math.floor(y / ALTURA) - (VISIVEIS - 1) / 2;
    if (d === 0) abrirTeclado();
    else irPara(central + d);
  });
  function abrirTeclado(inicial = null) {
    terminar(true);
    teclado.hidden = false;
    alvo.classList.add('a-escrever');
    teclado.value = inicial ?? (atual ? String(atual).replace('.', ',') : '');
    teclado.focus(); // no iPhone tem de ser no próprio toque, senão o teclado não abre
    if (inicial == null) teclado.select();
  }
  function fecharTeclado(guardar) {
    if (teclado.hidden) return;
    const v = teclado.value.trim() === '' ? vazio : lerNum(teclado.value);
    teclado.hidden = true;
    alvo.classList.remove('a-escrever', 'invalida');
    if (!guardar) return;
    if (v == null || isNaN(v) || v < min || v > max) return void aviso(`Valor entre ${num(min, casas)} e ${num(max, casas)} ${unidade}.`, 'erro');
    const novo = Math.round(v * 100) / 100;
    if (novo === (atual ?? vazio)) return;
    atual = novo;
    reconstruir(novo);
    onMudar(novo);
  }
  teclado.addEventListener('input', () => {
    const v = lerNum(teclado.value);
    alvo.classList.toggle('invalida', v != null && (isNaN(v) || v < min || v > max));
  });
  teclado.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fecharTeclado(ev.key === 'Enter'); janela.focus({ preventScroll: true }); }
  });
  teclado.addEventListener('blur', () => fecharTeclado(true));
  const btSinal = alvo.querySelector('.roleta-sinal');
  if (btSinal) {
    for (const ev of ['pointerdown', 'mousedown']) btSinal.addEventListener(ev, (e) => e.preventDefault()); // o teclado não se fecha
    btSinal.addEventListener('click', () => {
      const t = teclado.value.trim().replace('−', '-');
      teclado.value = t.startsWith('-') ? t.slice(1) : `-${t}`;
      teclado.dispatchEvent(new Event('input', { bubbles: true }));
      teclado.focus();
    });
  }

  reconstruir(valor);

  return {
    elemento: alvo,
    get valor() { return atual; },
    definir(v) { clearTimeout(espera); porUtilizador = false; atual = v; reconstruir(v); },
    fixar() { fecharTeclado(true); terminar(true); return atual; },
  };
}
