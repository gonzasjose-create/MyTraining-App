// Sessão: Modo Treino (em curso, registo em tempo real) e edição depois de terminada.
// Ambos leem e escrevem o MESMO registo (repo-sessoes.js); não há dados paralelos.
import * as rs from '../repo-sessoes.js';
import { comDadosFrescos } from '../db.js';
import { somarDias } from '../analise.js';
import { verificarContraindicacao, def } from '../repo.js';
import { pacoteParaData } from '../repo-pacotes.js';
import { epley } from '../calc.js';
import { ehPC, extraDe, baseCorporal, cargaTotal, comSinal, textoTotal, textoPeso, textoSerieCurto, prValor, prAntes } from '../peso-corporal.js';
import { validarSerie } from '../validar-serie.js';
import { DEFINICOES_PADRAO, ESTADOS_SESSAO, TIPOS_SESSAO } from '../catalogos.js';
import { html, raw, data, num, numCarga, tempo, lerNum, lerTempo, aviso, Validador, mostrarErros, lerForm } from '../util.js';
import { cabecalho, etiqueta, dialogo, confirmar, campo, folhaAcoes } from './ui.js';
import { criarRoleta } from './roleta.js';
import { dialogoPeso, camposCargaExtra, ligarCargaExtra, lerCargaExtra } from './peso.js';
import { icone } from '../icones.js';
import { dialogoEscolherExercicio } from './escolher-exercicio.js';
import { ir } from '../app.js';
import { acoesAgendada } from './agenda.js';
import { checkinSemana } from '../repo-motivacao.js';
import { obterCliente } from '../repo.js';
import { dialogoCheckin } from './metas.js';
import { entrarModoCliente } from './modo-cliente.js';
import { rotulosGrupos, rotulo, membrosGrupo, nomeGrupo, seguinteNoGrupo, descansoGrupo } from '../superseries.js';
import { confirmarLigacao, dialogoDescansosGrupo } from './planos.js';

const cfgTreino = () => ({ ...DEFINICOES_PADRAO.modo_treino, ...def('modo_treino') });
const etiquetasDisp = () => def('etiquetas');
const somarDia = (iso) => somarDias(iso, 1);

// Estado da interface (não persistente): exercício em foco e passo de carga escolhido.
let ui = { sessaoId: null, sexAtual: null, passo: null };
let sMem = null; // sessão em memória para o relógio
// O exercício em foco também fica guardado localmente (ao recarregar, a supersérie retoma no exercício certo).
// A sessão identifica-se pelo id E pela hora de início (o SQLite pode reutilizar o id de uma sessão cancelada).
const CHAVE_ATUAL = 'treino:atual';
const idTreino = (s) => `${s.id}|${s.hora_inicio}`;
function lerAtual(s) {
  try { const a = JSON.parse(localStorage.getItem(CHAVE_ATUAL)); return a?.treino === idTreino(s) ? a : null; } catch { return null; }
}
function gravarAtual(s, sexId) {
  try { localStorage.setItem(CHAVE_ATUAL, JSON.stringify({ treino: idTreino(s), sexId })); } catch { /* sem storage */ }
}
const pendentes = (e) => e.series.filter((x) => x.estado === 'pendente').length;
// Sem foco guardado: no grupo, o exercício com menos séries feitas (alternância A1, A2, A1…).
function primeiroPorFazer(s) {
  const e = s.exercicios.find((x) => x.estado === 'pendente');
  if (!e || e.grupo_id == null) return e;
  const membros = membrosGrupo(s.exercicios, e.grupo_id).filter((m) => pendentes(m));
  const feitas = (m) => m.series.length - pendentes(m);
  return membros.reduce((a, b) => (feitas(b) < feitas(a) ? b : a), membros[0]);
}
// Para onde ir depois de terminar a série "serieId" de "e": no grupo alterna (ordem circular, salta
// quem já acabou); fora de grupo continua no mesmo até acabar e depois passa ao seguinte por fazer.
function seguinteDepois(s, e, serieId) {
  const resta = (m) => m.series.some((y) => y.estado === 'pendente' && y.id !== serieId);
  const membros = e.grupo_id != null ? membrosGrupo(s.exercicios, e.grupo_id) : null;
  if (membros) {
    const r = seguinteNoGrupo(membros, e.id, resta);
    if (r) return { ...r, membros };
  } else if (resta(e)) return { ex: e, volta: true, membros };
  const outro = s.exercicios.find((x) => x.id !== e.id && (membros ? x.grupo_id !== e.grupo_id : true) && resta(x));
  return { ex: outro || null, volta: true, membros };
}

export function vistaSessao(el, { sessaoId, terminar }) {
  let s = rs.obterSessao(+sessaoId);
  if (!s) return ir('/');
  if (s.estado === 'em_curso') { rs.sincronizarPeso(s.id); s = rs.obterSessao(s.id); } // peso corporal mais recente
  if (s.estado === 'agendada') return vistaAgendada(el, s);
  if (s.estado !== 'em_curso') return vistaEdicao(el, s);
  const limpar = vistaVivo(el, s);
  if (terminar) { // "Terminar agora" no aviso dos 5 minutos
    history.replaceState(null, '', `#/sessao/${s.id}`);
    dialogoTerminar(s);
  }
  return limpar;
}

// Sessão ainda agendada: as ações são as da agenda (iniciar, remarcar, falta, cancelar).
function vistaAgendada(el, s) {
  el.innerHTML = html`${cabecalho(`Sessão agendada · ${data(s.data)}`, { voltar: `/cliente/${s.cliente_id}?tab=sessoes` })}
    <div class="cartao"><p><a href="#/cliente/${s.cliente_id}">${s.cliente_nome}</a> · ${s.hora_inicio?.slice(11, 16)} ·
      ${s.tipo === 'reavaliacao' ? 'Reavaliação' : s.plano_sessao_nome || TIPOS_SESSAO[s.tipo]}</p>
      <button class="btn btn-grande btn-iniciar" id="acoes">Ações (iniciar, remarcar, falta…)</button></div>`;
  const abrir = () => acoesAgendada(s, () => vistaSessao(el, { sessaoId: s.id }));
  el.querySelector('#acoes').onclick = abrir;
}

// ====================================================================== Descanso (persistido localmente)
const CHAVE_DESC = 'treino:descanso';
function lerDescanso() {
  try { return JSON.parse(localStorage.getItem(CHAVE_DESC)); } catch { return null; }
}
function gravarDescanso(d) {
  try { d ? localStorage.setItem(CHAVE_DESC, JSON.stringify(d)) : localStorage.removeItem(CHAVE_DESC); } catch { /* sem storage: só em memória */ }
  descansoMem = d;
}
let descansoMem = null;
const descanso = () => lerDescanso() ?? descansoMem;

// Som curto (WebAudio). O contexto é desbloqueado no 1.º toque (exigência do iPhone).
let ctxAudio = null;
function desbloquearAudio() {
  try {
    ctxAudio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctxAudio.state === 'suspended') ctxAudio.resume();
  } catch { ctxAudio = null; }
}
function sinalFimDescanso() {
  const cfg = cfgTreino();
  if (cfg.vibrar && navigator.vibrate) { try { navigator.vibrate([150, 80, 150]); } catch { /* ignorar */ } }
  if (cfg.som && ctxAudio) {
    try {
      [0, 0.25].forEach((t) => {
        const o = ctxAudio.createOscillator(), g = ctxAudio.createGain();
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.15, ctxAudio.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.001, ctxAudio.currentTime + t + 0.18);
        o.connect(g).connect(ctxAudio.destination);
        o.start(ctxAudio.currentTime + t);
        o.stop(ctxAudio.currentTime + t + 0.2);
      });
    } catch { /* ignorar */ }
  }
}

// ====================================================================== Wake Lock (ecrã ligado)
let wakeLock = null;
async function pedirWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen');
  } catch { wakeLock = null; } // não suportado / recusado: falha silenciosa
}
function largarWakeLock() {
  try { wakeLock?.release(); } catch { /* ignorar */ }
  wakeLock = null;
}

// ====================================================================== MODO TREINO
function vistaVivo(el, s) {
  document.body.classList.add('modo-treino');
  if (ui.sessaoId !== idTreino(s)) ui = { sessaoId: idTreino(s), sexAtual: lerAtual(s)?.sexId ?? null };
  const render = () => {
    const s2 = rs.obterSessao(s.id);
    if (!s2 || s2.estado !== 'em_curso') return ir(s2 ? `/sessao/${s.id}` : '/');
    desenharVivo(el, s2, render);
  };
  desenharVivo(el, s, render);

  const intervalo = setInterval(tick, 500);
  pedirWakeLock();
  const aoVoltar = () => { if (document.visibilityState === 'visible') { pedirWakeLock(); tick(); } };
  document.addEventListener('visibilitychange', aoVoltar);
  // Limpeza quando se sai do ecrã (a sessão continua em curso na base de dados).
  return () => {
    clearInterval(intervalo);
    document.removeEventListener('visibilitychange', aoVoltar);
    largarWakeLock();
    document.body.classList.remove('modo-treino');
  };
}

function tick() {
  if (!sMem) return;
  const r = document.getElementById('relogio');
  if (r) r.textContent = tempo(rs.decorridoSeg(sMem));
  const barra = document.getElementById('descanso');
  if (!barra) return;
  const d = descanso();
  if (!d || d.sessaoId !== idTreino(sMem)) { barra.hidden = true; document.getElementById('desc-controlos').hidden = true; return; }
  const restante = d.fim ? Math.ceil((d.fim - Date.now()) / 1000) : d.restantePausa;
  barra.hidden = false;
  barra.classList.toggle('fim', restante <= 0);
  barra.classList.toggle('pausado', !d.fim);
  barra.querySelector('#desc-t').textContent = restante > 0 ? tempo(restante) : 'Pronto';
  document.querySelector('#desc-controlos [data-acao="desc-pausa"]').textContent = d.fim ? 'Pausar' : 'Retomar';
  if (restante <= 0 && !d.avisado) { sinalFimDescanso(); gravarDescanso({ ...d, avisado: true }); }
  if (restante < -8) gravarDescanso(null);
}

// serieId: série que originou o descanso (se for eliminada, o descanso pára).
function iniciarDescanso(seg, serieId = null) {
  if (!seg) return;
  gravarDescanso({ sessaoId: idTreino(sMem), serieId, fim: Date.now() + seg * 1000, total: seg, avisado: false });
  tick();
}

// ---------------------------------------------------------------- Desenho
// Estrutura (visual estilo iOS): cabeçalho com relógios · um exercício em foco · lista recolhida dos
// exercícios · rodapé fixo com UMA ação principal. O resto está em folhas ("Mais" e "Opções do treino").
let roleta = null; // roleta de carga da série em edição
const ecraLargo = () => window.matchMedia('(min-width: 900px)').matches;

function desenharVivo(el, s, render) {
  sMem = s;
  const cfg = cfgTreino();
  const atual = s.exercicios.find((e) => e.id === ui.sexAtual) || primeiroPorFazer(s) || s.exercicios[0];
  ui.sexAtual = atual?.id ?? null;
  gravarAtual(s, ui.sexAtual);
  // Supersérie: rótulos A1/A2… e o exercício "a seguir" (destacado na lista).
  const rot = rotulosGrupos(s.exercicios);
  const editar = atual?.series.find((x) => x.estado === 'pendente');
  const aSeguir = atual?.grupo_id != null && editar ? seguinteDepois(s, atual, editar.id).ex : null;
  const reav = s.tipo === 'reavaliacao';
  const feitas = s.exercicios.reduce((n, e) => n + e.series.filter((x) => x.estado === 'feita').length, 0);
  const total = s.exercicios.reduce((n, e) => n + e.series.length, 0);

  el.innerHTML = html`
    <header class="vt-topo">
      <div class="vt-topo-linha">
        <a class="vt-voltar" href="#/cliente/${s.cliente_id}?tab=sessoes" aria-label="Sair (o treino continua em curso)" title="Sair — o treino continua em curso">${icone('voltar')}</a>
        <div class="vt-quem"><strong>${s.cliente_nome}</strong>
          <small>${reav ? TIPOS_SESSAO[s.tipo] : `${s.plano_sessao_nome || TIPOS_SESSAO[s.tipo]} · ${feitas}/${total}`}</small></div>
        <button class="vt-descanso" id="descanso" data-acao="desc-abrir" aria-label="Descanso: mostrar controlos" aria-expanded="false" hidden>${icone('descanso')}<span id="desc-t">0:00</span></button>
        <div class="vt-relogio ${s.pausado_desde ? 'pausado' : ''}" id="relogio" role="timer" aria-live="off" aria-label="Tempo de treino">${tempo(rs.decorridoSeg(s))}</div>
        <button class="vt-icone" data-acao="menu-treino" aria-label="Opções do treino">${icone('mais')}</button>
      </div>
      <div class="vt-desc-controlos" id="desc-controlos" hidden>
        <button data-acao="desc-menos">−15 s</button><button data-acao="desc-mais">+15 s</button>
        <button data-acao="desc-pausa">Pausar</button><button data-acao="desc-saltar">Saltar</button>
      </div>
    </header>
    ${s.pausado_desde ? html`<button class="vt-aviso" data-acao="pausa">${icone('iniciar')} Em pausa · toca para retomar</button>` : ''}

    <div class="vt-corpo ${reav || !s.exercicios.length ? 'vt-simples' : ''}">
      ${reav ? blocoReavaliacao(s) : html`
        ${atual ? cartaoAtual(s, atual, cfg, rot, aSeguir) : html`<section class="vt-cartao vt-vazio"><p>Sessão livre: acrescenta os exercícios à medida que avanças.</p>
          <button class="btn btn-sec" data-acao="add-ex">${icone('acrescentar')} Acrescentar exercício</button></section>`}
        ${s.exercicios.length ? listaExercicios(s, rot, aSeguir && aSeguir.id !== atual.id ? aSeguir.id : null) : ''}`}
    </div>
    ${rodape(s, atual, editar)}`;

  montarRoleta(el, cfg, editar);
  ligarEventosVivo(el, s, render);
  tick();
}

// Uma só ação principal, ao alcance do polegar.
function rodape(s, atual, editar) {
  const resist = atual?.tipo_registo === 'resistencia';
  const outro = !editar && s.exercicios.find((x) => x.estado === 'pendente');
  let principal;
  if (s.tipo === 'reavaliacao')
    principal = s.avaliacao_id ? html`<button class="vt-principal" data-acao="terminar">Terminar treino</button>` : '';
  else if (editar) principal = html`<button class="vt-principal" data-acao="concluir">${icone('visto')} ${resist ? 'Concluído' : 'Série concluída'}</button>`;
  else if (outro) principal = html`<button class="vt-principal" data-acao="selecionar" data-sex="${outro.id}">Seguinte: ${outro.nome}</button>`;
  else principal = html`<button class="vt-principal" data-acao="terminar">Terminar treino</button>`;
  if (!principal) return ''; // reavaliação sem ficha: a ação principal é "Abrir ficha de testes"
  return html`<footer class="vt-pe">${atual && s.tipo !== 'reavaliacao' ? html`<button class="vt-mais" data-acao="mais" data-sex="${atual.id}">${icone('mais')}<span>Mais</span></button>` : ''}${principal}</footer>`;
}

function chips(lista, alvo, ids = {}) {
  return html`<div class="chips">${etiquetasDisp().map(
    (t) => html`<button type="button" class="chip ${lista.includes(t) ? 'ativo' : ''}" data-acao="etiqueta" data-alvo="${alvo}"
      data-etiqueta="${t}" data-sex="${ids.sex ?? ''}" data-serie="${ids.serie ?? ''}">${t}</button>`
  )}</div>`;
}

// "40 kg × 6 · RPE 8"; sem carga: "6 reps · RPE 8".
const textoCargaReps = (kg, reps, rpe) =>
  [[kg != null ? `${numCarga(kg)} kg` : '', reps != null ? (kg != null ? `× ${reps}` : `${reps} reps`) : ''].filter(Boolean).join(' '), rpe != null ? `RPE ${num(rpe)}` : ''].filter(Boolean).join(' · ');
// Peso corporal: só as repetições; com carga: "+10 kg (82,3 kg) × 6 · RPE 8".
const textoPC = (extra, total, reps, rpe) =>
  [extra ? `${comSinal(extra)} kg${total != null ? ` (${numCarga(total)} kg)` : ''}${reps != null ? ` × ${reps}` : ''}` : reps != null ? `${reps} reps` : '', rpe != null ? `RPE ${num(rpe)}` : ''].filter(Boolean).join(' · ');
const textoSerie = (x) => (ehPC(x) ? textoPC(x.carga_extra_kg, x.carga_kg, x.reps, x.rpe) : textoCargaReps(x.carga_kg, x.reps, x.rpe)) || '—';
const textoPlano = (x) => x.plan_texto || (ehPC(x) ? textoPC(x.plan_carga_kg, null, x.plan_reps, x.plan_rpe) : textoCargaReps(x.plan_carga_kg, x.plan_reps, x.plan_rpe));
const cargaReps = (x) => (ehPC(x) ? (x.carga_extra_kg ? `${comSinal(x.carga_extra_kg)}×${x.reps}` : `${x.reps} reps`) : x.carga_kg != null ? `${numCarga(x.carga_kg)}×${x.reps}` : `${x.reps} reps`);
const textoPR = (p) => `${p.exercicio}: ${prValor(p)}`;

// Lista compacta de exercícios: recolhida no telemóvel; sempre aberta (à esquerda) no tablet.
function listaExercicios(s, rot, proxId) {
  const feitos = s.exercicios.filter((e) => e.estado !== 'pendente').length;
  return html`<details class="vt-lista" ${ecraLargo() || ui.listaAberta ? raw('open') : ''}>
    <summary>${icone('lista')}<span>Exercícios</span><small>${feitos} de ${s.exercicios.length}</small>${icone('seguinte', 'seta')}</summary>
    <div class="vt-grupo">
      ${s.exercicios.map((e) => {
        const f = e.series.filter((x) => x.estado === 'feita').length;
        const r = rot.get(e.id);
        const atual = e.id === ui.sexAtual;
        return html`<button class="vt-ex estado-${e.estado} ${atual ? 'atual' : ''}" data-acao="selecionar" data-sex="${e.id}" ${atual ? raw('aria-current="true"') : ''}>
          <span class="vt-estado">${e.estado === 'feito' ? icone('visto') : e.estado === 'saltado' ? '–' : ''}</span>
          <span class="ex-nome">${r ? html`<b class="vt-rotulo">${rotulo(r)}</b> ` : ''}${e.nome}${e.id === proxId ? html` <small>a seguir</small>` : ''}</span>
          <span class="ex-cont">${f}/${e.series.length}</span></button>`;
      })}
      <button class="vt-ex vt-acrescentar" data-acao="add-ex"><span class="vt-estado">${icone('acrescentar')}</span><span class="ex-nome">Acrescentar exercício</span></button>
    </div>
  </details>`;
}

// Linha da supersérie no cartão: posição na ronda e o que vem a seguir (toque = descansos / desligar).
function faixaGrupo(s, e, rot, aSeguir) {
  const r = rot.get(e.id);
  if (!r) return '';
  const membros = membrosGrupo(s.exercicios, e.grupo_id);
  const ra = aSeguir && rot.get(aSeguir.id);
  const ultimo = membros[membros.length - 1];
  const fimRonda = `fim da ronda${ultimo.descanso_apos_seg ? ` · descanso ${tempo(ultimo.descanso_apos_seg)}` : ''}`;
  const texto = !aSeguir || aSeguir.grupo_id !== e.grupo_id ? `última série${aSeguir ? ` · depois: ${aSeguir.nome}` : ''}`
    : aSeguir.id === e.id ? `só falta ${rotulo(r)} · ${fimRonda}`
    : `a seguir ${rotulo(ra)} ${aSeguir.nome} · ${ra.n > r.n ? (e.descanso_apos_seg ? `descanso ${tempo(e.descanso_apos_seg)}` : 'sem descanso') : fimRonda}`;
  return html`<button type="button" class="faixa-grupo vt-faixa" data-acao="grupo-cfg" data-sex="${e.id}" aria-label="Descansos da supersérie">
    ${icone('ligar')}<small>${nomeGrupo(membros.length)} ${r.letra}: ${texto}</small></button>`;
}

let histAtual = null; // histórico do exercício em foco (recordes enquanto se edita)
function cartaoAtual(s, e, cfg, rot = new Map(), aSeguir = null) {
  const resist = e.tipo_registo === 'resistencia';
  const hist = resist ? { ultima: null, melhor: null } : rs.historicoExercicio(s.cliente_id, e.exercicio_id, s.id);
  const ci = verificarContraindicacao(s.cliente_id, e.exercicio_id);
  const editar = e.series.find((x) => x.estado === 'pendente');
  histAtual = hist;
  const notas = [e.substituido_nome && `Substitui ${e.substituido_nome}`, e.notas_plano && `Plano: ${e.notas_plano}`, e.notas].filter(Boolean);

  return html`<section class="vt-cartao ex-atual" data-sex="${e.id}">
    <h2>${rot.get(e.id) ? html`<span class="vt-rotulo">${rotulo(rot.get(e.id))}</span> ` : ''}${e.nome}</h2>
    ${faixaGrupo(s, e, rot, aSeguir)}
    ${notas.length ? html`<p class="vt-nota">${notas.join(' · ')}</p>` : ''}
    ${ci.contraindicado ? html`<details class="vt-contra ${ci.nivel === 'evitar' ? 'evitar' : ''}"><summary>${icone('alerta')} ${ci.nivel === 'evitar' ? 'Contraindicado' : 'Adaptar'} para este cliente</summary>
      <p>${ci.alternativas.length ? `Alternativas: ${ci.alternativas.map((a) => a.nome).join(', ')}` : 'Sem alternativas na biblioteca.'}</p></details>` : ''}
    ${editar ? editorSerie(e, editar, hist, resist) : html`<p class="vt-completo">${icone('visto')} Exercício completo</p>`}
    <div class="vt-series">
      ${e.series.map((x) => linhaSerie(x, hist, resist, x.id === editar?.id))}
      <button class="vt-serie vt-acrescentar" data-acao="add-serie" data-sex="${e.id}"><span class="n">${icone('acrescentar')}</span><span class="t">Série extra</span></button>
    </div>
  </section>`;
}

// Linha simples de uma série; tocar abre a folha com "Editar" e "Eliminar".
function linhaSerie(x, hist, resist, atual = false) {
  const r = !resist && x.estado === 'feita' && x.qualidade >= 1 && !x.aquecimento ? epley(x.carga_kg, x.reps) : null;
  const pr = !resist && x.estado === 'feita' && rs.recordeDaSerie(x, hist);
  const feito = resist ? [x.duracao_seg ? tempo(x.duracao_seg) : null, x.distancia_m ? `${num(x.distancia_m / 1000, 2)} km` : null, x.fc_media ? `${x.fc_media} bpm` : null, x.rpe ? `RPE ${num(x.rpe)}` : null].filter(Boolean).join(' · ') : textoSerie(x);
  const texto = atual ? 'agora' : x.estado === 'saltada' ? 'saltada' : x.estado === 'pendente' ? textoPlano(x) || 'por fazer' : feito;
  const marcas = [x.aquecimento && 'aquec.', x.estado === 'feita' && x.qualidade === 0 && 'técnica 0', x.dor && `dor${x.dor_local ? `: ${x.dor_local}` : ''}`, x.notas && 'nota'].filter(Boolean).join(' · ');
  return html`<button class="vt-serie ${x.estado} ${atual ? 'atual' : ''}" data-acao="linha-serie" data-serie="${x.id}" aria-label="Série ${x.n}: ${texto}. Opções">
    <span class="n">${x.estado === 'feita' ? icone('visto') : x.n}</span>
    <span class="t">${texto}${marcas ? html` <small>${marcas}</small>` : ''}</span>
    ${pr ? html`<span class="vt-pr">PR</span>` : ''}${r ? html`<small class="rm">1RM ${num(r.valor)}</small>` : ''}</button>`;
}

function ajuste(rotulo, campoNome, valor, im = 'decimal') {
  return html`<div class="vt-ajuste">
    <span>${rotulo}</span>
    <button type="button" data-acao="menos" data-campo="${campoNome}" aria-label="Menos ${rotulo}">−</button>
    <input data-campo="${campoNome}" value="${valor == null ? '' : String(valor).replace('.', ',')}" inputmode="${im}" aria-label="${rotulo}">
    <button type="button" data-acao="mais-um" data-campo="${campoNome}" aria-label="Mais ${rotulo}">+</button>
  </div>`;
}

// Campos da série que se editam noutra folha (dor, nota, aquecimento): guardados em inputs escondidos.
const escondidos = (x) => html`<input type="hidden" data-campo="dor" value="${x.dor ? 1 : 0}"><input type="hidden" data-campo="dor_local" value="${x.dor_local ?? ''}">
  <input type="hidden" data-campo="notas" value="${x.notas ?? ''}"><input type="hidden" data-campo="aquecimento" value="${x.aquecimento ? 1 : 0}">`;

function editorSerie(e, x, hist, resist) {
  const estado = [x.aquecimento && 'Aquecimento', x.dor && `Dor${x.dor_local ? `: ${x.dor_local}` : ''}`, x.notas && 'Nota', ...x.etiquetas].filter(Boolean);
  const cab = html`<div class="vt-serie-cab"><strong>${resist ? 'Registo' : `Série ${x.n} de ${e.series.length}`}</strong>${estado.map((t) => html`<span class="vt-marca">${t}</span>`)}</div>`;
  if (resist)
    return html`<div class="serie-editor vt-editor" data-serie="${x.id}">${cab}
      ${x.plan_texto ? html`<p class="vt-nota">Plano: ${x.plan_texto}</p>` : ''}
      <div class="grelha-2">
        ${campo(`dur_${x.id}`, 'Duração (m:ss)', { valor: x.duracao_seg ? tempo(x.duracao_seg) : '', attrs: `data-campo="duracao" inputmode="numeric"` })}
        ${campo(`dist_${x.id}`, 'Distância (km)', { tipo: 'number', valor: x.distancia_m ? x.distancia_m / 1000 : '', attrs: 'data-campo="distancia"' })}
        ${campo(`fc_${x.id}`, 'FC média (bpm)', { tipo: 'number', valor: x.fc_media, attrs: 'data-campo="fc_media"' })}
      </div>
      ${ajuste('RPE', 'rpe', x.rpe)}${escondidos(x)}</div>`;

  const { ultima, melhor } = hist;
  const pc = ehPC(x);
  const comCarga = !pc || x.carga_extra_kg != null; // peso corporal: a carga só existe se for aberta à mão
  const maxReps = pc && hist.registos?.length ? Math.max(...hist.registos.map((y) => y.reps)) : null;
  const refs = html`<dl class="vt-refs">
        <div><dt>Plano</dt><dd>${textoPlano(x) || '—'}${x.plan_rir != null ? html` <small>RIR ${x.plan_rir}</small>` : ''}</dd></div>
        <div><dt>Última sessão${ultima ? ` · ${data(ultima.data).slice(0, 5)}` : ''}</dt><dd>${ultima ? ultima.series.map((y) => html`<span>${cargaReps(y)}</span>`) : '—'}</dd></div>
        <div><dt>${pc ? 'Melhor' : 'Melhor 1RM est.'}</dt><dd>${[maxReps && `${maxReps} reps`, melhor && `${pc ? '1RM ' : ''}${num(melhor.valor)} kg`].filter(Boolean).map((t) => html`<span>${t}</span>`)}${maxReps || melhor ? '' : '—'}</dd></div>
        <div class="e1rm" id="e1rm">${raw(textoE1rm(x))}</div>
      </dl>`;
  return html`<div class="serie-editor vt-editor" data-serie="${x.id}" ${pc ? raw(`data-pct="${+x.peso_corporal_pct}" data-peso="${x.peso_corporal_kg == null ? '' : +x.peso_corporal_kg}"`) : ''}>${cab}
    ${pc ? html`<div class="vt-pc">
      ${x.peso_corporal_kg != null
        ? html`<div class="vt-peso"><span><small>Peso corporal</small>${textoPeso(x.peso_corporal_kg, x.peso_corporal_pct)}</span><button type="button" class="vt-liga" data-acao="peso">Atualizar</button></div>`
        : html`<div class="vt-peso falta"><span>Sem peso registado</span><button type="button" class="vt-liga" data-acao="peso">Registar peso</button></div>`}
      ${comCarga ? html`<p class="vt-total" id="total" aria-live="polite">${textoTotalPC(x)}</p>
        <div class="vt-carga"><div id="roleta"></div><input type="hidden" data-campo="carga_extra_kg" value="${x.carga_extra_kg}">${refs}</div>
        <button type="button" class="vt-abrir-carga" data-acao="tirar-carga">Remover carga (só repetições)</button>`
      : html`${refs}<button type="button" class="vt-abrir-carga" data-acao="abrir-carga" aria-label="Acrescentar carga extra ou assistência">${icone('acrescentar')} Carga</button>`}
    </div>` : html`<div class="vt-carga">
      <div id="roleta"></div>
      <input type="hidden" data-campo="carga_kg" value="${x.carga_kg ?? ''}">
      ${refs}
    </div>`}
    <div class="vt-campos">
      ${ajuste('Reps', 'reps', x.reps, 'numeric')}
      ${ajuste('RPE', 'rpe', x.rpe)}
      ${ajuste('RIR', 'rir', x.rir, 'numeric')}
      <div class="vt-passo" role="group" aria-label="Qualidade técnica"><span>Técnica</span>
        <div class="vt-seg segmentado">${[[0, 'Falha'], [1, 'Aceitável'], [2, 'Boa']].map(([q, t]) => html`<button type="button" class="${x.qualidade === q ? 'ativo' : ''}" aria-pressed="${x.qualidade === q ? 'true' : 'false'}" data-acao="qualidade" data-v="${q}">${t}</button>`)}</div></div>
    </div>${escondidos(x)}</div>`;
}

// "72,3 kg + 10 kg = 82,3 kg"; a 0, explica o que fazer; sem peso registado, só a diferença.
const textoTotalPC = (x) =>
  !x.carga_extra_kg ? '+ colete · − banda'
    : x.peso_corporal_kg == null ? `Peso corporal ${x.carga_extra_kg > 0 ? '+' : '−'} ${numCarga(Math.abs(x.carga_extra_kg))} kg`
    : textoTotal(x.peso_corporal_kg, x.peso_corporal_pct, x.carga_extra_kg);

// Roleta da carga: 0 = sem carga. Só grava quando pára (onMudar).
// Peso corporal: escolhe-se a diferença (+ carga extra, − assistência) e o total aparece por cima.
function montarRoleta(el, cfg, editar) {
  roleta = null;
  const alvo = el.querySelector('#roleta');
  if (!alvo) return;
  if (ehPC(editar)) {
    const campoExtra = el.querySelector('input[data-campo="carga_extra_kg"]');
    const base = baseCorporal(editar.peso_corporal_kg, editar.peso_corporal_pct);
    roleta = criarRoleta(alvo, {
      valor: editar.carga_extra_kg, vazio: 0, min: -Math.floor(((base ?? 150) - 0.01) / 5) * 5, max: Math.min(200, cfg.roleta_max), passo: cfg.passo_roleta_kg, vibrar: cfg.vibrar_roleta,
      rotulo: 'Carga extra (+) ou assistência (−) em kg', unidade: 'kg', formatar: comSinal, sinal: true,
      onMudar(v) {
        campoExtra.value = String(v || 0);
        campoExtra.dispatchEvent(new Event('input', { bubbles: true }));
      },
    });
    return;
  }
  const campoCarga = el.querySelector('input[data-campo="carga_kg"]');
  roleta = criarRoleta(alvo, {
    valor: editar.carga_kg, min: cfg.roleta_min, max: cfg.roleta_max, passo: cfg.passo_roleta_kg, vibrar: cfg.vibrar_roleta,
    rotulo: 'Carga em kg', unidade: 'kg', textoZero: 'sem carga',
    onMudar(v) {
      campoCarga.value = v ? String(v) : '';
      campoCarga.dispatchEvent(new Event('input', { bubbles: true })); // segue o caminho normal: 1RM + gravação automática
    },
  });
}

// Devolve HTML (só números formatados e texto fixo — sem dados do utilizador).
function textoE1rm(x) {
  const r = x.qualidade >= 1 && !x.aquecimento ? epley(x.carga_kg, x.reps) : null;
  const pr = rs.recordeDaSerie(x, histAtual) ? ' <span class="tag tag-pr">PR</span>' : '';
  return `${r ? `1RM est.: <strong>${num(r.valor)} kg</strong>${r.baixaFiabilidade ? ' <small>(&gt;10 reps, baixa fiabilidade)</small>' : ''}` : ''}${pr}`;
}

function blocoReavaliacao(s) {
  return html`<div class="cartao">
    <h2>Reavaliação</h2>
    ${s.avaliacao_id
      ? html`<div class="caixa caixa-ok">✓ Ficha de testes registada. <a href="#/avaliacao/${s.avaliacao_id}">Ver resultados</a></div>
        <p class="ajuda">Podes terminar o treino. A reavaliação não desconta do pacote.</p>`
      : html`<p>Abre a ficha de testes (com a mesma bateria, variantes e valores anteriores como referência).</p>
        <a class="btn btn-grande" href="#/cliente/${s.cliente_id}/avaliacao/nova?tipo=reavaliacao&sessao=${s.id}">Abrir ficha de testes</a>`}
  </div>`;
}

// ---------------------------------------------------------------- Eventos
function lerSerieDoEditor(ed) {
  // Só inputs: os botões −/+ também têm data-campo. A carga vem do input escondido que a roleta atualiza ao parar.
  const v = (c) => ed.querySelector(`input[data-campo="${c}"]`)?.value;
  const q = ed.querySelector('.segmentado .ativo');
  const extra = v('carga_extra_kg'); // só existe se a carga estiver aberta (peso corporal)
  const pct = ed.dataset.pct ? +ed.dataset.pct : null;
  const peso = ed.dataset.peso ? +ed.dataset.peso : null;
  return {
    ...(extra !== undefined ? { carga_extra_kg: lerNum(extra) ?? 0, base: baseCorporal(peso, pct) } : {}),
    ...(pct != null ? { peso_corporal_pct: pct, peso_corporal_kg: peso } : {}),
    carga_kg: lerNum(v('carga_kg')), reps: lerNum(v('reps')), rpe: lerNum(v('rpe')), rir: lerNum(v('rir')),
    qualidade: q ? +q.dataset.v : 2,
    aquecimento: +v('aquecimento') || 0,
    dor: +v('dor') || 0,
    dor_local: v('dor_local')?.trim() || null, notas: v('notas')?.trim() || null,
    duracao_txt: v('duracao'), distancia_km: lerNum(v('distancia')), fc_media: lerNum(v('fc_media')),
  };
}

let guardarAtraso = null;
function ligarEventosVivo(el, s, render) {
  const cfg = cfgTreino();
  const editor = () => el.querySelector('.serie-editor');
  const serieId = () => +editor()?.dataset.serie;
  const ex = (id) => s.exercicios.find((e) => e.id === +id);

  // Gravação automática dos campos da série enquanto se edita (antes de concluir).
  const agendarGravacao = () => {
    clearTimeout(guardarAtraso);
    const ed = editor();
    if (!ed) return;
    guardarAtraso = setTimeout(() => {
      const d = lerSerieDoEditor(ed);
      const resist = !!ed.querySelector('[data-campo="duracao"]');
      const r = validarSerie(d, resist);
      if (r.ok) rs.atualizarSerie(+ed.dataset.serie, r.campos);
    }, 350);
  };
  // Grava já o que está no ecrã (antes de abrir uma folha ou de redesenhar).
  const guardarJa = () => {
    roleta?.fixar();
    clearTimeout(guardarAtraso);
    const ed = editor();
    if (!ed) return;
    const r = validarSerie(lerSerieDoEditor(ed), !!ed.querySelector('[data-campo="duracao"]'));
    if (r.ok) rs.atualizarSerie(+ed.dataset.serie, r.campos);
  };
  const aoTopo = () => { document.getElementById('rolar').scrollTop = 0; };
  const atualizarE1rm = () => {
    const ed = editor();
    const alvo = ed?.querySelector('#e1rm');
    if (!alvo) return;
    const d = lerSerieDoEditor(ed);
    if (ehPC(d)) d.carga_kg = cargaTotal(d.peso_corporal_kg, d.peso_corporal_pct, d.carga_extra_kg);
    alvo.innerHTML = textoE1rm(d);
    const total = ed.querySelector('#total');
    if (total) total.textContent = textoTotalPC(d);
  };

  el.oninput = (ev) => {
    if (ev.target.closest('.serie-editor')) { atualizarE1rm(); agendarGravacao(); }
  };

  // Elimina a série (grava logo), pára o descanso que ela tenha iniciado e oferece "Anular".
  const aplicarEliminacao = async (e, id, tambemPlano, oferecerPlano = false) => {
    const copia = rs.eliminarSerie(id);
    if (!copia) return;
    let doPlano = !!(tambemPlano && rs.ajustarSeriesPlano(e.id, -1));
    if (descanso()?.serieId === id) gravarDescanso(null);
    render();
    const acoes = [{
      texto: 'Anular',
      fn: () => {
        try {
          rs.anularEliminacao(copia);
          if (doPlano) rs.ajustarSeriesPlano(e.id, +1);
          ui.sexAtual = e.id;
          render();
        } catch {
          aviso('Já não é possível anular (o exercício foi removido).', 'erro');
        }
      },
    }];
    if (oferecerPlano && !doPlano)
      acoes.push({ texto: 'Também do plano', fn: () => { doPlano = rs.ajustarSeriesPlano(e.id, -1); aviso(doPlano ? 'Removida também do plano.' : 'O plano já tem só 1 série.', 'info'); } });
    aviso(`Série ${copia.serie.n} eliminada${doPlano ? ' (também do plano)' : ''}`, 'info', { acoes });
    if (rs.seriesDoExercicio(e.id) === 0 &&
      (await confirmar(`${e.nome} ficou sem séries. Remover o exercício desta sessão?`, { textoOk: 'Remover', perigo: false }))) {
      rs.apagarExercicioSessao(e.id);
      ui.sexAtual = null;
      render();
    }
  };
  el.onchange = (ev) => {
    const t = ev.target;
    if (t.dataset.notaEx) rs.notaExercicio(+t.dataset.notaEx, t.value.trim());
  };
  const lista = el.querySelector('.vt-lista');
  if (lista) lista.ontoggle = () => { if (!ecraLargo()) ui.listaAberta = lista.open; };

  // As folhas ("Mais", linha da série, opções do treino) usam as mesmas ações dos botões do ecrã.
  const acaoDe = (acao, dados = {}) => () => agir({ dataset: { acao, ...dados } });

  function folhaMais(sexId) {
    const s2 = rs.obterSessao(s.id);
    const e = s2.exercicios.find((y) => y.id === sexId);
    const i = s2.exercicios.indexOf(e);
    const seg = s2.exercicios[i + 1];
    const x = e.series.find((y) => y.estado === 'pendente');
    const resist = e.tipo_registo === 'resistencia';
    const ant = x && !resist && e.series.filter((y) => y.n < x.n && y.estado === 'feita').pop();
    const ligado = seg && e.grupo_id != null && seg.grupo_id === e.grupo_id;
    const dx = x && { serie: x.id }, de = { sex: e.id };
    folhaAcoes(e.nome, [
      { titulo: x && (resist ? 'Este registo' : `Série ${x.n}`), itens: x ? [
        !resist && { texto: 'Série de aquecimento', detalhe: 'Não conta para volume, recordes nem 1RM', icone: 'aquecer', ligado: !!x.aquecimento, fn: acaoDe('aquecimento', dx) },
        { texto: 'Dor, nota e etiquetas', detalhe: [x.dor && 'dor', x.notas && 'nota', ...x.etiquetas].filter(Boolean).join(' · '), icone: 'nota', fn: acaoDe('detalhe-serie', dx) },
        ant && { texto: 'Copiar série anterior', detalhe: textoSerie(ant), icone: 'copiar', fn: acaoDe('copiar', dx) },
        { texto: 'Saltar série', icone: 'saltar', fn: acaoDe('saltar-serie') },
        { texto: 'Eliminar série', icone: 'lixo', perigo: true, fn: acaoDe('eliminar', dx) },
      ] : [] },
      { titulo: 'Exercício', itens: [
        { texto: 'Série extra', icone: 'acrescentar', fn: acaoDe('add-serie', de) },
        { texto: 'Nota e etiquetas do exercício', detalhe: [e.notas && 'nota', ...e.etiquetas].filter(Boolean).join(' · '), icone: 'nota', fn: acaoDe('detalhe-ex', de) },
        { texto: 'Substituir exercício', icone: 'trocar', fn: acaoDe('substituir', de) },
        seg && !ligado && { texto: 'Criar supersérie', detalhe: `com ${seg.nome}`, icone: 'ligar', fn: acaoDe('ligar', de) },
        e.grupo_id != null && { texto: 'Descansos da supersérie', detalhe: 'ou desligar', icone: 'ligar', fn: acaoDe('grupo-cfg', de) },
        i > 0 && { texto: 'Mover para cima', icone: 'subir', fn: acaoDe('mover', { ...de, dir: -1 }) },
        seg && { texto: 'Mover para baixo', icone: 'descer', fn: acaoDe('mover', { ...de, dir: 1 }) },
        e.estado === 'pendente' && { texto: 'Saltar exercício', icone: 'saltar', fn: acaoDe('saltar-ex', de) },
        !e.plano_exercicio_id && { texto: 'Remover exercício', icone: 'lixo', perigo: true, fn: acaoDe('remover-ex', de) },
      ] },
    ]);
  }
  function folhaTreino() {
    const s2 = rs.obterSessao(s.id);
    folhaAcoes(s.cliente_nome, [
      { itens: [
        s.tipo !== 'reavaliacao' && { texto: 'Acrescentar exercício', icone: 'acrescentar', fn: acaoDe('add-ex') },
        { texto: 'Notas e etiquetas da sessão', detalhe: [s2.notas && 'nota', ...s2.etiquetas].filter(Boolean).join(' · ') || 'Privadas', icone: 'nota', fn: acaoDe('detalhe-treino') },
        !checkinSemana(s.cliente_id) && { texto: 'Check-in da semana', detalhe: '30 segundos', icone: 'visto', fn: acaoDe('checkin') },
        { texto: 'Mostrar ao cliente', detalhe: 'Voltar ao treino pede o PIN', icone: 'cliente', fn: acaoDe('mostrar-cliente') },
        { texto: 'Duração prevista', detalhe: `${rs.duracaoPrevista(s2)} min${rs.cfgFim().ativo ? ` · termina sozinho às ${rs.agoraLocal(new Date(rs.limiteMs(s2))).slice(11, 16)}` : ''}`, icone: 'descanso', fn: acaoDe('duracao') },
        { texto: s2.pausado_desde ? 'Retomar o tempo' : 'Pausar o tempo', icone: s2.pausado_desde ? 'iniciar' : 'pausa', fn: acaoDe('pausa') },
      ] },
      { itens: [
        { texto: 'Terminar treino', icone: 'terminar', fn: acaoDe('terminar') },
        { texto: 'Cancelar treino', detalhe: 'Apaga o que foi registado', icone: 'lixo', perigo: true, fn: acaoDe('cancelar-treino') },
      ] },
    ]);
  }
  // Nota + etiquetas (e dor, nas séries). As etiquetas gravam ao tocar; o resto ao guardar.
  function folhaDetalhe(titulo, { nota, onGuardar, etiquetas, ids = {}, serie = null }) {
    const d = dialogo(titulo, html`
      ${serie ? html`${campo('dor', 'Dor nesta série', { tipo: 'checkbox', valor: serie.dor, classe: 'campo-interruptor' })}
        <div id="w-dor">${campo('dor_local', 'Onde dói?', { valor: serie.dor_local ?? '' })}</div>` : ''}
      ${campo('nota', 'Nota (privada)', { tipo: 'textarea', valor: nota ?? '' })}
      ${chips(etiquetas, 'detalhe', ids)}`, {
      onSubmit(form) { onGuardar(form); render(); },
      onFechar: () => render(),
    });
    const f = d.querySelector('form');
    if (serie) { const sync = () => (d.querySelector('#w-dor').hidden = !f.dor.checked); f.dor.onchange = sync; sync(); }
    d.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-acao="etiqueta"]');
      if (b) b.classList.toggle('ativo', rs.alternarEtiqueta(s.id, b.dataset.etiqueta, { sexId: ids.sex ?? null, serieId: ids.serie ?? null }));
    });
  }

  el.onclick = (ev) => {
    desbloquearAudio();
    const b = ev.target.closest('[data-acao]');
    if (b) agir(b);
  };
  // Ações que mudam de ecrã ou redesenham: primeiro grava-se o que está a ser editado.
  const GRAVAR_ANTES = ['peso', 'abrir-carga', 'tirar-carga', 'mais', 'menu-treino', 'linha-serie', 'selecionar', 'pausa', 'terminar', 'add-ex', 'add-serie', 'grupo-cfg'];
  async function agir(b) {
    const acao = b.dataset.acao;
    const ed = editor();
    if (GRAVAR_ANTES.includes(acao)) guardarJa();

    switch (acao) {
      // Peso corporal: atualizar o peso; abrir ou tirar a carga (extra/assistência) desta série.
      case 'peso':
        return dialogoPeso(s.cliente_id, { dia: s.data, onGuardado: render });
      case 'abrir-carga':
      case 'tirar-carga':
        rs.atualizarSerie(serieId(), { carga_extra_kg: acao === 'abrir-carga' ? 0 : null });
        return render();
      case 'mais':
        return folhaMais(+b.dataset.sex);
      case 'menu-treino':
        return folhaTreino();
      case 'duracao':
        return void dialogo('Duração prevista', html`${campo('min', 'Minutos', { tipo: 'number', valor: rs.duracaoPrevista(rs.obterSessao(s.id)), ajuda: 'O treino termina sozinho quando passar esta duração mais o tempo extra (Definições).' })}`, {
          onSubmit(form) {
            const v = new Validador();
            const min = v.numero('min', form.min.value, { min: 5, max: 360, inteiro: true, obrigatorio: true, nome: 'Duração', unidade: 'min' });
            if (!v.ok) return mostrarErros(form, v.erros), false;
            rs.definirDuracaoPrevista(s.id, min);
            aviso('Duração prevista atualizada.');
          },
        });
      case 'desc-abrir': {
        const c = el.querySelector('#desc-controlos');
        c.hidden = !c.hidden;
        el.querySelector('#descanso').setAttribute('aria-expanded', String(!c.hidden));
        return;
      }
      case 'linha-serie': {
        const id = +b.dataset.serie;
        const x = rs.obterSessao(s.id).exercicios.flatMap((e) => e.series).find((y) => y.id === id);
        return void folhaAcoes(`Série ${x.n}`, [{ itens: [
          x.estado !== 'pendente' && { texto: x.estado === 'feita' ? 'Editar série' : 'Retomar série', detalhe: x.estado === 'feita' ? textoSerie(x) : '', icone: 'editar', fn: acaoDe('reabrir', { serie: id }) },
          { texto: 'Dor, nota e etiquetas', detalhe: [x.dor && `dor${x.dor_local ? `: ${x.dor_local}` : ''}`, x.notas, ...x.etiquetas].filter(Boolean).join(' · '), icone: 'nota', fn: acaoDe('detalhe-serie', { serie: id }) },
          { texto: 'Eliminar série', icone: 'lixo', perigo: true, fn: acaoDe('eliminar', { serie: id }) },
        ] }]);
      }
      case 'detalhe-serie': {
        const id = +b.dataset.serie;
        const e = rs.obterSessao(s.id).exercicios.find((y) => y.series.some((z) => z.id === id));
        const x = e.series.find((y) => y.id === id);
        return folhaDetalhe(`${e.nome} · série ${x.n}`, {
          nota: x.notas, etiquetas: x.etiquetas, ids: { sex: e.id, serie: id }, serie: x,
          onGuardar: (f) => rs.atualizarSerie(id, { dor: f.dor.checked ? 1 : 0, dor_local: f.dor.checked ? f.dor_local.value.trim() || null : null, notas: f.nota.value.trim() || null }),
        });
      }
      case 'detalhe-ex': {
        const e = rs.obterSessao(s.id).exercicios.find((y) => y.id === +b.dataset.sex);
        return folhaDetalhe(e.nome, { nota: e.notas, etiquetas: e.etiquetas, ids: { sex: e.id }, onGuardar: (f) => rs.notaExercicio(e.id, f.nota.value.trim()) });
      }
      case 'detalhe-treino': {
        const s2 = rs.obterSessao(s.id);
        return folhaDetalhe('Notas da sessão', { nota: s2.notas, etiquetas: s2.etiquetas, onGuardar: (f) => rs.atualizarSessao(s.id, { notas: f.nota.value.trim() || null }) });
      }
      case 'pausa':
        s.pausado_desde ? rs.retomarSessao(s.id) : rs.pausarSessao(s.id);
        return render();
      case 'terminar':
        return dialogoTerminar(rs.obterSessao(s.id));
      case 'checkin':
        return dialogoCheckin(obterCliente(s.cliente_id), render);
      case 'mostrar-cliente': {
        // Abre o modo cliente no exercício atual; o treino continua em curso (o tempo conta).
        const exAtual = s.exercicios.find((e) => e.id === ui.sexAtual);
        return entrarModoCliente(s.cliente_id, `#/sessao/${s.id}`, `?vista=forca${exAtual ? `&ex=${exAtual.exercicio_id}` : ''}`);
      }
      case 'cancelar-treino':
        if (!(await confirmar(`Cancelar este treino? O que foi registado é apagado e não desconta do pacote.${s.agendada_para ? ' A marcação volta à agenda.' : ''}`, { textoOk: 'Cancelar treino' }))) return;
        gravarDescanso(null);
        aviso(rs.cancelarTreinoEmCurso(s.id) === 'reagendada' ? 'Treino cancelado — a marcação voltou à agenda.' : 'Treino cancelado.');
        return ir(`/cliente/${s.cliente_id}?tab=sessoes`);
      case 'selecionar':
        ui.sexAtual = +b.dataset.sex;
        ui.listaAberta = false;
        render();
        return aoTopo();
      case 'mover':
        rs.moverExercicioSessao(+b.dataset.sex, +b.dataset.dir);
        return render();
      case 'menos':
      case 'mais-um': {
        const input = ed.querySelector(`input[data-campo="${b.dataset.campo}"]`);
        const c = b.dataset.campo;
        const passo = c === 'rpe' ? 0.5 : 1;
        let v = lerNum(input.value);
        if (v == null || isNaN(v)) v = { rpe: 7, rir: 2, reps: 0 }[c];
        else v += acao === 'mais-um' ? passo : -passo;
        const lim = { reps: [0, 100], rpe: [1, 10], rir: [0, 10] }[c];
        v = Math.min(lim[1], Math.max(lim[0], Math.round(v * 100) / 100));
        input.value = String(v).replace('.', ',');
        atualizarE1rm();
        agendarGravacao();
        return;
      }
      case 'qualidade':
        b.parentElement.querySelectorAll('button').forEach((x) => { x.classList.toggle('ativo', x === b); x.setAttribute('aria-pressed', String(x === b)); });
        atualizarE1rm();
        agendarGravacao();
        return;
      case 'aquecimento': {
        const x = rs.obterSessao(s.id).exercicios.flatMap((e) => e.series).find((y) => y.id === +b.dataset.serie);
        rs.atualizarSerie(x.id, { aquecimento: x.aquecimento ? 0 : 1 });
        return render();
      }
      case 'copiar': {
        const id = +b.dataset.serie;
        const e = s.exercicios.find((x) => x.series.some((y) => y.id === id));
        const n = e.series.find((y) => y.id === id).n;
        const ant = e.series.filter((y) => y.n < n && y.estado === 'feita').pop();
        if (ant) rs.atualizarSerie(id, { carga_kg: ant.carga_kg, carga_extra_kg: extraDe(ant) || null, reps: ant.reps, rpe: ant.rpe, rir: ant.rir, qualidade: ant.qualidade });
        return render();
      }
      case 'concluir': {
        roleta?.fixar(); // se ainda estiver a rolar, vale o que está ao centro
        clearTimeout(guardarAtraso);
        const resist = !!ed.querySelector('[data-campo="duracao"]');
        const r = validarSerie(lerSerieDoEditor(ed), resist);
        if (!r.ok) return aviso(r.erro, 'erro');
        const id = serieId();
        const e = s.exercicios.find((x) => x.series.some((y) => y.id === id));
        const serie = e.series.find((y) => y.id === id);
        rs.concluirSerie(id, r.campos);
        if (!resist) rs.passarCargaSeguinte(id);
        const prox = seguinteDepois(s, e, id);
        // Descanso (exceto depois da última série do treino): numa supersérie, a meio da ronda usa o
        // descanso entre exercícios (por defeito nenhum) e no fim da ronda o descanso da ronda;
        // fora de grupo, o do plano ou o valor por defeito.
        if (prox.ex && !resist) {
          iniciarDescanso(prox.membros
            ? descansoGrupo(prox.membros, e, prox.volta, serie.plan_descanso_seg, cfg.descanso_padrao_seg)
            : serie.plan_descanso_seg || cfg.descanso_padrao_seg, id);
        }
        if (prox.ex) ui.sexAtual = prox.ex.id;
        render();
        return aoTopo();
      }
      case 'saltar-serie': {
        // Saltar também avança na supersérie (sem descanso).
        clearTimeout(guardarAtraso);
        const id = serieId();
        const e = s.exercicios.find((x) => x.series.some((y) => y.id === id));
        rs.saltarSerie(id);
        const prox = seguinteDepois(s, e, id);
        if (prox.ex) ui.sexAtual = prox.ex.id;
        render();
        return aoTopo();
      }
      case 'ligar': {
        const e = ex(b.dataset.sex);
        const seg = s.exercicios[s.exercicios.indexOf(e) + 1];
        const contra = [e, seg].map((x) => ({ nome: x.nome, ci: verificarContraindicacao(s.cliente_id, x.exercicio_id) }))
          .filter((x) => x.ci.contraindicado).map((x) => ({ nome: x.nome, nivel: x.ci.nivel }));
        if (!(await confirmarLigacao(contra))) return;
        rs.ligarExercicioAoSeguinte(e.id);
        aviso(`${e.nome} + ${seg.nome} em supersérie: alternam série a série.`);
        return render();
      }
      case 'grupo-cfg': {
        const e = ex(b.dataset.sex);
        const membros = membrosGrupo(s.exercicios, e.grupo_id);
        // "Desligar" separa o exercício atual do seguinte (ou, se for o último, do anterior).
        const k = membros.indexOf(e);
        const par = k < membros.length - 1 ? [e, membros[k + 1]] : [membros[k - 1], e];
        return dialogoDescansosGrupo({
          membros, entre: par,
          onGuardar: (intra, ronda) => { rs.descansosGrupoSessao(s.id, e.grupo_id, intra, ronda); render(); },
          onDesligar: () => { rs.desligarExercicioDoSeguinte(par[0].id); aviso(`${par[0].nome} e ${par[1].nome} já não estão ligados.`); render(); },
        });
      }
      case 'eliminar': {
        clearTimeout(guardarAtraso);
        const id = +b.dataset.serie;
        const e = s.exercicios.find((x) => x.series.some((y) => y.id === id));
        const serie = e.series.find((y) => y.id === id);
        const temPlano = !!(e.plano_exercicio_id && s.semana && e.tipo_registo !== 'resistencia');
        // Série com dados registados (concluída) → pede confirmação; senão elimina logo, com "Anular".
        if (serie.estado === 'feita') {
          dialogo('Eliminar série', html`<p>Eliminar a série ${serie.n} de <strong>${e.nome}</strong> (${textoSerie(serie)})? Deixa de contar para volume, 1RM e recordes.</p>
            ${temPlano ? campo('plano', 'Remover também do plano (semana ' + s.semana + ')', { tipo: 'checkbox' }) : ''}`, {
            textoOk: 'Eliminar', perigo: true,
            onSubmit(form) { aplicarEliminacao(e, id, temPlano && form.plano?.checked); },
          });
          return;
        }
        return aplicarEliminacao(e, id, false, temPlano);
      }
      case 'reabrir':
        rs.reabrirSerie(+b.dataset.serie);
        ui.sexAtual = s.exercicios.find((x) => x.series.some((y) => y.id === +b.dataset.serie))?.id ?? ui.sexAtual;
        render();
        return aoTopo();
      case 'add-serie':
        rs.adicionarSerie(+b.dataset.sex);
        return render();
      case 'saltar-ex':
        rs.saltarExercicio(+b.dataset.sex);
        ui.sexAtual = s.exercicios.find((x) => x.id !== +b.dataset.sex && x.estado === 'pendente')?.id ?? null;
        return render();
      case 'remover-ex':
        if (!(await confirmar(`Remover ${ex(b.dataset.sex).nome} desta sessão?`, { textoOk: 'Remover' }))) return;
        rs.apagarExercicioSessao(+b.dataset.sex);
        ui.sexAtual = null;
        return render();
      case 'substituir':
        return dialogoEscolherExercicio({
          titulo: `Substituir ${ex(b.dataset.sex).nome}`, clienteId: s.cliente_id, textoOk: 'Substituir', excluir: [ex(b.dataset.sex).exercicio_id],
          onEscolher: (novo) => { rs.substituirExercicio(+b.dataset.sex, novo.id); aviso(`Substituído por ${novo.nome}.`); render(); },
        });
      case 'add-ex':
        return dialogoEscolherExercicio({
          titulo: 'Acrescentar exercício', clienteId: s.cliente_id, textoOk: 'Acrescentar',
          onEscolher: (novo) => { ui.sexAtual = rs.adicionarExercicioSessao(s.id, novo.id); render(); },
        });
      case 'etiqueta': {
        const ativo = rs.alternarEtiqueta(s.id, b.dataset.etiqueta, { sexId: b.dataset.sex ? +b.dataset.sex : null, serieId: b.dataset.serie ? +b.dataset.serie : null });
        b.classList.toggle('ativo', ativo);
        return;
      }
      // Descanso
      case 'desc-menos':
      case 'desc-mais': {
        const d = descanso();
        if (!d) return;
        const delta = (acao === 'desc-mais' ? 15 : -15) * 1000;
        gravarDescanso(d.fim ? { ...d, fim: d.fim + delta, avisado: false } : { ...d, restantePausa: Math.max(0, d.restantePausa + delta / 1000) });
        return tick();
      }
      case 'desc-pausa': {
        const d = descanso();
        if (!d) return;
        gravarDescanso(d.fim ? { ...d, fim: null, restantePausa: Math.max(0, Math.ceil((d.fim - Date.now()) / 1000)) } : { ...d, fim: Date.now() + d.restantePausa * 1000 });
        return tick();
      }
      case 'desc-saltar':
        gravarDescanso(null);
        return tick();
    }
  }
}

const avisoSemPeso = (res) => (res.semPeso ? html`<div class="caixa caixa-aviso">${res.semPeso} série(s) de peso corporal sem o peso do cliente: contam as repetições, mas não o volume em kg.</div>` : '');

// ---------------------------------------------------------------- Terminar
function dialogoTerminar(s) {
  const res = rs.resumoSessao(s);
  const { pacote, todosEsgotados } = pacoteParaData(s.cliente_id, s.data, s.id);
  const reav = s.tipo === 'reavaliacao';
  const pendentes = res.total - res.feitas - s.exercicios.reduce((n, e) => n + e.series.filter((x) => x.estado === 'saltada').length, 0);
  const avisoPacote = reav
    ? 'Reavaliação: não desconta do pacote.'
    : pacote
      ? `Pacote "${pacote.nome}": ${pacote.restantes} sessão(ões) disponíveis → ficam ${pacote.restantes - 1}.`
      : todosEsgotados ? '⚠ O pacote está esgotado — a sessão fica registada SEM descontar. Renova o pacote.' : '⚠ Sem pacote válido para hoje — a sessão fica registada SEM descontar.';

  const dlg = dialogo(
    'Terminar treino',
    html`<div class="resumo-fim">
      <div class="kpis">
        <div class="kpi"><span>${tempo(res.duracao)}</span>duração</div>
        <div class="kpi"><span>${res.feitas}/${res.total}</span>séries feitas</div>
        <div class="kpi"><span>${num(res.volume, 0)}</span>volume (kg)</div>
      </div>
      <p>RPE médio das séries: <strong>${res.rpeMedio != null ? num(res.rpeMedio) : '—'}</strong></p>
      ${res.prs.length ? html`<div class="caixa caixa-ok"><strong>🏆 Recordes</strong><ul>${res.prs.map((p) => html`<li>${textoPR(p)}${p.tipo === 'rm' ? ` de 1RM est. (${textoSerieCurto(p)})` : ''} — antes ${prAntes(p)}</li>`)}</ul></div>` : ''}
      ${avisoSemPeso(res)}
      ${pendentes > 0 ? html`<div class="caixa caixa-aviso">${pendentes} série(s) por fazer ficam marcadas como saltadas.</div>` : ''}
      ${res.notas.length ? html`<h4>Notas</h4><ul class="ajuda">${res.notas.map((n) => html`<li><strong>${n.onde}:</strong> ${n.texto}</li>`)}</ul>` : ''}
      <hr>
      ${campo('desconta_pacote', 'Descontar do pacote', { tipo: 'checkbox', valor: !reav && !!pacote && s.desconta_pacote, attrs: !reav && pacote ? '' : 'disabled' })}
      <p class="ajuda">${avisoPacote}</p>
      <div class="grelha-2">
        ${campo('rpe_sessao', 'RPE da sessão (1–10)', { tipo: 'number', valor: s.rpe_sessao ?? '', ajuda: 'Para a carga interna (RPE × duração).' })}
        ${campo('dor', 'Dor geral (0–10)', { tipo: 'number', valor: s.dor ?? '' })}
        ${campo('sono', 'Sono (1–5)', { tipo: 'select', valor: s.sono ?? '', opcoes: [['', '—'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']] })}
        ${campo('stress', 'Stress (1–5)', { tipo: 'select', valor: s.stress ?? '', opcoes: [['', '—'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']] })}
      </div>
    </div>`,
    {
      textoOk: 'Confirmar e gravar',
      onSubmit(form) {
        const f = lerForm(form);
        const v = new Validador();
        const dados = {
          desconta_pacote: !reav && !!pacote && f.desconta_pacote,
          rpe_sessao: v.numero('rpe_sessao', f.rpe_sessao, { min: 1, max: 10, nome: 'RPE da sessão' }),
          dor: v.numero('dor', f.dor, { min: 0, max: 10, inteiro: true, nome: 'Dor' }),
          sono: f.sono ? +f.sono : null,
          stress: f.stress ? +f.stress : null,
        };
        if (!v.ok) return mostrarErros(form, v.erros), false;
        gravarDescanso(null);
        // Sobre os dados mais recentes: se já foi terminado (à mão, noutro separador), não termina outra vez.
        comDadosFrescos(() => rs.terminarSessao(s.id, dados)).then((ok) => {
          aviso(ok ? `Treino gravado${res.prs.length ? ` · ${res.prs.length} PR` : ''}.` : 'Este treino já estava terminado.', ok ? 'ok' : 'info');
          ir(`/sessao/${s.id}`);
        }).catch((e) => aviso(e.message, 'erro'));
      },
    }
  );
  dlg.dataset.terminar = ''; // enquanto está aberto, o fim automático espera (vence o manual)
}

// ---------------------------------------------------------------- Rever um treino terminado automaticamente
function cartaoRever(s) {
  if (!s.auto_rever) return '';
  const vazia = s.auto_fim === 'vazia';
  return html`<section class="cartao cartao-rever">
    <h3>${vazia ? 'Treino não registado, por rever' : 'Terminado automaticamente, por rever'}</h3>
    <p>${s.auto_motivo} ${vazia
      ? 'Não havia séries feitas, por isso não conta como presença nem desconta do pacote.'
      : html`A hora de fim é a da última ação registada (${s.hora_fim?.slice(11, 16)}), por isso a duração é estimada. ${s.pacote_nome ? `Descontou do pacote "${s.pacote_nome}".` : 'Não descontou de nenhum pacote.'}`}</p>
    <p class="ajuda">${vazia ? '“Preencher” passa-o a realizado para registares as séries (o desconto fica desligado até o ligares).' : 'Corrige em baixo a hora de fim, a duração ou o desconto, se for preciso, e confirma.'}</p>
    <div class="botoes">
      ${vazia ? html`<button class="btn" data-acao="preencher">Preencher</button>` : html`<button class="btn" data-acao="rever-ok">Está certo</button>`}
      <button class="btn btn-sec" data-acao="reabrir-treino">Reabrir treino</button>
      ${vazia ? html`<button class="btn btn-perigo" data-acao="apagar">Apagar</button>` : ''}
    </div></section>`;
}

// ====================================================================== EDIÇÃO (sessão terminada, falta ou cancelada)
function vistaEdicao(el, s) {
  const recarregar = () => vistaSessao(el, { sessaoId: s.id });
  const res = s.exercicios.length ? rs.resumoSessao(s) : null;
  const hora = s.hora_inicio ? s.hora_inicio.slice(11, 16) : '';
  const rot = rotulosGrupos(s.exercicios);

  el.innerHTML = html`
    ${cabecalho(`${TIPOS_SESSAO[s.tipo]} · ${data(s.data)}`, { voltar: `/cliente/${s.cliente_id}?tab=sessoes` })}
    <div class="ficha-topo"><a href="#/cliente/${s.cliente_id}">${s.cliente_nome}</a>
      ${etiqueta(rs.nomeEstado(s), s.estado === 'realizada' ? 'tag-ok' : s.estado === 'faltou' ? 'tag-alerta' : '')}
      ${s.auto_fim === 'terminada' ? etiqueta('terminada automaticamente', 'tag-aviso') : ''}
      ${s.plano_sessao_nome ? html`<span>${s.plano_sessao_nome}${s.semana ? ` · S${s.semana}` : ''}</span>` : ''}</div>
    ${cartaoRever(s)}
    ${res && s.estado === 'realizada' ? html`<div class="kpis">
      <div class="kpi"><span>${s.duracao_seg ? tempo(s.duracao_seg) : '—'}</span>duração${s.duracao_estimada ? ' estimada' : ''}</div>
      <div class="kpi"><span>${res.feitas}/${res.total}</span>séries</div>
      <div class="kpi"><span>${num(res.volume, 0)}</span>volume (kg)</div>
    </div>
    ${res.prs.length ? html`<div class="caixa caixa-ok">🏆 ${res.prs.map(textoPR).join(' · ')}</div>` : ''}
    ${avisoSemPeso(res)}${res.semPeso ? html`<button class="btn btn-sec btn-peq" data-acao="peso">Registar peso</button>` : ''}` : ''}

    <form id="f-sessao" class="form" novalidate><fieldset><legend>Dados da sessão</legend>
      <div class="grelha-3">
        ${campo('data', 'Data *', { tipo: 'date', valor: s.data })}
        ${campo('hora', 'Hora de início', { tipo: 'time', valor: hora })}
        ${campo('hora_fim', 'Hora de fim', { tipo: 'time', valor: s.hora_fim?.slice(11, 16) ?? '' })}
        ${campo('duracao_min', 'Duração (min)', { tipo: 'number', valor: s.duracao_seg ? Math.round(s.duracao_seg / 60) : '' })}
      </div>
      <div class="grelha-2">
        ${campo('estado', 'Estado', { tipo: 'select', valor: s.estado, opcoes: [['realizada', 'Realizada (presente)'], ['faltou', 'Faltou'], ['cancelada', 'Cancelada']] })}
        <div>${campo('desconta_pacote', 'Descontar do pacote', { tipo: 'checkbox', valor: s.desconta_pacote })}
          <small class="ajuda">${s.pacote_nome ? `Pacote: ${s.pacote_nome}` : 'Não está a descontar de nenhum pacote.'}</small></div>
      </div>
      <div id="w-falta">${campo('motivo_falta', 'Motivo da falta', { valor: s.motivo_falta })}</div>
      <div class="grelha-2">
        ${campo('rpe_sessao', 'RPE da sessão (1–10)', { tipo: 'number', valor: s.rpe_sessao ?? '' })}
        ${campo('dor', 'Dor geral (0–10)', { tipo: 'number', valor: s.dor ?? '' })}
        ${campo('sono', 'Sono (1–5)', { tipo: 'select', valor: s.sono ?? '', opcoes: [['', '—'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']] })}
        ${campo('stress', 'Stress (1–5)', { tipo: 'select', valor: s.stress ?? '', opcoes: [['', '—'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']] })}
      </div>
      ${campo('notas', 'Notas privadas', { tipo: 'textarea', valor: s.notas })}
      ${chips(s.etiquetas, 'sessao')}
      <button class="btn" type="submit">Guardar dados</button>
    </fieldset></form>

    ${s.tipo === 'reavaliacao' && s.avaliacao_id ? html`<div class="cartao"><a href="#/avaliacao/${s.avaliacao_id}">Ver a avaliação desta sessão ›</a></div>` : ''}

    ${s.estado === 'realizada' ? html`
      ${s.exercicios.map((e) => html`<div class="cartao">
        <div class="cartao-cab"><h3>${rot.get(e.id) ? html`<span class="rotulo-grupo" title="Supersérie">${rotulo(rot.get(e.id))}</span> ` : ''}${e.nome}</h3>
          <div class="botoes">
            <button class="btn btn-sec btn-peq" data-acao="substituir" data-sex="${e.id}">⇄</button>
            <button class="btn btn-sec btn-peq" data-acao="remover-ex" data-sex="${e.id}" aria-label="Remover">✕</button>
          </div></div>
        ${e.substituido_nome ? html`<p class="ajuda">Substitui: ${e.substituido_nome}</p>` : ''}
        <div class="series">${e.series.map((x) => linhaSerieEdicao(x, e))}</div>
        <button class="btn btn-sec btn-peq" data-acao="add-serie" data-sex="${e.id}">+ Série</button>
        <input class="nota-ex" data-nota-ex="${e.id}" value="${e.notas ?? ''}" placeholder="Nota do exercício…">
        ${chips(e.etiquetas, 'exercicio', { sex: e.id })}
      </div>`)}
      <button class="btn btn-sec btn-largo" data-acao="add-ex">+ Acrescentar exercício</button>` : ''}

    <div class="cartao zona-perigo"><button class="btn btn-perigo btn-peq" data-acao="apagar">Apagar sessão</button></div>`;

  const form = el.querySelector('#f-sessao');
  const syncFalta = () => (el.querySelector('#w-falta').hidden = form.estado.value !== 'faltou');
  form.estado.onchange = () => {
    // Por defeito uma falta NÃO desconta; o treinador decide caso a caso.
    if (form.estado.value === 'faltou') form.desconta_pacote.checked = false;
    syncFalta();
  };
  syncFalta();
  // Mudar a hora de fim recalcula a duração (sem as pausas); a duração pode ainda ser acertada à mão.
  form.hora_fim.onchange = () => {
    if (!form.hora.value || !form.hora_fim.value) return;
    const m = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
    const d = (m(form.hora_fim.value) - m(form.hora.value) + 1440) % 1440 - Math.round((s.pausa_seg || 0) / 60);
    if (d > 0) form.duracao_min.value = d;
  };

  form.onsubmit = (ev) => {
    ev.preventDefault();
    const f = lerForm(form);
    const v = new Validador();
    const dataS = v.data('data', f.data, { obrigatorio: true });
    if (f.hora && !/^\d{2}:\d{2}$/.test(f.hora)) v.erro('hora', 'Hora inválida.');
    const dur = v.numero('duracao_min', f.duracao_min, { min: 1, max: 360, nome: 'Duração', unidade: 'min' });
    if (dataS && f.hora && rs.sessaoDuplicada(s.cliente_id, dataS, f.hora, s.id)) v.erro('hora', 'Já existe outra sessão deste cliente nesse dia a essa hora.');
    const dados = {
      data: dataS, estado: f.estado, desconta_pacote: f.desconta_pacote ? 1 : 0,
      hora_inicio: f.hora ? (f.hora === hora && dataS === s.data ? s.hora_inicio : `${dataS}T${f.hora}:00`) : null,
      // A duração só muda (e deixa de ser "estimada") se foi mexida; assim não se perdem os segundos.
      ...(dur === (s.duracao_seg ? Math.round(s.duracao_seg / 60) : null) ? {} : { duracao_seg: dur != null ? Math.round(dur * 60) : null, duracao_estimada: 0 }),
      hora_fim: !f.hora_fim ? null : f.hora_fim === s.hora_fim?.slice(11, 16) ? s.hora_fim : `${f.hora && f.hora_fim < f.hora ? somarDia(dataS) : dataS}T${f.hora_fim}:00`,
      motivo_falta: f.estado === 'faltou' ? f.motivo_falta?.trim() || null : null,
      rpe_sessao: v.numero('rpe_sessao', f.rpe_sessao, { min: 1, max: 10, nome: 'RPE' }),
      dor: v.numero('dor', f.dor, { min: 0, max: 10, inteiro: true, nome: 'Dor' }),
      sono: f.sono ? +f.sono : null, stress: f.stress ? +f.stress : null,
      notas: v.texto('notas', f.notas, { max: 3000 }),
    };
    if (!v.ok) return mostrarErros(form, v.erros);
    rs.atualizarSessao(s.id, dados);
    const s2 = rs.obterSessao(s.id);
    if (dados.desconta_pacote && !s2.pacote_id && ['realizada', 'faltou'].includes(dados.estado))
      aviso('Sem pacote disponível nessa data (inexistente ou esgotado): a sessão NÃO desconta.', 'erro');
    else aviso('Sessão guardada.');
    recarregar();
  };

  el.onchange = (ev) => {
    if (ev.target.dataset.notaEx) rs.notaExercicio(+ev.target.dataset.notaEx, ev.target.value.trim());
  };
  el.onclick = async (ev) => {
    const b = ev.target.closest('[data-acao]');
    if (!b) return;
    const ex = s.exercicios.find((e) => e.id === +b.dataset.sex);
    switch (b.dataset.acao) {
      case 'peso':
        return dialogoPeso(s.cliente_id, { dia: s.data, onGuardado: recarregar });
      case 'rever-ok':
        rs.confirmarRevisao(s.id);
        aviso('Revisto.');
        return recarregar();
      case 'preencher':
        rs.atualizarSessao(s.id, { estado: 'realizada', auto_rever: 0, hora_fim: null, duracao_seg: rs.duracaoPrevista(s) * 60, duracao_estimada: 1 });
        aviso('Regista as séries feitas. Para descontar do pacote, liga o interruptor e guarda.', 'info', { duracao: 6000 });
        return recarregar();
      case 'reabrir-treino':
        if (!(await confirmar(`Reabrir este treino? Volta a ficar em curso${s.pacote_nome ? ' e a sessão é devolvida ao pacote' : ''}.`, { textoOk: 'Reabrir', perigo: false }))) return;
        try { await comDadosFrescos(() => rs.reabrirTreino(s.id)); return ir(`/sessao/${s.id}`); } catch (e) { return aviso(e.message, 'erro'); }
      case 'etiqueta':
        b.classList.toggle('ativo', rs.alternarEtiqueta(s.id, b.dataset.etiqueta, { sexId: b.dataset.sex ? +b.dataset.sex : null, serieId: b.dataset.serie ? +b.dataset.serie : null }));
        return;
      case 'editar-serie': {
        const e = s.exercicios.find((x) => x.series.some((y) => y.id === +b.dataset.serie));
        return dialogoSerie(e.series.find((y) => y.id === +b.dataset.serie), e, recarregar);
      }
      case 'add-serie': {
        const id = rs.adicionarSerie(ex.id);
        rs.concluirSerie(id, {});
        return recarregar();
      }
      case 'remover-ex':
        if (!(await confirmar(`Remover ${ex.nome} desta sessão (com as séries registadas)?`, { textoOk: 'Remover' }))) return;
        rs.apagarExercicioSessao(ex.id);
        return recarregar();
      case 'substituir':
        return dialogoEscolherExercicio({
          titulo: `Substituir ${ex.nome}`, clienteId: s.cliente_id, textoOk: 'Substituir', excluir: [ex.exercicio_id],
          onEscolher: (novo) => { rs.substituirExercicio(ex.id, novo.id); recarregar(); },
        });
      case 'add-ex':
        return dialogoEscolherExercicio({
          titulo: 'Acrescentar exercício', clienteId: s.cliente_id, textoOk: 'Acrescentar',
          onEscolher: (novo) => { rs.adicionarExercicioSessao(s.id, novo.id); recarregar(); },
        });
      case 'apagar':
        if (!(await confirmar('Apagar esta sessão e todas as séries registadas? Se descontou do pacote, a sessão é devolvida.', { textoOk: 'Apagar' }))) return;
        rs.apagarSessao(s.id);
        aviso('Sessão apagada.');
        return ir(`/cliente/${s.cliente_id}?tab=sessoes`);
    }
  };
}

function linhaSerieEdicao(x, e) {
  const resist = e.tipo_registo === 'resistencia';
  const r = !resist && x.qualidade >= 1 && !x.aquecimento && x.estado === 'feita' ? epley(x.carga_kg, x.reps) : null;
  const txt = resist
    ? [x.duracao_seg ? tempo(x.duracao_seg) : null, x.distancia_m ? `${num(x.distancia_m / 1000, 2)} km` : null, x.fc_media ? `${x.fc_media} bpm` : null, x.rpe ? `RPE ${num(x.rpe)}` : null].filter(Boolean).join(' · ') || '—'
    : textoSerie(x);
  return html`<button class="serie-linha ${x.estado}" data-acao="editar-serie" data-serie="${x.id}">
    <span class="n">${x.estado === 'feita' ? '✓' : x.estado === 'saltada' ? '—' : '○'} ${x.n}</span>
    <span>${x.estado === 'saltada' ? 'saltada' : txt}${r ? html` <small>· 1RM ${num(r.valor)}</small>` : ''}
      ${textoPlano(x) ? html`<br><small>plano: ${textoPlano(x)}</small>` : ''}
      ${x.aquecimento ? html` <span class="tag">aquec.</span>` : ''}
      ${x.dor ? html` <span class="tag tag-alerta">dor${x.dor_local ? `: ${x.dor_local}` : ''}</span>` : ''}
      ${x.etiquetas.length ? html` ${x.etiquetas.map((t) => etiqueta(t))}` : ''}
      ${x.notas ? html`<br><small>${x.notas}</small>` : ''}</span><span class="n">✎</span></button>`;
}

function dialogoSerie(x, e, recarregar) {
  const resist = e.tipo_registo === 'resistencia';
  const pc = !resist && ehPC(x);
  const d = dialogo(
    `${e.nome} · série ${x.n}`,
    html`${campo('estado', 'Estado', { tipo: 'select', valor: x.estado, opcoes: [['feita', 'Feita'], ['saltada', 'Saltada'], ['pendente', 'Por fazer']] })}
      ${resist
        ? html`<div class="grelha-2">
            ${campo('duracao', 'Duração (m:ss)', { valor: x.duracao_seg ? tempo(x.duracao_seg) : '', attrs: 'inputmode="numeric"' })}
            ${campo('distancia', 'Distância (km)', { tipo: 'number', valor: x.distancia_m ? x.distancia_m / 1000 : '' })}
            ${campo('fc_media', 'FC média', { tipo: 'number', valor: x.fc_media })}
            ${campo('rpe', 'RPE', { tipo: 'number', valor: x.rpe })}</div>`
        : html`${pc ? html`<p class="ajuda">Peso corporal: ${textoPeso(x.peso_corporal_kg, x.peso_corporal_pct) || 'sem peso registado'}</p>${camposCargaExtra(x.carga_extra_kg)}` : ''}<div class="grelha-2">
            ${pc ? '' : campo('carga_kg', 'Carga (kg)', { tipo: 'number', valor: x.carga_kg })}
            ${campo('reps', 'Reps', { tipo: 'number', valor: x.reps, attrs: 'inputmode="numeric"' })}
            ${campo('rpe', 'RPE', { tipo: 'number', valor: x.rpe })}
            ${campo('rir', 'RIR', { tipo: 'number', valor: x.rir, attrs: 'inputmode="numeric"' })}</div>
          ${campo('qualidade', 'Qualidade técnica', { tipo: 'select', valor: x.qualidade, opcoes: [[2, '2 · boa'], [1, '1 · aceitável'], [0, '0 · falha (não conta para PR)']] })}
          ${campo('aquecimento', 'Série de aquecimento (não conta para volume, recordes nem 1RM)', { tipo: 'checkbox', valor: x.aquecimento })}`}
      ${campo('dor_chk', 'Dor nesta série', { tipo: 'checkbox', valor: x.dor })}
      ${campo('dor_local', 'Onde', { valor: x.dor_local })}
      ${campo('notas', 'Nota da série', { valor: x.notas })}
      <button type="button" class="btn btn-perigo btn-peq" id="apagar-serie">Apagar série</button>`,
    {
      onSubmit(form) {
        const f = lerForm(form);
        const r = validarSerie({
          ...(pc ? { carga_extra_kg: lerCargaExtra(f), base: baseCorporal(x.peso_corporal_kg, x.peso_corporal_pct) } : {}),
          carga_kg: lerNum(f.carga_kg), reps: lerNum(f.reps), rpe: lerNum(f.rpe), rir: lerNum(f.rir), qualidade: f.qualidade != null ? +f.qualidade : 2, aquecimento: f.aquecimento,
          dor: f.dor_chk ? 1 : 0, dor_local: f.dor_local?.trim() || null, notas: f.notas?.trim() || null,
          duracao_txt: f.duracao, distancia_km: lerNum(f.distancia), fc_media: lerNum(f.fc_media),
        }, resist);
        if (f.estado === 'feita' && !r.ok) return aviso(r.erro, 'erro'), false;
        if (f.estado === 'feita') rs.concluirSerie(x.id, r.campos);
        else if (f.estado === 'saltada') rs.saltarSerie(x.id);
        else rs.reabrirSerie(x.id);
        recarregar();
      },
    }
  );
  ligarCargaExtra(d);
  d.querySelector('#apagar-serie').onclick = async () => {
    d.fechar();
    if (!(await confirmar('Apagar esta série?', { textoOk: 'Apagar' }))) return;
    rs.apagarSerie(x.id);
    recarregar();
  };
}
