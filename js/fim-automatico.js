// Terminar o treino automaticamente. Limite = início + duração prevista + tempo extra (+ adiamentos),
// em tempo real (inclui pausas). Não há temporizador que "guarde" o limite: calcula-se sempre a partir
// da hora de início gravada, por isso funciona mesmo que a app tenha estado fechada horas.
// Verifica-se ao abrir, ao voltar ao primeiro plano e a cada 30 s com a app aberta.
// Com a app fechada nada acontece (nem há notificações): o treino é fechado na abertura seguinte.
import * as rs from './repo-sessoes.js';
import { obterCliente } from './repo.js';
import { pacoteParaData } from './repo-pacotes.js';
import { comDadosFrescos } from './db.js';
import { agoraMs } from './relogio.js';
import { html, aviso, data } from './util.js';
import { dialogo } from './views/ui.js';

const hhmm = (ms) => rs.agoraLocal(new Date(ms)).slice(11, 16);
let aVerificar = false;
let avisado = null;     // limite para o qual já se mostrou o aviso dos 5 minutos
let adiadoRascunho = 0; // "Decidir depois" num treino antigo: não voltar a perguntar nesta abertura
let irPara = () => {};

// Não mostrar nada por cima do modo cliente nem do ecrã de bloqueio (o treino é terminado à mesma).
const podeMostrar = () => !document.body.classList.contains('modo-cliente') && !document.body.classList.contains('bloqueada') && document.visibilityState === 'visible';
const dialogoAberto = () => !!document.querySelector('dialog[open]');

export function iniciarFimAutomatico(navegar) {
  irPara = navegar;
  setInterval(verificar, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') verificar(); });
  window.addEventListener('pageshow', verificar);
}

// Devolve true se terminou um treino. Seguro para chamar quantas vezes for preciso.
export async function verificar() {
  if (aVerificar) return false;
  const s = rs.sessaoEmCurso();
  const cfg = rs.cfgFim();
  if (!s || !cfg.ativo) return false;
  const limite = rs.limiteMs(s, cfg);
  const falta = limite - agoraMs();
  if (falta > 0) {
    if (falta <= cfg.aviso_min * 60000 && avisado !== limite && podeMostrar() && !dialogoAberto()) avisarAntes(s, limite, cfg);
    return false;
  }
  // Está a confirmar "Terminar treino" à mão: a manual tem prioridade.
  if (document.querySelector('dialog[data-terminar]')) return false;
  // Treino começado antes de esta regra existir: mostra o que vai fazer e só aplica depois de confirmares.
  if (s.inicio_ms == null) {
    if (podeMostrar() && !dialogoAberto() && adiadoRascunho !== s.id) confirmarRascunho(s, limite);
    return false;
  }
  return aplicar(s);
}

async function aplicar(s) {
  aVerificar = true;
  try {
    const r = await comDadosFrescos(() => rs.terminarAutomatico(s.id));
    if (!r) return false; // já tinha sido terminado (à mão ou noutro separador)
    document.querySelectorAll('dialog[open]').forEach((d) => d.fechar?.());
    if (podeMostrar()) {
      aviso(r.resultado === 'vazia' ? `Treino de ${s.cliente_nome} sem séries registadas: ficou por rever.` : `Treino de ${s.cliente_nome} terminado automaticamente. Revê os dados.`, 'info', { duracao: 7000 });
      if (location.hash.startsWith('#/sessao/') || location.hash === '#/' || !location.hash) irPara(location.hash.startsWith('#/sessao/') ? `/sessao/${s.id}` : '/');
    }
    return true;
  } finally {
    aVerificar = false;
  }
}

function avisarAntes(s, limite, cfg) {
  avisado = limite;
  const d = dialogo('O treino está quase no limite', html`<p>O treino de <strong>${s.cliente_nome}</strong> será terminado automaticamente às <strong>${hhmm(limite)}</strong>.</p>`, {
    textoOk: `Adiar ${cfg.adiar_min} min`,
    onSubmit() { rs.adiarLimite(s.id, cfg.adiar_min); aviso(`Adiado para as ${hhmm(limite + cfg.adiar_min * 60000)}.`); },
  });
  d.classList.add('folha-discreta');
  const b = d.querySelector('.dialogo-acoes [data-cancelar]');
  b.textContent = 'Terminar agora';
  b.onclick = () => { d.fechar(); window.dispatchEvent(new CustomEvent('treino:terminar', { detail: s.id })); };
}

function confirmarRascunho(s, limite) {
  const n = rs.seriesFeitas(s.id);
  const conta = n > 0 || (s.tipo === 'reavaliacao' && s.avaliacao_id);
  const { pacote } = pacoteParaData(s.cliente_id, s.data, s.id);
  const desconta = conta && s.tipo !== 'reavaliacao' && s.desconta_pacote && pacote;
  const d = dialogo('Treino antigo por terminar', html`
    <p>Este treino ficou aberto e já passou o limite (${data(rs.agoraLocal(new Date(limite)).slice(0, 10))} às ${hhmm(limite)}). A app passa a fechar sozinha os treinos esquecidos; neste, decides tu.</p>
    <ul class="lista"><li><div class="item"><div class="item-principal"><strong>${obterCliente(s.cliente_id)?.nome}</strong>
      <div class="ajuda">Começou a ${data(s.data)} às ${s.hora_inicio.slice(11, 16)} · ${n} série(s) feita(s)</div></div></div></li></ul>
    <p>${conta
      ? `Fica como realizado, com fim na última série registada. ${desconta ? `Desconta 1 sessão do pacote "${pacote.nome}" (ficam ${pacote.restantes - 1}).` : 'Não desconta de nenhum pacote.'}`
      : 'Não tem séries feitas: fica como "Treino não registado", sem presença nem desconto.'}</p>`, {
    textoOk: 'Aplicar', onSubmit() { aplicar(s); }, onFechar() { adiadoRascunho = s.id; },
  });
  d.querySelector('.dialogo-acoes [data-cancelar]').textContent = 'Decidir depois';
}
