// Painel: só o que interessa agora — sessões de hoje, iniciar treino e pendentes (contados; o detalhe está em pendentes.js).
import * as repo from '../repo.js';
import { escalar, todos, gravarDefinicao } from '../db.js';
import { diasDesdeBackup, cfgLembreteBackup, clientesAForaDePrazo } from './dados.js';
import { sessaoEmCurso, porRever, nomeEstado } from '../repo-sessoes.js';
import { html, data, hojeISO } from '../util.js';
import { cabecalho, etiqueta } from './ui.js';
import { icone } from '../icones.js';
import { dialogoIniciarTreino } from './sessoes.js';
import { acoesAgendada } from './agenda.js';
import { pendentes, numerosSemana } from './pendentes.js';

// "Treino terminado automaticamente, rever" (Painel e ficha do cliente), até o treinador confirmar.
export const avisosPorRever = (clienteId = null) => porRever(clienteId).map((s) => html`<a class="caixa caixa-aviso aviso-link" href="#/sessao/${s.id}">
  <strong>${s.auto_fim === 'vazia' ? 'Treino não registado' : 'Treino terminado automaticamente'}, rever ›</strong><br>${clienteId ? '' : `${s.cliente_nome} · `}${data(s.data)}${s.hora_inicio ? ` às ${s.hora_inicio.slice(11, 16)}` : ''}</a>`);

// No Painel, vários treinos por rever ficam numa só caixa, uma linha por treino.
function avisosAgrupados() {
  const l = porRever();
  if (l.length < 2) return avisosPorRever();
  return html`<div class="caixa caixa-aviso painel-rever"><strong>${l.length} treinos terminados automaticamente por rever</strong>
    ${l.map((s) => html`<a href="#/sessao/${s.id}"><span>${s.cliente_nome}${s.auto_fim === 'vazia' ? ' (não registado)' : ''}</span><small>${data(s.data).slice(0, 5)}${s.hora_inicio ? ` · ${s.hora_inicio.slice(11, 16)}` : ''} ›</small></a>`)}</div>`;
}

const contar = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Uma linha por assunto: título à esquerda, número (ou texto curto) à direita.
const linha = (href, titulo, valor, urgente = false) => html`<a class="painel-linha" href="${href}"><span>${titulo}</span><strong class="${urgente ? 'urgente' : ''}">${valor}</strong><i aria-hidden="true">›</i></a>`;

function avisoConsentimento(a) {
  if (!a) return '';
  const [primeiro] = a.itens;
  const nomes = a.itens.slice(0, 2).map((x) => x.c.nome).join(', ') + (a.itens.length > 2 ? ` e mais ${a.itens.length - 2}` : '');
  return html`<a class="caixa caixa-aviso aviso-link" href="${a.itens.length === 1 ? `#/cliente/${primeiro.c.id}?tab=consentimentos` : '#/pendentes?assunto=consentimentos'}">
    <strong>${a.titulo} ›</strong><br>${nomes}</a>`;
}

export function vistaPainel(el) {
  const clientes = repo.listarClientes();
  const assuntos = pendentes(clientes);
  const semana = numerosSemana(clientes);
  const emCurso = sessaoEmCurso(); // retomar: já está na faixa "Treino em curso", no topo de todos os ecrãs
  const hojeSessoes = todos(
    `SELECT s.*, c.nome AS cliente_nome FROM sessoes s JOIN clientes c ON c.id = s.cliente_id
     WHERE s.data = ? ORDER BY s.hora_inicio`,
    [hojeISO()]
  );

  // À vista só o que falta fazer; as já passadas ficam recolhidas numa linha.
  const porFazer = hojeSessoes.filter((s) => ['agendada', 'em_curso'].includes(s.estado));
  const passadas = hojeSessoes.filter((s) => !porFazer.includes(s));
  const linhaSessao = (s) => html`<div class="painel-linha"><a class="painel-sessao" href="#/sessao/${s.id}">${s.hora_inicio ? html`<time>${s.hora_inicio.slice(11, 16)}</time>` : ''}<span>${s.cliente_nome}</span></a>
    ${s.estado === 'agendada' && !emCurso
      ? html`<button class="btn btn-sec btn-peq" data-iniciar="${s.id}" aria-label="Iniciar treino de ${s.cliente_nome}">Iniciar</button>`
      : etiqueta(s.estado === 'em_curso' ? 'em curso' : nomeEstado(s).toLowerCase(), s.estado === 'realizada' ? 'tag-ok' : s.estado === 'em_curso' ? 'tag-aviso' : '')}</div>`;

  const diasBk = diasDesdeBackup();
  const lembrarBackup = (clientes.length || escalar('SELECT COUNT(*) FROM sessoes')) && (diasBk == null || diasBk > cfgLembreteBackup());
  const foraPrazo = clientesAForaDePrazo().length;
  const instalada = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
  const boasVindas = !clientes.length && !repo.def('onboarding_feito');

  const tratar = [
    ...assuntos.filter((a) => a.id !== 'consentimentos').map((a) => linha(`#/pendentes?assunto=${a.id}`, a.titulo, a.itens.length, a.urgente)),
    lembrarBackup ? linha('#/definicoes', 'Fazer backup', diasBk == null ? 'nunca feito' : `há ${contar(diasBk, 'dia', 'dias')}`) : '',
    foraPrazo ? linha('#/definicoes', 'Ex-clientes com dados fora do prazo', foraPrazo) : '',
  ].filter(Boolean);

  el.innerHTML = html`
    ${cabecalho('Painel')}
    ${boasVindas ? html`<div class="cartao boas-vindas">
      <h3>Bem-vindo! 👋 Primeiros passos</h3>
      <ol>
        <li><a href="#/definicoes">Definições</a> → nome do negócio, logótipo e cores.</li>
        ${instalada ? '' : html`<li>No iPhone: Safari → Partilhar → <strong>Adicionar ao ecrã principal</strong> (e usa sempre esse ícone).</li>`}
        <li>Opcional: <a href="#/definicoes">PIN da app</a> e PIN do modo cliente.</li>
        <li><a href="#/clientes">Clientes</a> → cria o primeiro cliente (com consentimentos) ou carrega os exemplos para experimentar.</li>
        <li>Faz <strong>backups encriptados</strong> com regularidade e guarda-os no portátil.</li>
      </ol>
      <button class="btn btn-sec btn-peq" id="ok-boas-vindas">Já sei, esconder</button>
    </div>` : ''}
    ${avisosAgrupados()}
    ${avisoConsentimento(assuntos.find((a) => a.id === 'consentimentos'))}
    <div class="painel-grelha">
      <div>
        <h2 class="painel-titulo">Hoje<a href="#/agenda">Agenda</a></h2>
        <div class="cartao painel-grupo">
          ${porFazer.length ? porFazer.map(linhaSessao) : html`<p class="painel-vazio">${passadas.length ? 'Sem mais sessões para hoje.' : 'Sem sessões marcadas para hoje.'}</p>`}
          ${passadas.length ? html`<details class="painel-passadas"><summary class="painel-linha"><span>Anteriores</span><strong>${passadas.length}</strong><i aria-hidden="true">›</i></summary>${passadas.map(linhaSessao)}</details>` : ''}
        </div>
        ${emCurso ? '' : html`<button class="btn btn-grande btn-iniciar" id="iniciar">${icone('iniciar')} Iniciar treino</button>`}
      </div>
      <div>
        <h2 class="painel-titulo">A tratar</h2>
        <div class="cartao painel-grupo">${tratar.length ? tratar : html`<p class="painel-vazio">Está tudo em dia.</p>`}</div>
        <div class="cartao painel-grupo">
          ${linha('#/semana', 'Esta semana', `${contar(semana.realizadas, 'sessão', 'sessões')}${semana.prs.length ? ` · ${contar(semana.prs.length, 'recorde', 'recordes')}` : ''}`)}
          ${linha('#/pagamentos', 'Pagamentos', '')}
        </div>
      </div>
    </div>`;

  el.querySelector('#iniciar')?.addEventListener('click', () => dialogoIniciarTreino());
  el.querySelector('#ok-boas-vindas')?.addEventListener('click', () => { gravarDefinicao('onboarding_feito', true); vistaPainel(el); });
  el.querySelectorAll('[data-iniciar]').forEach((b) => (b.onclick = () => {
    const s = hojeSessoes.find((x) => x.id === +b.dataset.iniciar);
    acoesAgendada(s, () => vistaPainel(el));
  }));
}
