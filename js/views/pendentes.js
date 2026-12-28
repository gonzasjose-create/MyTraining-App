// Pendentes por assunto e resumo da semana: o detalhe que o Painel só conta.
import * as repo from '../repo.js';
import { escalar, um } from '../db.js';
import { alertasCliente, somarDias, diasEntre, inicioSemana } from '../analise.js';
import { prsPeriodo } from '../visao-cliente.js';
import { reavaliacoesPrevistas } from '../repo-agenda.js';
import { checkinSemana, PERGUNTA_CHECKIN } from '../repo-motivacao.js';
import { prValor } from '../peso-corporal.js';
import { html, data, hojeISO } from '../util.js';
import { cabecalho, etiqueta, vazio } from './ui.js';
import { dialogoCheckin, linkWhatsApp } from './metas.js';

const treinou = (c) => escalar("SELECT COUNT(*) FROM sessoes WHERE cliente_id = ? AND estado = 'realizada'", [c.id]) > 0;

// Assuntos com alguma coisa por tratar: { id, titulo, itens, urgente }.
// Cada item: { c, motivos: [[texto, nível, separador]] } (nas reavaliações também "reav").
export function pendentes(clientes = repo.listarClientes()) {
  const hoje = hojeISO();
  const g = { consentimentos: [], checkins: [], reavaliacoes: [], pacotes: [], alertas: [], baseline: [], planos: [] };
  for (const c of clientes) {
    if (!repo.temConsentimento(c.id, 'dados_saude')) g.consentimentos.push({ c, motivos: [] });
    // Check-in: só se pede a quem já treina.
    if (!checkinSemana(c.id) && treinou(c)) g.checkins.push({ c, motivos: [] });
    // Alertas da análise. A reavaliação em atraso sai daqui: tem assunto próprio.
    const alertas = alertasCliente(c).filter((a) => a.tab !== 'avaliacoes').map((a) => [a.texto, a.nivel, a.tab]);
    const pacotes = alertas.filter((m) => m[2] === 'pacotes'), outros = alertas.filter((m) => m[2] !== 'pacotes');
    if (pacotes.length) g.pacotes.push({ c, motivos: pacotes });
    if (outros.length) g.alertas.push({ c, motivos: outros });
    if (!c.tem_baseline) g.baseline.push({ c, motivos: [] });
    if (!escalar("SELECT COUNT(*) FROM planos WHERE cliente_id = ? AND estado = 'ativo'", [c.id])) g.planos.push({ c, motivos: [] });
  }
  for (const r of reavaliacoesPrevistas()) {
    if (!r.atraso && diasEntre(hoje, r.prevista) > 7) continue;
    const c = clientes.find((x) => x.id === r.cliente_id);
    if (c) g.reavaliacoes.push({ c, reav: r, motivos: [[r.atraso ? `em atraso desde ${data(r.prevista)}` : data(r.prevista), r.atraso ? 'alerta' : 'aviso', 'avaliacoes']] });
  }
  g.reavaliacoes.sort((a, b) => a.reav.prevista.localeCompare(b.reav.prevista));
  return Object.entries(TITULOS).map(([id, titulo]) => ({
    id, titulo, itens: g[id], urgente: id === 'consentimentos' || g[id].some((x) => x.motivos.some((m) => m[1] === 'alerta')),
  })).filter((a) => a.itens.length);
}

const TITULOS = {
  consentimentos: 'Sem consentimento de dados de saúde',
  checkins: 'Check-ins em falta',
  reavaliacoes: 'Reavaliações',
  pacotes: 'Pacotes a renovar',
  alertas: 'Alertas de treino e bem-estar',
  baseline: 'Sem avaliação inicial',
  planos: 'Sem plano ativo',
};
const AJUDA = {
  consentimentos: 'Regista o consentimento antes de guardares dados de saúde destes clientes.',
  checkins: 'Clientes que já treinam e ainda não responderam esta semana.',
  reavaliacoes: 'Em atraso ou previstas para os próximos 7 dias.',
};
const SEPARADOR = { consentimentos: 'consentimentos', checkins: 'metas', reavaliacoes: 'avaliacoes', pacotes: 'pacotes', alertas: 'analise', baseline: 'avaliacoes', planos: 'planos' };

const acoes = {
  checkins: ({ c }) => html`${c.telemovel ? html`<a class="btn btn-sec btn-peq" target="_blank" rel="noopener" href="${linkWhatsApp(c.telemovel, PERGUNTA_CHECKIN)}">Pedir</a>` : ''}
    <button class="btn btn-peq" data-checkin="${c.id}">Registar</button>`,
  reavaliacoes: ({ reav }) => (reav.marcada ? etiqueta('marcada', 'tag-ok') : html`<a class="btn btn-sec btn-peq" href="#/agenda?semana=${reav.dia}">Marcar</a>`),
  baseline: ({ c }) => html`<a class="btn btn-sec btn-peq" href="#/cliente/${c.id}/avaliacao/nova">Avaliar</a>`,
};

export function vistaPendentes(el, { assunto }) {
  const a = pendentes().find((x) => x.id === assunto);
  el.innerHTML = html`
    ${cabecalho(TITULOS[assunto] || 'Pendentes', { voltar: '/' })}
    ${a ? html`${AJUDA[assunto] ? html`<p class="ajuda">${AJUDA[assunto]}</p>` : ''}
      <div class="cartao"><ul class="lista lista-simples lista-pendentes">${a.itens.map((x) => html`<li>
        <div class="item-principal"><a href="#/cliente/${x.c.id}?tab=${SEPARADOR[assunto]}">${x.c.nome}</a>
          ${x.motivos.length ? html`<div class="item-tags">${x.motivos.map(([t, nivel, tab]) => html`<a href="#/cliente/${x.c.id}?tab=${tab}">${etiqueta(t, nivel === 'alerta' ? 'tag-alerta' : 'tag-aviso')}</a>`)}</div>` : ''}</div>
        ${acoes[assunto] ? html`<span class="botoes">${acoes[assunto](x)}</span>` : ''}</li>`)}</ul></div>`
      : vazio('Está tudo tratado.', '<a class="btn btn-sec" href="#/">Voltar ao painel</a>')}`;
  el.querySelectorAll('[data-checkin]').forEach((b) => (b.onclick = () =>
    dialogoCheckin(a.itens.find((x) => x.c.id === +b.dataset.checkin).c, () => vistaPendentes(el, { assunto }))));
}

// ---------------------------------------------------------------- Esta semana (todos os clientes)
export function numerosSemana(clientes = repo.listarClientes()) {
  const hoje = hojeISO(), segunda = inicioSemana(hoje);
  const n = um(
    `SELECT COALESCE(SUM(estado = 'realizada'), 0) AS realizadas, COALESCE(SUM(estado = 'agendada'), 0) AS agendadas, COALESCE(SUM(estado = 'faltou'), 0) AS faltas
     FROM sessoes WHERE data BETWEEN ? AND ?`,
    [segunda, somarDias(segunda, 6)]
  );
  return { ...n, segunda, prs: clientes.flatMap((c) => prsPeriodo(c, segunda, hoje).map((p) => ({ ...p, cliente: c }))) };
}

export function vistaSemana(el) {
  const clientes = repo.listarClientes();
  const s = numerosSemana(clientes);
  const comTreinos = clientes.filter(treinou);
  const checkins = comTreinos.filter((c) => checkinSemana(c.id)).length;
  const linha = (rotulo, valor) => html`<div class="painel-linha"><span>${rotulo}</span><strong>${valor}</strong></div>`;
  el.innerHTML = html`
    ${cabecalho('Esta semana', { voltar: '/' })}
    <p class="ajuda">${data(s.segunda).slice(0, 5)} – ${data(somarDias(s.segunda, 6))}</p>
    <div class="cartao painel-grupo">
      ${linha('Sessões realizadas', s.realizadas)}
      ${linha('Ainda agendadas', s.agendadas)}
      ${linha('Faltas', s.faltas)}
      ${linha('Check-ins recebidos', `${checkins} de ${comTreinos.length}`)}
      <a class="painel-linha" href="#/resumos"><span>Resumos para enviar aos clientes</span><i aria-hidden="true">›</i></a>
    </div>
    <div class="cartao"><h3>Recordes</h3>
      ${s.prs.length ? html`<ul class="lista lista-simples">${s.prs.map((p) => html`<li><a href="#/cliente/${p.cliente.id}?tab=analise">${p.cliente.nome}</a><span>${p.nome} · ${prValor(p)}</span></li>`)}</ul>`
        : html`<p class="ajuda">Ainda sem recordes esta semana.</p>`}</div>`;
}
