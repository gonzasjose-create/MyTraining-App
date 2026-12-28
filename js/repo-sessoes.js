// Registo de sessões — ÚNICA fonte de verdade do realizado.
// O registo manual (depois da sessão) e o Modo Treino (em tempo real) usam estas mesmas funções.
import { todos, um, escalar, executar, inserir, atualizar, transacao, gravarAgora } from './db.js';
import { CARGA_PLANO, obterPlano, moverEmGrupos, apagarComGrupos, ligarAoSeguinte, desligarDoSeguinte, definirDescansosGrupo } from './repo-planos.js';
import { pacoteParaData } from './repo-pacotes.js';
import { textoPrescricao } from './progressao.js';
import { epley } from './calc.js';
import { hojeISO } from './util.js';
import { agoraMs } from './relogio.js';
import { def, pesoEm, guardarPeso } from './repo.js';
import { DEFINICOES_PADRAO, ESTADOS_SESSAO } from './catalogos.js';
import { ehPC, cargaTotal, instantaneo, extraDe, recordePC, melhorRecorde } from './peso-corporal.js';

// ---------------------------------------------------------------- Tempo
const p2 = (n) => String(n).padStart(2, '0');
// Data/hora local em ISO sem fuso (o browser interpreta-a como hora local).
export function agoraLocal(d = new Date(agoraMs())) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
// Tempo decorrido calculado SEMPRE a partir da hora de início (sobrevive a recarregar/fechar a app).
export function decorridoSeg(s, agora = agoraMs()) {
  if (!s.hora_inicio) return s.duracao_seg || 0;
  if (s.estado !== 'em_curso') return s.duracao_seg ?? 0;
  const fim = s.pausado_desde ? new Date(s.pausado_desde).getTime() : agora;
  return Math.max(0, Math.round((fim - new Date(s.hora_inicio).getTime()) / 1000) - (s.pausa_seg || 0));
}
const diaSemanaISO = (iso) => ((new Date(iso + 'T12:00:00').getDay() + 6) % 7) + 1; // 1 = segunda

// ---------------------------------------------------------------- Sessão do plano para hoje
export function planoAtivo(clienteId) {
  return um("SELECT id FROM planos WHERE cliente_id = ? AND estado = 'ativo' ORDER BY data_inicio DESC LIMIT 1", [clienteId]);
}
export function semanaDoPlano(plano, data) {
  if (!plano.data_inicio) return 1;
  const dias = Math.floor((new Date(data + 'T12:00:00') - new Date(plano.data_inicio + 'T12:00:00')) / 864e5);
  return Math.min(Math.max(Math.floor(dias / 7) + 1, 1), plano.num_semanas);
}
// Sugere a sessão planeada: a do dia da semana, senão a primeira ainda não feita nesta semana.
// contarAgendadas: ao MARCAR sessões, as já agendadas também "ocupam" a sessão do plano.
export function sugerirSessaoPlano(clienteId, data = hojeISO(), { contarAgendadas = false } = {}) {
  const pa = planoAtivo(clienteId);
  if (!pa) return null;
  const plano = obterPlano(pa.id);
  if (!plano.sessoes.length) return { plano, semana: 1, sugerida: null, feitas: [] };
  const semana = semanaDoPlano(plano, data);
  const estados = contarAgendadas ? "('realizada','em_curso','agendada')" : "('realizada','em_curso')";
  const feitas = todos(
    `SELECT plano_sessao_id FROM sessoes WHERE plano_id = ? AND semana = ? AND estado IN ${estados}`,
    [plano.id, semana]
  ).map((r) => r.plano_sessao_id);
  const dia = diaSemanaISO(data);
  const porFazer = plano.sessoes.filter((s) => !feitas.includes(s.id));
  const sugerida = porFazer.find((s) => s.dia_semana === dia) || porFazer[0] || plano.sessoes[0];
  return { plano, semana, sugerida, feitas };
}

// ---------------------------------------------------------------- Criar sessões
export function sessaoEmCurso() {
  return um(
    `SELECT s.*, c.nome AS cliente_nome FROM sessoes s JOIN clientes c ON c.id = s.cliente_id WHERE s.estado = 'em_curso'`
  );
}

// Mesma pessoa, mesmo dia, mesma hora de início → provável duplicado.
export function sessaoDuplicada(clienteId, data, hora, excluirId = null) {
  if (!hora) return null;
  return um(
    `SELECT id FROM sessoes WHERE cliente_id = ? AND data = ? AND substr(hora_inicio, 12, 2) = ? AND id <> ?
     AND estado <> 'cancelada'`,
    [clienteId, data, hora.slice(0, 2), excluirId ?? 0]
  );
}

// ---------------------------------------------------------------- Peso corporal nas séries
const cargaDoExercicio = (id) => um('SELECT tipo_carga, peso_corporal_pct AS pct FROM exercicios WHERE id = ?', [id]) || {};
const pesoNaData = (clienteId, data) => pesoEm(clienteId, data)?.peso_kg ?? null;
const pesoDaSessao = (sessaoId) => {
  const s = um('SELECT cliente_id, data FROM sessoes WHERE id = ?', [sessaoId]);
  return s ? pesoNaData(s.cliente_id, s.data) : null;
};
const SEM_PC = { peso_corporal_kg: null, peso_corporal_pct: null, carga_extra_kg: null, peso_fixo: 0 };
// A carga total é sempre recalculada aqui a partir do peso guardado na série + carga extra.
function comTotal(id, campos) {
  const x = um('SELECT peso_corporal_kg, peso_corporal_pct, carga_extra_kg FROM sessao_series WHERE id = ?', [id]);
  if (!ehPC(x)) { const { carga_extra_kg, ...resto } = campos; return resto; }
  const { carga_kg, ...resto } = campos;
  const y = { ...x, ...resto };
  return { ...resto, carga_kg: cargaTotal(y.peso_corporal_kg, y.peso_corporal_pct, y.carga_extra_kg) };
}
// Põe as séries de uma sessão com o peso certo. As já concluídas mantêm o peso com que foram feitas; só
// recebem peso se ainda não tinham nenhum. Num treino em curso, as pendentes seguem o peso mais recente
// (e passam a "peso corporal" se o exercício tiver sido marcado assim entretanto).
export function sincronizarPeso(sessaoId) {
  const s = um('SELECT * FROM sessoes WHERE id = ?', [sessaoId]);
  if (!s) return;
  const peso = pesoNaData(s.cliente_id, s.data);
  const emCurso = s.estado === 'em_curso';
  const linhas = todos(
    `SELECT y.*, e.tipo_carga, e.peso_corporal_pct AS ex_pct FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id
     JOIN exercicios e ON e.id = x.exercicio_id WHERE x.sessao_id = ? AND e.tipo_registo = 'forca'`, [sessaoId]);
  let mudou = false;
  transacao(() => {
    for (const y of linhas) {
      const livre = emCurso && y.estado !== 'feita' && !y.peso_fixo;
      if (!ehPC(y)) {
        if (!livre || y.tipo_carga !== 'peso_corporal') continue;
        atualizar('sessao_series', y.id, instantaneo(peso, y.ex_pct, y.carga_kg || null));
      } else if (peso != null && peso !== y.peso_corporal_kg && (y.peso_corporal_kg == null || livre))
        atualizar('sessao_series', y.id, instantaneo(peso, y.peso_corporal_pct, y.carga_extra_kg));
      else continue;
      mudou = true;
    }
  });
  if (mudou) gravarAgora();
}

// Depois de uma pesagem nova (ficha, treino ou avaliação): atualiza o treino em curso e preenche as séries
// que tinham ficado sem peso desde essa data. As que já têm peso não mudam.
export function aplicarPesoNovo(clienteId, data) {
  for (const s of todos(
    `SELECT s.id FROM sessoes s WHERE s.cliente_id = ? AND s.data >= ? AND (s.estado = 'em_curso' OR EXISTS (
       SELECT 1 FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id
       WHERE x.sessao_id = s.id AND y.peso_corporal_pct IS NOT NULL AND y.peso_corporal_kg IS NULL))`, [clienteId, data]
  )) sincronizarPeso(s.id);
}
export function registarPeso(clienteId, data, kg) {
  transacao(() => { guardarPeso(clienteId, data, kg); aplicarPesoNovo(clienteId, data); });
  gravarAgora();
}

// Cria exercícios e séries a partir da prescrição da semana (planeado copiado + realizado pré-preenchido).
function gerarDoPlano(sessaoId, planoId, planoSessaoId, semana, { marcarFeitas = false } = {}) {
  const plano = obterPlano(planoId);
  const ps = plano?.sessoes.find((s) => s.id === planoSessaoId);
  if (!ps) return;
  const peso = pesoDaSessao(sessaoId);
  ps.exercicios.forEach((pe, i) => {
    const sexId = inserir('sessao_exercicios', {
      sessao_id: sessaoId, exercicio_id: pe.exercicio_id, plano_exercicio_id: pe.id, ordem: i, estado: marcarFeitas ? 'feito' : 'pendente',
      grupo_id: pe.grupo_id ?? null, descanso_apos_seg: pe.descanso_apos_seg ?? null,
    });
    const pr = pe.presc[semana] || {};
    const est = marcarFeitas ? 'feita' : 'pendente';
    if (pe.tipo_registo === 'resistencia') {
      const dur = pr.duracao_min ? pr.duracao_min * 60 : pr.int_repeticoes ? pr.int_repeticoes * ((pr.int_trabalho_seg || 0) + (pr.int_recuperacao_seg || 0)) : null;
      inserir('sessao_series', {
        sessao_exercicio_id: sexId, n: 1, estado: est, plan_texto: textoPrescricao(pr, pe, pe.metodo),
        duracao_seg: dur, distancia_m: pr.distancia_m ?? null, plan_rpe: pr.rpe ?? null,
      });
      return;
    }
    // Sem carga no plano: começa na carga da última sessão (só no Modo Treino).
    // Peso corporal: a carga do plano (se houver) é a extra; sem ela, só repetições.
    const ex = cargaDoExercicio(pe.exercicio_id);
    const pc = ex.tipo_carga === 'peso_corporal' ? { ...instantaneo(peso, ex.pct, pr.carga_kg || null), peso_fixo: marcarFeitas ? 1 : 0 } : null;
    const ultimas = pr.carga_kg == null && !marcarFeitas && !pc ? cargasUltimaSessao(plano.cliente_id, pe.exercicio_id, sessaoId) : () => null;
    for (let n = 1; n <= (pr.series || 1); n++)
      inserir('sessao_series', {
        sessao_exercicio_id: sexId, n, estado: est,
        plan_carga_kg: pr.carga_kg ?? null, plan_reps: pr.reps_min ?? null, plan_rpe: pr.rpe ?? null, plan_rir: pr.rir ?? null, plan_descanso_seg: pr.descanso_seg ?? null,
        carga_kg: pr.carga_kg ?? ultimas(n), reps: pr.reps_min ?? null, rpe: pr.rpe ?? null, rir: pr.rir ?? null,
        ...pc,
      });
  });
}

// Atribui (ou retira) o pacote conforme estado e interruptor "descontar".
function atribuirPacote(sessaoId) {
  const s = um('SELECT * FROM sessoes WHERE id = ?', [sessaoId]);
  const conta = s.desconta_pacote && ['realizada', 'faltou'].includes(s.estado);
  if (!conta) return executar('UPDATE sessoes SET pacote_id = NULL WHERE id = ?', [sessaoId]);
  const { pacote } = pacoteParaData(s.cliente_id, s.data, s.id);
  // Mantém o pacote atual se ainda for válido; senão usa o disponível; sem pacote → não desconta.
  const atual = s.pacote_id && pacote && s.pacote_id === pacote.id ? s.pacote_id : pacote?.id ?? null;
  executar('UPDATE sessoes SET pacote_id = ?, desconta_pacote = ? WHERE id = ?', [atual, atual ? 1 : 0, sessaoId]);
}

// ---------------------------------------------------------------- Duração prevista e limite do treino
// Ordem: a da sessão (agenda ou alterada no treino) → a da sessão do plano → o valor por defeito (Definições).
const duracaoPadrao = () => ({ ...DEFINICOES_PADRAO.agenda, ...def('agenda') }).duracao_padrao_min;
const duracaoDoPlano = (planoSessaoId) => (planoSessaoId ? escalar('SELECT duracao_prevista_min FROM plano_sessoes WHERE id = ?', [planoSessaoId]) : null);
export const cfgFim = () => ({ ...DEFINICOES_PADRAO.fim_automatico, ...def('fim_automatico') });
export const duracaoPrevista = (s) => s.duracao_prevista_min ?? duracaoPadrao();
// Instante (ms) em que o treino é terminado automaticamente. Conta tempo real desde o início, com pausas.
export function limiteMs(s, cfg = cfgFim()) {
  const inicio = s.inicio_ms ?? new Date(s.hora_inicio).getTime();
  return inicio + (duracaoPrevista(s) + cfg.extra_min + (s.limite_extra_min || 0)) * 60000;
}

// Modo Treino: inicia uma sessão em curso (só uma de cada vez).
export function iniciarSessao({ cliente_id, tipo, plano_id = null, plano_sessao_id = null, semana = null }) {
  const ativa = sessaoEmCurso();
  if (ativa) throw new Error(`Já há um treino em curso (${ativa.cliente_nome}). Retoma-o ou termina-o primeiro.`);
  const agora = agoraLocal();
  const id = transacao(() => {
    const sid = inserir('sessoes', {
      cliente_id, data: agora.slice(0, 10), hora_inicio: agora, tipo, estado: 'em_curso',
      plano_id, plano_sessao_id, semana, desconta_pacote: tipo === 'reavaliacao' ? 0 : 1,
      inicio_ms: agoraMs(), ultima_acao: agora, duracao_prevista_min: duracaoDoPlano(plano_sessao_id) ?? duracaoPadrao(),
    });
    if (tipo === 'treino' && plano_id && plano_sessao_id) gerarDoPlano(sid, plano_id, plano_sessao_id, semana);
    return sid;
  });
  gravarAgora();
  return id;
}

// Modo Treino a partir de uma sessão AGENDADA: a mesma linha passa a "em curso" (não se cria outra).
// "escolha" permite trocar o tipo/sessão do plano no momento de iniciar.
export function iniciarSessaoAgendada(id, escolha = {}) {
  const ativa = sessaoEmCurso();
  if (ativa) throw new Error(`Já há um treino em curso (${ativa.cliente_nome}). Retoma-o ou termina-o primeiro.`);
  const s = um('SELECT * FROM sessoes WHERE id = ?', [id]);
  if (!s || s.estado !== 'agendada') throw new Error('Esta sessão já não está agendada.');
  const agora = agoraLocal();
  const d = { tipo: s.tipo, plano_id: s.plano_id, plano_sessao_id: s.plano_sessao_id, semana: s.semana, ...escolha };
  transacao(() => {
    atualizar('sessoes', id, {
      estado: 'em_curso', data: agora.slice(0, 10), hora_inicio: agora, duracao_seg: null, pausa_seg: 0, pausado_desde: null,
      tipo: d.tipo, plano_id: d.plano_id, plano_sessao_id: d.plano_sessao_id, semana: d.semana,
      desconta_pacote: d.tipo === 'reavaliacao' ? 0 : 1,
      agendada_para: s.hora_inicio ?? `${s.data}T00:00:00`,
      inicio_ms: agoraMs(), ultima_acao: agora, limite_extra_min: 0,
      duracao_prevista_min: s.duracao_prevista_min ?? (s.duracao_seg ? Math.round(s.duracao_seg / 60) : null) ?? duracaoDoPlano(d.plano_sessao_id) ?? duracaoPadrao(),
    });
    executar('DELETE FROM sessao_exercicios WHERE sessao_id = ?', [id]);
    if (d.tipo === 'treino' && d.plano_id && d.plano_sessao_id) gerarDoPlano(id, d.plano_id, d.plano_sessao_id, d.semana);
  });
  gravarAgora();
  return id;
}

// Registo manual (depois da sessão): realizada, falta ou cancelada.
export function registarSessao(d) {
  const id = transacao(() => {
    const sid = inserir('sessoes', {
      cliente_id: d.cliente_id, data: d.data, hora_inicio: d.hora ? `${d.data}T${d.hora}:00` : null,
      hora_fim: d.hora && d.duracao_min ? agoraLocal(new Date(new Date(`${d.data}T${d.hora}:00`).getTime() + d.duracao_min * 60000)) : null,
      duracao_seg: d.duracao_min ? Math.round(d.duracao_min * 60) : null,
      tipo: d.tipo, estado: d.estado, plano_id: d.plano_id, plano_sessao_id: d.plano_sessao_id, semana: d.semana,
      desconta_pacote: d.desconta_pacote ? 1 : 0, motivo_falta: d.motivo_falta, notas: d.notas,
      rpe_sessao: d.rpe_sessao ?? null,
    });
    if (d.estado === 'realizada' && d.tipo === 'treino' && d.plano_id && d.plano_sessao_id)
      gerarDoPlano(sid, d.plano_id, d.plano_sessao_id, d.semana, { marcarFeitas: true });
    atribuirPacote(sid);
    return sid;
  });
  return id;
}

// ---------------------------------------------------------------- Ler
export function obterSessao(id) {
  const s = um(
    `SELECT s.*, c.nome AS cliente_nome, ps.nome AS plano_sessao_nome, p.nome AS plano_nome, pc.nome AS pacote_nome
     FROM sessoes s JOIN clientes c ON c.id = s.cliente_id
     LEFT JOIN plano_sessoes ps ON ps.id = s.plano_sessao_id LEFT JOIN planos p ON p.id = s.plano_id
     LEFT JOIN pacotes pc ON pc.id = s.pacote_id WHERE s.id = ?`,
    [id]
  );
  if (!s) return null;
  s.exercicios = todos(
    `SELECT sx.*, e.nome, e.tipo_registo, e.tipo_carga, e.unidade_ritmo, e.grupo_muscular, ea.nome AS substituido_nome,
       pe.metodo, pe.notas AS notas_plano
     FROM sessao_exercicios sx JOIN exercicios e ON e.id = sx.exercicio_id
     LEFT JOIN exercicios ea ON ea.id = sx.substitui_exercicio_id
     LEFT JOIN plano_exercicios pe ON pe.id = sx.plano_exercicio_id
     WHERE sx.sessao_id = ? ORDER BY sx.ordem, sx.id`,
    [id]
  );
  const series = todos(
    `SELECT ss.* FROM sessao_series ss JOIN sessao_exercicios sx ON sx.id = ss.sessao_exercicio_id
     WHERE sx.sessao_id = ? ORDER BY ss.n, ss.id`,
    [id]
  );
  const etiq = todos('SELECT * FROM sessao_etiquetas WHERE sessao_id = ?', [id]);
  for (const e of s.exercicios) {
    e.series = series.filter((x) => x.sessao_exercicio_id === e.id);
    e.etiquetas = etiq.filter((x) => x.sessao_exercicio_id === e.id && !x.serie_id).map((x) => x.etiqueta);
    for (const x of e.series) x.etiquetas = etiq.filter((t) => t.serie_id === x.id).map((t) => t.etiqueta);
  }
  s.etiquetas = etiq.filter((x) => !x.sessao_exercicio_id && !x.serie_id).map((x) => x.etiqueta);
  return s;
}

export function listarSessoesCliente(clienteId, q = '') {
  const filtro = q.trim()
    ? `AND (s.notas LIKE ?1 OR EXISTS (SELECT 1 FROM sessao_etiquetas t WHERE t.sessao_id = s.id AND t.etiqueta LIKE ?1)
         OR EXISTS (SELECT 1 FROM sessao_exercicios x LEFT JOIN sessao_series y ON y.sessao_exercicio_id = x.id
                    JOIN exercicios e ON e.id = x.exercicio_id
                    WHERE x.sessao_id = s.id AND (x.notas LIKE ?1 OR y.notas LIKE ?1 OR y.dor_local LIKE ?1 OR e.nome LIKE ?1)))`
    : '';
  return todos(
    `SELECT s.*, ps.nome AS plano_sessao_nome,
       (SELECT COUNT(*) FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id WHERE x.sessao_id = s.id AND y.estado = 'feita') AS series_feitas,
       (SELECT COUNT(*) FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id WHERE x.sessao_id = s.id) AS series_total,
       (SELECT COUNT(*) FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id WHERE x.sessao_id = s.id AND y.dor = 1) AS series_dor,
       (SELECT group_concat(DISTINCT etiqueta) FROM sessao_etiquetas t WHERE t.sessao_id = s.id) AS etiquetas
     FROM sessoes s LEFT JOIN plano_sessoes ps ON ps.id = s.plano_sessao_id
     WHERE s.cliente_id = ?2 ${filtro} ORDER BY s.data DESC, s.hora_inicio DESC, s.id DESC`,
    q.trim() ? [`%${q.trim()}%`, clienteId] : [null, clienteId]
  );
}

// ---------------------------------------------------------------- Referências: última sessão e melhor registo
// Melhor 1RM estimado (Epley) com qualidade técnica 1 ou 2, no mesmo exercício (= mesma variante),
// em sessões realizadas e nos testes de avaliação dessa variante.
// Peso corporal: o 1RM usa a carga total e só entre séries com o peso guardado; "registos" tem todas
// (também as antigas) para os recordes de repetições (ver recordePC).
export function historicoExercicio(clienteId, exercicioId, excluirSessaoId = null) {
  const ex = um('SELECT nome, tipo_carga FROM exercicios WHERE id = ?', [exercicioId]);
  const pc = ex?.tipo_carga === 'peso_corporal';
  const series = todos(
    `SELECT y.*, s.data, s.id AS sessao_id FROM sessao_series y
     JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id JOIN sessoes s ON s.id = x.sessao_id
     WHERE s.cliente_id = ? AND x.exercicio_id = ? AND s.estado = 'realizada' AND y.estado = 'feita' AND y.aquecimento = 0 AND s.id <> ?
     ORDER BY s.data DESC, s.hora_inicio DESC, y.n`,
    [clienteId, exercicioId, excluirSessaoId ?? 0]
  );
  const ultimaId = series[0]?.sessao_id;
  const ultima = ultimaId ? { data: series[0].data, series: series.filter((x) => x.sessao_id === ultimaId) } : null;

  let melhor = null;
  const registos = [];
  const considerar = (x, fonte) => {
    // Só se comparam cargas da mesma natureza: totais com totais, externas com externas.
    const r = ehPC(x) === pc ? epley(x.carga_kg, x.reps) : null;
    if (pc && x.reps >= 1) registos.push({ extra: extraDe(x), reps: x.reps, valor: r?.valor ?? null });
    if (r && (!melhor || r.valor > melhor.valor)) melhor = { valor: r.valor, carga: x.carga_kg, reps: x.reps, data: x.data, fonte, extra: pc ? extraDe(x) : undefined };
  };
  for (const x of series) if (x.qualidade >= 1) considerar(x, 'sessão');
  const testes = todos(
    `SELECT t.*, a.data FROM avaliacao_testes t JOIN avaliacoes a ON a.id = t.avaliacao_id
     WHERE a.cliente_id = ? AND t.variante = ? AND t.qualidade >= 1`,
    [clienteId, ex?.nome]
  );
  for (const t of testes) considerar(t, 'avaliação');
  return { ultima, melhor, pc, registos };
}
// A série x é recorde face ao histórico? Devolve { tipo, valor, carga, reps, extra, … } ou null.
export function recordeDaSerie(x, hist) {
  if (!hist || !(x.qualidade >= 1) || x.aquecimento || !(x.reps >= 1)) return null;
  if (ehPC(x) !== !!hist.pc) return null;
  const r = epley(x.carga_kg, x.reps);
  if (hist.pc) {
    const extra = extraDe(x);
    const rec = recordePC({ extra, reps: x.reps, valor: r?.valor ?? null }, hist.registos);
    return rec && { ...rec, valor: r?.valor ?? null, carga: x.carga_kg, reps: x.reps, extra };
  }
  return r && hist.melhor && r.valor > hist.melhor.valor ? { tipo: 'rm', ...r, carga: x.carga_kg, reps: x.reps, anterior: hist.melhor.valor } : null;
}

// ---------------------------------------------------------------- Alterações (cada uma é gravada de imediato)
const gravado = (r) => (gravarAgora(), r);
// Regista a hora da última ação num treino em curso: é a hora de fim se ele for terminado automaticamente.
const tocar = (sessaoId) => executar("UPDATE sessoes SET ultima_acao = ? WHERE id = ? AND estado = 'em_curso'", [agoraLocal(), sessaoId]);
const tocarExercicio = (sexId) => tocar(escalar('SELECT sessao_id FROM sessao_exercicios WHERE id = ?', [sexId]));
const tocarSerie = (id) => tocarExercicio(escalar('SELECT sessao_exercicio_id FROM sessao_series WHERE id = ?', [id]));

export function atualizarSerie(id, campos) {
  tocarSerie(id);
  atualizar('sessao_series', id, comTotal(id, campos));
  return gravado();
}
export function concluirSerie(id, campos) {
  tocarSerie(id);
  return gravado(transacao(() => {
    const c = 'carga_extra_kg' in campos ? { ...campos, carga_extra_kg: campos.carga_extra_kg || null } : campos;
    atualizar('sessao_series', id, { ...comTotal(id, c), estado: 'feita', concluida_em: agoraLocal(), peso_fixo: 1 });
    atualizarEstadoExercicio(escalar('SELECT sessao_exercicio_id FROM sessao_series WHERE id = ?', [id]));
  }));
}
export function saltarSerie(id) {
  tocarSerie(id);
  return gravado(transacao(() => {
    atualizar('sessao_series', id, { estado: 'saltada' });
    atualizarEstadoExercicio(escalar('SELECT sessao_exercicio_id FROM sessao_series WHERE id = ?', [id]));
  }));
}
export function reabrirSerie(id) {
  tocarSerie(id);
  return gravado(transacao(() => {
    atualizar('sessao_series', id, { estado: 'pendente', concluida_em: null });
    atualizarEstadoExercicio(escalar('SELECT sessao_exercicio_id FROM sessao_series WHERE id = ?', [id]));
  }));
}
function atualizarEstadoExercicio(sexId) {
  const r = um(
    `SELECT COUNT(*) AS total, SUM(estado = 'pendente') AS pend, SUM(estado = 'feita') AS feitas FROM sessao_series WHERE sessao_exercicio_id = ?`,
    [sexId]
  );
  const estado = r.total && !r.pend ? (r.feitas ? 'feito' : 'saltado') : 'pendente';
  executar('UPDATE sessao_exercicios SET estado = ? WHERE id = ?', [estado, sexId]);
}

// Carga da última sessão, por número de série (ou a da última série que houve).
function cargasUltimaSessao(clienteId, exercicioId, sessaoId) {
  const series = (historicoExercicio(clienteId, exercicioId, sessaoId).ultima?.series || []).filter((x) => !ehPC(x));
  return (n) => (series[n - 1] ?? series[series.length - 1])?.carga_kg ?? null;
}
// Carga inicial da série seguinte do mesmo exercício = a da série acabada de fazer (Modo Treino).
// Uma série de aquecimento não passa a carga: a seguinte mantém a planeada.
export function passarCargaSeguinte(id) {
  const x = um('SELECT * FROM sessao_series WHERE id = ?', [id]);
  if (!x || x.estado !== 'feita' || x.aquecimento) return;
  const seg = escalar(
    "SELECT id FROM sessao_series WHERE sessao_exercicio_id = ? AND n > ? AND estado = 'pendente' ORDER BY n LIMIT 1",
    [x.sessao_exercicio_id, x.n]
  );
  if (seg) gravado(atualizar('sessao_series', seg, comTotal(seg, ehPC(x) ? { carga_extra_kg: x.carga_extra_kg } : { carga_kg: x.carga_kg })));
}

// Série extra: copia a última série (planeado e realizado).
export function adicionarSerie(sexId) {
  tocarExercicio(sexId);
  const ult = um('SELECT * FROM sessao_series WHERE sessao_exercicio_id = ? ORDER BY n DESC LIMIT 1', [sexId]);
  const n = (ult?.n || 0) + 1;
  // Se a última for de aquecimento, a carga vem da última série de trabalho (ou do plano).
  const ref = ult?.aquecimento
    ? um('SELECT carga_kg, carga_extra_kg FROM sessao_series WHERE sessao_exercicio_id = ? AND aquecimento = 0 ORDER BY n DESC LIMIT 1', [sexId]) ?? { carga_kg: ult.plan_carga_kg, carga_extra_kg: ult.plan_carga_kg }
    : ult;
  // Peso corporal: mesma carga extra, com o peso do cliente na data da sessão.
  const sx = um('SELECT sessao_id, exercicio_id FROM sessao_exercicios WHERE id = ?', [sexId]);
  const ex = cargaDoExercicio(sx.exercicio_id);
  const pc = ex.tipo_carga === 'peso_corporal' && (!ult || ehPC(ult)) ? instantaneo(pesoDaSessao(sx.sessao_id), ex.pct, ref?.carga_extra_kg || null) : null;
  return gravado(transacao(() => {
    const id = inserir('sessao_series', {
      sessao_exercicio_id: sexId, n,
      carga_kg: ref?.carga_kg ?? null, reps: ult?.reps ?? null, rpe: ult?.rpe ?? null, rir: ult?.rir ?? null,
      plan_descanso_seg: ult?.plan_descanso_seg ?? null, duracao_seg: ult?.duracao_seg ?? null, ...pc,
    });
    atualizarEstadoExercicio(sexId);
    return id;
  }));
}
export function apagarSerie(id) {
  tocarSerie(id);
  const sexId = escalar('SELECT sessao_exercicio_id FROM sessao_series WHERE id = ?', [id]);
  return gravado(transacao(() => {
    executar('DELETE FROM sessao_series WHERE id = ?', [id]);
    todos('SELECT id FROM sessao_series WHERE sessao_exercicio_id = ? ORDER BY n, id', [sexId]).forEach((r, i) =>
      executar('UPDATE sessao_series SET n = ? WHERE id = ?', [i + 1, r.id])
    );
    atualizarEstadoExercicio(sexId);
  }));
}
// Eliminar uma série no Modo Treino, com "Anular". Devolve uma cópia completa (série + etiquetas)
// para poder repô-la tal e qual. As restantes séries são renumeradas. Uma série eliminada deixa de
// existir: não conta para volume, 1RM, PRs, análise nem relatórios (todos são calculados das séries).
export function eliminarSerie(id) {
  const serie = um('SELECT * FROM sessao_series WHERE id = ?', [id]);
  if (!serie) return null;
  const etiquetas = todos('SELECT * FROM sessao_etiquetas WHERE serie_id = ?', [id]);
  apagarSerie(id);
  return { serie, etiquetas };
}
export function anularEliminacao({ serie, etiquetas }) {
  tocarExercicio(serie.sessao_exercicio_id);
  return gravado(transacao(() => {
    // Abre espaço na numeração e repõe a série no mesmo lugar (e com o mesmo id).
    executar('UPDATE sessao_series SET n = n + 1 WHERE sessao_exercicio_id = ? AND n >= ?', [serie.sessao_exercicio_id, serie.n]);
    inserir('sessao_series', serie);
    for (const t of etiquetas) inserir('sessao_etiquetas', t);
    atualizarEstadoExercicio(serie.sessao_exercicio_id);
  }));
}
// "Remover também do plano": tira (delta -1) ou repõe (+1) uma série na prescrição dessa semana.
// O plano nunca fica com 0 séries.
export function ajustarSeriesPlano(sexId, delta) {
  const r = um(
    `SELECT x.plano_exercicio_id, s.semana FROM sessao_exercicios x JOIN sessoes s ON s.id = x.sessao_id WHERE x.id = ?`,
    [sexId]
  );
  if (!r?.plano_exercicio_id || !r.semana) return false;
  const res = executar(
    'UPDATE plano_prescricoes SET series = series + ? WHERE plano_exercicio_id = ? AND semana = ? AND series + ? >= 1',
    [delta, r.plano_exercicio_id, r.semana, delta]
  );
  gravarAgora();
  return res.alteradas > 0;
}
export const seriesDoExercicio = (sexId) => escalar('SELECT COUNT(*) FROM sessao_series WHERE sessao_exercicio_id = ?', [sexId]);

export function saltarExercicio(sexId) {
  tocarExercicio(sexId);
  return gravado(transacao(() => {
    executar("UPDATE sessao_series SET estado = 'saltada' WHERE sessao_exercicio_id = ? AND estado = 'pendente'", [sexId]);
    atualizarEstadoExercicio(sexId);
  }));
}

// Exercício fora do plano: 1 série, pré-preenchida com a melhor série da última sessão (se houver).
export function adicionarExercicioSessao(sessaoId, exercicioId) {
  tocar(sessaoId);
  const s = um('SELECT cliente_id FROM sessoes WHERE id = ?', [sessaoId]);
  const { ultima } = historicoExercicio(s.cliente_id, exercicioId, sessaoId);
  const ref = ultima?.series.reduce((m, x) => (!m || (x.carga_kg || 0) > (m.carga_kg || 0) ? x : m), null);
  const ex = cargaDoExercicio(exercicioId);
  const pc = ex.tipo_carga === 'peso_corporal' ? instantaneo(pesoDaSessao(sessaoId), ex.pct, null) : null;
  const ordem = (escalar('SELECT MAX(ordem) FROM sessao_exercicios WHERE sessao_id = ?', [sessaoId]) ?? -1) + 1;
  return gravado(transacao(() => {
    const sexId = inserir('sessao_exercicios', { sessao_id: sessaoId, exercicio_id: exercicioId, ordem });
    inserir('sessao_series', { sessao_exercicio_id: sexId, n: 1, carga_kg: ref && !ehPC(ref) ? ref.carga_kg : null, reps: ref?.reps ?? null, rpe: ref?.rpe ?? null, duracao_seg: ref?.duracao_seg ?? null, ...pc });
    return sexId;
  }));
}
// Substituição: guarda o exercício original; mantém as séries (reps/RPE). A carga das pendentes passa a
// ser a da última sessão do novo exercício (ou vazia, se nunca o fez). Se o novo for de peso corporal, ficam
// só com as repetições. Numa sessão já terminada é uma correção: aplica-se também às séries feitas.
export function substituirExercicio(sexId, novoExercicioId) {
  tocarExercicio(sexId);
  const sx = um('SELECT * FROM sessao_exercicios WHERE id = ?', [sexId]);
  return gravado(transacao(() => {
    atualizar('sessao_exercicios', sexId, { exercicio_id: novoExercicioId, substitui_exercicio_id: sx.substitui_exercicio_id ?? sx.exercicio_id });
    const s = um('SELECT cliente_id, estado FROM sessoes WHERE id = ?', [sx.sessao_id]);
    const ultimas = cargasUltimaSessao(s.cliente_id, novoExercicioId, sx.sessao_id);
    const ex = cargaDoExercicio(novoExercicioId);
    const pc = ex.tipo_carga === 'peso_corporal';
    const peso = pc ? pesoDaSessao(sx.sessao_id) : null;
    for (const y of todos('SELECT * FROM sessao_series WHERE sessao_exercicio_id = ?', [sexId])) {
      const pendente = y.estado === 'pendente';
      if (pendente) atualizar('sessao_series', y.id, { plan_carga_kg: null, ...(pc ? { ...instantaneo(peso, ex.pct, null), peso_fixo: 0 } : { ...SEM_PC, carga_kg: ultimas(y.n) }) });
      else if (s.estado !== 'em_curso' && pc) atualizar('sessao_series', y.id, instantaneo(peso, ex.pct, ehPC(y) ? y.carga_extra_kg : null));
      else if (s.estado !== 'em_curso' && ehPC(y)) atualizar('sessao_series', y.id, { ...SEM_PC, carga_kg: null });
    }
  }));
}
// Mover sem partir superséries: dentro do grupo troca de lugar; na fronteira move o grupo inteiro.
export const moverExercicioSessao = (sexId, dir) => { tocarExercicio(sexId); return gravado(moverEmGrupos('sessao_exercicios', sexId, dir)); };
export const apagarExercicioSessao = (sexId) => { tocarExercicio(sexId); return gravado(apagarComGrupos('sessao_exercicios', sexId)); };
// Superséries no próprio treino (mesma lógica do plano; os dados continuam por exercício).
export const ligarExercicioAoSeguinte = (sexId) => { tocarExercicio(sexId); return gravado(ligarAoSeguinte('sessao_exercicios', sexId)); };
export const desligarExercicioDoSeguinte = (sexId) => { tocarExercicio(sexId); return gravado(desligarDoSeguinte('sessao_exercicios', sexId)); };
export const descansosGrupoSessao = (sessaoId, grupo, intra, ronda) => { tocar(sessaoId); return gravado(definirDescansosGrupo('sessao_exercicios', sessaoId, grupo, intra, ronda)); };
export const notaExercicio = (sexId, notas) => { tocarExercicio(sexId); return gravado(atualizar('sessao_exercicios', sexId, { notas: notas || null })); };

export function alternarEtiqueta(sessaoId, etiqueta, { sexId = null, serieId = null } = {}) {
  tocar(sessaoId);
  const existe = escalar(
    'SELECT id FROM sessao_etiquetas WHERE sessao_id = ? AND etiqueta = ? AND sessao_exercicio_id IS ? AND serie_id IS ?',
    [sessaoId, etiqueta, sexId, serieId]
  );
  if (existe) executar('DELETE FROM sessao_etiquetas WHERE id = ?', [existe]);
  else inserir('sessao_etiquetas', { sessao_id: sessaoId, etiqueta, sessao_exercicio_id: sexId, serie_id: serieId });
  gravarAgora();
  return !existe;
}

// ---------------------------------------------------------------- Cronómetro da sessão
export function pausarSessao(id) {
  tocar(id);
  executar('UPDATE sessoes SET pausado_desde = ? WHERE id = ? AND pausado_desde IS NULL', [agoraLocal(), id]);
  gravarAgora();
}
export function retomarSessao(id) {
  const s = um('SELECT * FROM sessoes WHERE id = ?', [id]);
  if (!s.pausado_desde) return;
  const pausa = Math.round((agoraMs() - new Date(s.pausado_desde).getTime()) / 1000);
  executar('UPDATE sessoes SET pausa_seg = pausa_seg + ?, pausado_desde = NULL WHERE id = ?', [Math.max(0, pausa), id]);
  gravarAgora();
}
export const atualizarSessao = (id, dados) => {
  tocar(id);
  atualizar('sessoes', id, dados);
  if (['estado', 'desconta_pacote', 'data'].some((k) => k in dados)) atribuirPacote(id);
  gravarAgora();
};
export const ligarAvaliacao = (sessaoId, avaliacaoId) => atualizarSessao(sessaoId, { avaliacao_id: avaliacaoId });

// ---------------------------------------------------------------- Resumo e fim
export function resumoSessao(s) {
  let feitas = 0, total = 0, volume = 0, rpeSoma = 0, rpeN = 0, semPeso = 0;
  const prs = [];
  for (const e of s.exercicios) {
    const hist = e.tipo_registo === 'resistencia' ? null : historicoExercicio(s.cliente_id, e.exercicio_id, s.id);
    const recordes = [];
    for (const x of e.series) {
      total++;
      if (x.estado !== 'feita') continue;
      feitas++;
      // Aquecimento: conta como série feita, mas não entra em volume, RPE médio nem recordes.
      if (x.aquecimento) continue;
      if (x.carga_kg > 0 && x.reps && x.qualidade >= 1) volume += x.carga_kg * x.reps;
      if (ehPC(x) && x.peso_corporal_kg == null) semPeso++;
      if (x.rpe) { rpeSoma += x.rpe; rpeN++; }
      const r = recordeDaSerie(x, hist);
      if (r) recordes.push(r);
    }
    if (recordes.length) prs.push({ exercicio: e.nome, ...melhorRecorde(recordes) });
  }
  const notas = [
    s.notas && { onde: 'Sessão', texto: s.notas },
    ...s.exercicios.flatMap((e) => [
      e.notas && { onde: e.nome, texto: e.notas },
      ...e.series.filter((x) => x.notas || x.dor).map((x) => ({ onde: `${e.nome} · série ${x.n}`, texto: [x.dor ? `Dor${x.dor_local ? ` (${x.dor_local})` : ''}` : '', x.notas].filter(Boolean).join(' — ') })),
    ]),
  ].filter(Boolean);
  return { duracao: decorridoSeg(s), feitas, total, semPeso, volume: Math.round(volume), prs, rpeMedio: rpeN ? Math.round((rpeSoma / rpeN) * 10) / 10 : null, notas };
}

// Séries que ficaram por fazer contam como saltadas (feitas vs planeadas fica correto). Devolve os ids.
function saltarPendentes(id) {
  const ids = todos(
    `SELECT y.id FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id WHERE x.sessao_id = ? AND y.estado = 'pendente'`, [id]
  ).map((r) => r.id);
  for (const y of ids) executar("UPDATE sessao_series SET estado = 'saltada' WHERE id = ?", [y]);
  todos('SELECT id FROM sessao_exercicios WHERE sessao_id = ?', [id]).forEach((r) => atualizarEstadoExercicio(r.id));
  return ids;
}
const LIMPAR_AUTO = { auto_fim: null, auto_rever: 0, auto_limite: null, auto_motivo: null, auto_saltadas: null, duracao_estimada: 0 };

// Termina o treino: grava como realizada (presença), tempo final e pacote.
// Se a app o tiver terminado sozinha segundos antes, vence esta versão manual (sem voltar a descontar:
// o pacote é uma ligação da sessão, não um contador). Devolve false se já estava terminado à mão.
export function terminarSessao(id, dados) {
  return transacao(() => {
    const s = um('SELECT * FROM sessoes WHERE id = ?', [id]);
    const autoPorRever = s?.auto_fim && s.auto_rever;
    if (!s || (s.estado !== 'em_curso' && !autoPorRever)) return false;
    const agora = agoraLocal();
    const duracao = decorridoSeg({ ...s, estado: 'em_curso' });
    saltarPendentes(id);
    atualizar('sessoes', id, {
      ...dados, ...LIMPAR_AUTO, estado: 'realizada', hora_fim: agora, duracao_seg: duracao, pausado_desde: null,
      desconta_pacote: dados.desconta_pacote ? 1 : 0,
    });
    atribuirPacote(id);
    gravarAgora();
    return true;
  });
}

// ---------------------------------------------------------------- Fim automático
export const seriesFeitas = (id) =>
  escalar("SELECT COUNT(*) FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id WHERE x.sessao_id = ? AND y.estado = 'feita'", [id]);

// Termina um treino que passou o limite. Idempotente: só atua se AINDA estiver em curso e fora do limite
// (chamar dentro de comDadosFrescos, que garante o estado mais recente entre separadores).
// Com séries feitas (ou reavaliação com ficha): realizada, com fim na última ação registada.
// Sem nada registado: 'cancelada' + auto_fim 'vazia' (sem presença nem desconto), para o treinador decidir.
export function terminarAutomatico(id, agora = agoraMs()) {
  return transacao(() => {
    const s = um('SELECT * FROM sessoes WHERE id = ?', [id]);
    if (!s || s.estado !== 'em_curso' || agora < limiteMs(s)) return null;
    const limite = agoraLocal(new Date(limiteMs(s)));
    const conta = seriesFeitas(id) > 0 || (s.tipo === 'reavaliacao' && s.avaliacao_id);
    const comum = {
      auto_rever: 1, auto_limite: limite, pausado_desde: null,
      auto_motivo: `Passaram ${duracaoPrevista(s)} min previstos + ${cfgFim().extra_min + (s.limite_extra_min || 0)} min extra sem terminar.`,
      auto_saltadas: JSON.stringify(saltarPendentes(id)),
    };
    if (!conta) {
      atualizar('sessoes', id, { ...comum, auto_fim: 'vazia', estado: 'cancelada', hora_fim: null, duracao_seg: null, desconta_pacote: 0, pacote_id: null });
      return { resultado: 'vazia' };
    }
    // Fim = última ação registada (nunca a hora do limite, para não inflacionar a duração e a carga interna).
    const ultimaSerie = escalar('SELECT MAX(y.concluida_em) FROM sessao_series y JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id WHERE x.sessao_id = ?', [id]);
    const fim = s.ultima_acao ?? ultimaSerie ?? s.hora_inicio;
    const seg = (a, b) => Math.round((new Date(b) - new Date(a)) / 1000);
    const pausa = (s.pausa_seg || 0) + (s.pausado_desde && s.pausado_desde < fim ? seg(s.pausado_desde, fim) : 0);
    atualizar('sessoes', id, {
      ...comum, auto_fim: 'terminada', estado: 'realizada', hora_fim: fim,
      duracao_seg: Math.max(60, seg(s.hora_inicio, fim) - pausa), duracao_estimada: 1,
    });
    atribuirPacote(id);
    return { resultado: 'terminada' };
  });
}
export const adiarLimite = (id, min) => gravado(executar("UPDATE sessoes SET limite_extra_min = limite_extra_min + ? WHERE id = ? AND estado = 'em_curso'", [min, id]));
export const definirDuracaoPrevista = (id, min) => gravado(atualizar('sessoes', id, { duracao_prevista_min: min }));
export const porRever = (clienteId = null) =>
  todos(`SELECT s.*, c.nome AS cliente_nome FROM sessoes s JOIN clientes c ON c.id = s.cliente_id WHERE s.auto_rever = 1 ${clienteId ? 'AND s.cliente_id = ?' : ''} ORDER BY s.data DESC, s.id DESC`, clienteId ? [clienteId] : []);
// Nome do estado para o treinador ("Treino não registado" = terminado sozinho sem séries).
export const nomeEstado = (s) => (s.auto_fim === 'vazia' && s.estado === 'cancelada' ? 'Treino não registado' : ESTADOS_SESSAO[s.estado]);
export const confirmarRevisao = (id) => gravado(atualizar('sessoes', id, { auto_rever: 0 }));

// Terminado por engano: volta a ficar em curso. Devolve a sessão ao pacote, repõe as séries que a app
// tinha saltado, conta o intervalo como pausa e dá um novo limite (agora + tempo extra).
export function reabrirTreino(id) {
  const ativa = sessaoEmCurso();
  if (ativa) throw new Error(`Já há um treino em curso (${ativa.cliente_nome}). Termina-o primeiro.`);
  transacao(() => {
    const s = um('SELECT * FROM sessoes WHERE id = ?', [id]);
    if (!s?.auto_fim) throw new Error('Só se podem reabrir treinos terminados automaticamente.');
    const agora = agoraMs();
    const inicio = s.inicio_ms ?? new Date(s.hora_inicio).getTime();
    const ate = s.hora_fim ? new Date(s.hora_fim).getTime() : inicio;
    for (const y of JSON.parse(s.auto_saltadas || '[]')) executar("UPDATE sessao_series SET estado = 'pendente' WHERE id = ? AND estado = 'saltada'", [y]);
    todos('SELECT id FROM sessao_exercicios WHERE sessao_id = ?', [id]).forEach((r) => atualizarEstadoExercicio(r.id));
    atualizar('sessoes', id, {
      ...LIMPAR_AUTO, estado: 'em_curso', inicio_ms: inicio, hora_fim: null, duracao_seg: null, pausado_desde: null,
      pausa_seg: (s.pausa_seg || 0) + Math.max(0, Math.round((agora - ate) / 1000)), ultima_acao: agoraLocal(),
      desconta_pacote: s.tipo === 'reavaliacao' ? 0 : 1, pacote_id: null,
      limite_extra_min: Math.max(0, Math.ceil((agora - inicio) / 60000) - duracaoPrevista(s)),
    });
  });
  gravarAgora();
}
export const apagarSessao = (id) => gravado(executar('DELETE FROM sessoes WHERE id = ?', [id]));

// "Cancelar treino" no Modo Treino: se veio de uma marcação, volta a ficar agendada na hora original
// (sem o registo feito); senão é apagado.
export function cancelarTreinoEmCurso(id) {
  const s = um('SELECT * FROM sessoes WHERE id = ?', [id]);
  if (!s?.agendada_para) return apagarSessao(id);
  transacao(() => {
    executar('DELETE FROM sessao_exercicios WHERE sessao_id = ?', [id]);
    atualizar('sessoes', id, {
      estado: 'agendada', data: s.agendada_para.slice(0, 10), hora_inicio: s.agendada_para, agendada_para: null,
      duracao_seg: duracaoPrevista(s) * 60, pausa_seg: 0, pausado_desde: null, inicio_ms: null, ultima_acao: null, limite_extra_min: 0,
    });
  });
  gravarAgora();
  return 'reagendada';
}

// Séries realizadas de um exercício do plano numa semana (usado pela progressão sugerida).
export function realizadoPlanoExercicio(peId, semana) {
  return todos(
    `SELECT ${CARGA_PLANO} AS carga_kg, y.reps, y.rpe, y.qualidade FROM sessao_series y
     JOIN sessao_exercicios x ON x.id = y.sessao_exercicio_id JOIN sessoes s ON s.id = x.sessao_id
     WHERE x.plano_exercicio_id = ? AND s.semana = ? AND s.estado = 'realizada' AND y.estado = 'feita' AND y.aquecimento = 0
       AND x.substitui_exercicio_id IS NULL`,
    [peId, semana]
  );
}
