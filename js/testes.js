// Testes automáticos (funções puras). Abrir testes.html no browser.
import { epley, forcaRelativa, assimetria, tanaka, zonasFC, idade, quedaFC, melhorTentativa } from './calc.js';
import { progredir, deload, sugerirSeguintes, ajustarComRealizado } from './progressao.js';
import { riegel, tempo5kDoTeste, zonasRitmoCorrida, metasHyrox, totalHyrox } from './ritmos.js';
import { lerTempo, tempo, lerNum } from './util.js';
import { interpretarCheckin } from './repo-motivacao.js';
import { gerarICS, nomeCalendario } from './ics.js';
import { DEFINICOES_PADRAO } from './catalogos.js';
import { limiteMs, nomeEstado } from './repo-sessoes.js';
import { destaques, contraste } from './cores.js';
import { grelhaValores } from './views/roleta.js';
import { escolherEquivalente, arredondarUnidades } from './equivalentes.js';
import { comparacaoSemanas } from './visao-cliente.js';
import { pontosComparaveis } from './analise.js';
import { validarSerie } from './validar-serie.js';
import { cargaTotal, comSinal, textoTotal, textoPeso, recordePC, instantaneo, extraDe, prValor, prGanho } from './peso-corporal.js';
import { normalizarGrupos, ligarSeguinte, desligarSeguinte, rotulosGrupos, rotulo, moverComGrupos, seguinteNoGrupo, descansoGrupo } from './superseries.js';

const resultados = [];
const perto = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;
function testar(nome, fn) {
  try {
    const r = fn();
    resultados.push({ nome, ok: r === true, detalhe: r === true ? '' : String(r) });
  } catch (e) {
    resultados.push({ nome, ok: false, detalhe: e.message });
  }
}
const igual = (obtido, esperado) => (JSON.stringify(obtido) === JSON.stringify(esperado) ? true : `obtido ${JSON.stringify(obtido)}, esperado ${JSON.stringify(esperado)}`);
const cfg = DEFINICOES_PADRAO.progressao;

// ---- Força
testar('Epley: 1 rep = própria carga', () => igual(epley(100, 1).valor, 100));
testar('Epley: 80 kg × 5 = 93,3 kg', () => igual(epley(80, 5).valor, 93.3));
testar('Epley: >10 reps marca baixa fiabilidade', () => igual(epley(60, 12).baixaFiabilidade, true));
testar('Epley: entradas inválidas → null', () => igual(epley(0, 5), null));
testar('Força relativa 81 ÷ 61,2 = 1,32', () => igual(forcaRelativa(81, 61.2), 1.32));
testar('Assimetria 25,3 vs 30,4 → 16,8% alerta, esq. mais fraco', () => igual((({ pct, ladoFraco, nivel }) => ({ pct, ladoFraco, nivel }))(assimetria(25.3, 30.4)), { pct: 16.8, ladoFraco: 'esq', nivel: 'alerta' }));
testar('Assimetria < 10% → ok', () => igual(assimetria(20, 21).nivel, 'ok'));
testar('Melhor tentativa de salto', () => igual(melhorTentativa([175, 180, null, 178]), 180));

// ---- Superséries
const L = (gs) => gs.map((g, i) => ({ id: i + 1, grupo_id: g }));
testar('Grupos: só seguidos ficam ligados; grupos de 1 desaparecem', () => igual([...normalizarGrupos(L([1, 1, null, 1, 2, 2, 2, 5])).values()], [1, 1, null, null, 2, 2, 2, null]));
testar('Ligar 1+2 e 2+3 → tri-série', () => igual(ligarSeguinte(ligarSeguinte(L([null, null, null, null]), 1), 2).map((e) => e.grupo_id), [1, 1, 1, null]));
testar('Desligar A1 de A2 numa tri-série → A2+A3 continuam ligados', () => igual([...normalizarGrupos(desligarSeguinte(L([1, 1, 1]), 1)).values()], [null, 1, 1]));
testar('Rótulos A1, A2, B1, B2', () => { const r = rotulosGrupos(L([1, 1, null, 2, 2])); return igual([1, 2, 4, 5].map((i) => rotulo(r.get(i))), ['A1', 'A2', 'B1', 'B2']); });
testar('Mover para fora de uma supersérie move o grupo inteiro', () => igual(moverComGrupos(L([null, 1, 1]), 1, 1), [2, 3, 1]));
testar('Mover dentro da supersérie troca A1/A2', () => igual(moverComGrupos(L([1, 1, null]), 2, -1), [2, 1, 3]));
testar('Alternância: A1 → A2 (a meio da ronda)', () => { const m = L([1, 1]); return igual((({ ex, volta }) => [ex.id, volta])(seguinteNoGrupo(m, 1, () => true)), [2, false]); });
testar('Alternância: A2 → A1 (fim da ronda)', () => { const m = L([1, 1]); return igual((({ ex, volta }) => [ex.id, volta])(seguinteNoGrupo(m, 2, () => true)), [1, true]); });
testar('Séries desiguais: A2 acabou → A1 continua sozinho', () => { const m = L([1, 1]); return igual(seguinteNoGrupo(m, 1, (x) => x.id === 1).ex.id, 1); });
testar('Descanso: a meio da ronda = entre exercícios (vazio = 0)', () => igual(descansoGrupo([{ id: 1 }, { id: 2, descanso_apos_seg: 120 }], { id: 1 }, false, 90, 60), 0));
testar('Descanso: fim da ronda = descanso da ronda', () => igual(descansoGrupo([{ id: 1, descanso_apos_seg: 15 }, { id: 2, descanso_apos_seg: 120 }], { id: 2 }, true, 90, 60), 120));
testar('Descanso: ronda sem valor → descanso da série', () => igual(descansoGrupo([{ id: 1 }, { id: 2, descanso_apos_seg: null }], { id: 2 }, true, 90, 60), 90));

// ---- Resumo semanal: equivalentes e comparação
const EQ = DEFINICOES_PADRAO.equivalentes;
testar('Equivalente: 2184 kg → entre 1 e 20 unidades, com "cerca de"', () => { const e = escolherEquivalente(EQ, 'peso', 2184, { semente: 0 }); return e && e.quantidade >= 1 && e.quantidade <= 20 && e.texto.includes('cerca de') ? true : JSON.stringify(e); });
testar('Equivalente: volume baixo (40 kg) usa um item leve', () => igual(escolherEquivalente(EQ, 'peso', 40, { semente: 3 })?.nome, 'Melancia'));
testar('Equivalente: abaixo do mínimo → não aparece', () => igual(escolherEquivalente(EQ, 'peso', 5), null));
testar('Equivalente: a mesma semana dá o mesmo item; semanas diferentes podem variar', () => {
  const a = (s) => escolherEquivalente(EQ, 'peso', 6000, { semente: s })?.nome;
  return a(5) === a(5) && new Set([0, 1, 2, 3].map(a)).size > 1 ? true : 'sem variação';
});
testar('Equivalente: 1 unidade usa o singular ("um cavalo")', () => igual(escolherEquivalente([{ nome: 'Cavalo', tipo: 'peso', valor: 500, singular: 'cavalo', plural: 'cavalos' }], 'peso', 520).texto, 'Levantaste no total o equivalente a cerca de um cavalo.'));
testar('Equivalente: arredonda a meias unidades abaixo de 3', () => igual([arredondarUnidades(1.3), arredondarUnidades(2.8), arredondarUnidades(7.4)], [1.5, 3, 7]));
testar('Comparação: mais treinos e mais volume → frases positivas', () => igual(comparacaoSemanas({ sessoes: 3, volume: 1100 }, { sessoes: 2, volume: 1000 }), ['Mais 1 treino do que na semana anterior 👏', 'Mais 10% de volume do que na semana anterior 📈']));
testar('Comparação: menos volume → linguagem neutra (sem "pior")', () => { const l = comparacaoSemanas({ sessoes: 2, volume: 800 }, { sessoes: 2, volume: 1000 }); return l.some((x) => /pior/i.test(x)) ? 'usa "pior"' : igual(l[1], 'Menos 20% de volume do que na semana anterior — recuperar também faz parte do plano.'); });
testar('Comparação: semana sem treinos → sem comparação', () => igual(comparacaoSemanas({ sessoes: 0, volume: 0 }, { sessoes: 3, volume: 900 }), []));

// ---- Fim automático
const CF = { ativo: true, extra_min: 30, aviso_min: 5, adiar_min: 15 };
testar('Limite: início + 60 previstos + 30 extra = 90 min', () => igual(limiteMs({ inicio_ms: 0, duracao_prevista_min: 60 }, CF) / 60000, 90));
testar('Limite: adiar 15 min soma ao limite', () => igual(limiteMs({ inicio_ms: 0, duracao_prevista_min: 45, limite_extra_min: 15 }, CF) / 60000, 90));
testar('Limite: as pausas não o adiam (tempo real)', () => igual(limiteMs({ inicio_ms: 0, duracao_prevista_min: 60, pausa_seg: 1800 }, CF) / 60000, 90));
testar('Estado: treino sem séries chama-se "Treino não registado"', () => igual([nomeEstado({ estado: 'cancelada', auto_fim: 'vazia' }), nomeEstado({ estado: 'cancelada' })], ['Treino não registado', 'Cancelada']));

// ---- Cores de destaque
const MARCAS = ['#1F2933', '#000000', '#FFFFFF', '#808080', '#FFD400', '#D7263D', '#2BB673', '#0B2545', '#F5C6D6', '#6A00F4'];
testar('Destaque: contraste AA em botões e texto, nos dois temas, para qualquer marca', () => {
  for (const m of MARCAS) {
    const d = destaques(m);
    const mins = [contraste(d.texto, d.fundo), contraste(d.claro, '#FFFFFF'), contraste(d.claro, '#F2F2F7'), contraste(d.escuro, '#1C1C1E'), contraste(d.escuro, '#0A0A0C')];
    if (Math.min(...mins) < 4.5) return `${m}: ${mins.map((x) => x.toFixed(2))}`;
  }
  return true;
});
testar('Destaque: marca quase preta dá uma cor viva', () => { const n = parseInt(destaques('#1F2933').fundo.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255]; return Math.max(...c) - Math.min(...c) > 150 || c.join(); });

// ---- Roleta de carga
const G = (o) => grelhaValores({ min: 0, max: 300, passo: 2.5, ...o });
testar('Roleta: 0–300 com passo 2,5 → 121 valores', () => igual([G({}).total, G({}).valor(16), G({}).valor(120)], [121, 40, 300]));
testar('Roleta: passo 1,25 dá 21,25 exato', () => igual(G({ passo: 1.25 }).valor(17), 21.25));
const volta = (g, v) => { const i = g.indice(v); return [g.valor(i - 1), g.valor(i), g.valor(i + 1)]; };
testar('Roleta: por defeito anda de 0,5 em 0,5', () => igual([DEFINICOES_PADRAO.modo_treino.passo_roleta_kg, ...volta(G({ passo: 0.5, ancora: 47.5 }), 47.5)], [0.5, 47, 47.5, 48]));
testar('Roleta: 72,3 fica exato e os passos contam a partir dele', () => igual(volta(G({ passo: 0.5, ancora: 72.3 }), 72.3), [71.8, 72.3, 72.8]));
testar('Roleta: 1,25 fica exato e continua a haver 0 (sem carga)', () => { const g = G({ passo: 0.5, ancora: 1.25 }); return igual([g.valor(0), g.valor(1), ...volta(g, 1.25)], [0, 0.25, 0.75, 1.25, 1.75]); });
testar('Roleta: assistência fora da grelha mantém o 0', () => { const g = grelhaValores({ min: -70, max: 200, passo: 0.5, ancora: -12.3 }); return igual([...volta(g, -12.3), g.valor(g.indice(0))], [-12.8, -12.3, -11.8, 0]); });
testar('Roleta: valor na grelha não cria item extra', () => igual(G({ passo: 0.5, ancora: 47.5 }).total, 601));
testar('Roleta: valor acima do máximo continua visível no fim', () => { const g = G({ ancora: 320 }); return igual([g.valor(g.total - 1), g.indice(320), g.valor(g.total - 2) <= 300], [320, g.total - 1, true]); });
testar('Roleta: máximo fora do passo não é ultrapassado', () => { const g = grelhaValores({ min: 0, max: 12, passo: 5 }); return igual([g.total, g.valor(2)], [3, 10]); });
testar('Roleta: índice e valor são inversos em todos os passos', () => [0.5, 1, 1.25, 2.5, 5].every((passo) => { const g = G({ passo, ancora: 33.3 }); return Array.from({ length: g.total }, (_, i) => i).every((i) => g.indice(g.valor(i)) === i); }) || 'falhou');

// ---- Peso corporal
testar('PC: 72,3 + 10 = 82,3 kg (com texto)', () => igual([cargaTotal(72.3, 100, 10), textoTotal(72.3, 100, 10)], [82.3, '72,3 kg + 10 kg = 82,3 kg']));
testar('PC: assistência de 20 kg → 52,3 kg', () => igual([cargaTotal(72.3, 100, -20), textoTotal(72.3, 100, -20)], [52.3, '72,3 kg − 20 kg = 52,3 kg']));
testar('PC: flexões a 65% de 72,3 kg = 47 kg', () => igual([cargaTotal(72.3, 65, null), textoPeso(72.3, 65)], [47, '65% de 72,3 kg = 47 kg']));
testar('PC: sem peso registado não há total', () => igual([cargaTotal(null, 100, 10), instantaneo(null, 65, null).carga_kg], [null, null]));
testar('PC: sinais +10 / −2,5 / 0', () => igual([comSinal(10), comSinal(-2.5), comSinal(0)], ['+10', '−2,5', '0']));
testar('PC: série antiga com carga conta-a como extra', () => igual([extraDe({ carga_kg: 5 }), extraDe({ peso_corporal_pct: 100, carga_kg: 77, carga_extra_kg: 5 })], [5, 5]));
const H = [{ extra: 0, reps: 8, valor: 91.6 }];
testar('Recorde PC: ganhar peso com as mesmas reps NÃO é recorde', () => igual(recordePC({ extra: 0, reps: 8, valor: 95 }, H), null));
testar('Recorde PC: mais uma rep é recorde, mesmo tendo emagrecido', () => igual(recordePC({ extra: 0, reps: 9, valor: 88 }, H), { tipo: 'reps', repsAnterior: 8 }));
testar('Recorde PC: +10 kg com 1RM maior é recorde de 1RM', () => igual(recordePC({ extra: 10, reps: 6, valor: 98.8 }, H), { tipo: 'rm', anterior: 91.6 }));
testar('Recorde PC: +5 kg com 1RM menor não é recorde', () => igual(recordePC({ extra: 5, reps: 1, valor: 77 }, H), null));
testar('Recorde PC: mais reps com assistência não bate as feitas sem ajuda', () => igual(recordePC({ extra: -20, reps: 8, valor: 66 }, H), null));
testar('Recorde PC: primeiro registo não é recorde', () => igual(recordePC({ extra: 0, reps: 8, valor: 90 }, []), null));
testar('Recorde PC: textos', () => igual([prValor({ tipo: 'reps', reps: 9, repsAnterior: 8, extra: 0 }), prGanho({ tipo: 'reps', reps: 9, repsAnterior: 8 }), prValor({ tipo: 'rm', valor: 98.8, extra: 10 })], ['9 repetições', '+1 rep', '98,8 kg']));
testar('PC: emagrecer com as mesmas reps não é perda de força', () => { const p = pontosComparaveis({ pc: true, pontos: [{ carga: 80, extra: 0, reps: 8, valor: 101.3 }, { carga: 75, extra: 0, reps: 8, valor: 95 }] }); return igual(p[0].valor, p[1].valor); });
const S = { reps: 8, rpe: 8, rir: null, qualidade: 2, dor: 0 };
testar('PC: assistência maior do que o peso é recusada', () => igual(validarSerie({ ...S, carga_extra_kg: -70, base: 61 }, false).ok, false));
testar('PC: grava a carga extra e nunca uma carga externa', () => { const c = validarSerie({ ...S, carga_extra_kg: -20, base: 61 }, false).campos; return igual([c.carga_extra_kg, 'carga_kg' in c], [-20, false]); });
testar('Comparação: semana antiga sem kg de peso corporal → compara só a carga externa', () => igual(comparacaoSemanas({ sessoes: 2, volume: 3000, volumeExterno: 1000 }, { sessoes: 2, volume: 1000, volumeExterno: 1000, pcReps: 40 })[1], 'Volume semelhante ao da semana anterior.'));

// ---- FC
testar('Tanaka 42 anos = 179 bpm', () => igual(tanaka(42), 179));
testar('Idade em anos completos', () => igual(idade('1990-10-20', '2026-10-19'), 35));
testar('Zonas Karvonen (179/58) Z2 = 131–143', () => { const z = zonasFC(179, 58, DEFINICOES_PADRAO.zonas_fc)[1]; return igual([z.bpmMin, z.bpmMax], [131, 143]); });
testar('Recuperação FC 184 → 152 = 32', () => igual(quedaFC(184, 152), 32));

// ---- Tempos e números
testar('lerTempo 14:30 = 870 s', () => igual(lerTempo('14:30'), 870));
testar('lerTempo 1:02:03 = 3723 s', () => igual(lerTempo('1:02:03'), 3723));
testar('lerTempo inválido (5:99) → null', () => igual(lerTempo('5:99'), null));
testar('tempo(825) = 13:45', () => igual(tempo(825), '13:45'));
testar('lerNum aceita vírgula', () => igual(lerNum('72,5'), 72.5));

// ---- Progressão
const base = { series: 3, reps_min: 6, reps_max: 8, carga_kg: 62.5, rpe: 7, rir: null, descanso_seg: 180 };
testar('Dupla progressão: 6 → 7 reps, mesma carga', () => { const p = progredir(base, 'forca', 'dupla', { rep_min: 6, rep_max: 8, inc_kg: 2.5 }, cfg); return igual([p.reps_min, p.carga_kg], [7, 62.5]); });
testar('Dupla progressão: no topo (8) → 6 reps e +2,5 kg', () => { const p = progredir({ ...base, reps_min: 8 }, 'forca', 'dupla', { rep_min: 6, rep_max: 8, inc_kg: 2.5 }, cfg); return igual([p.reps_min, p.carga_kg], [6, 65]); });
testar('+2,5% de carga: 65 → 67,5 kg', () => igual(progredir({ ...base, carga_kg: 65 }, 'forca', 'percentagem', { pct: 2.5 }, cfg).carga_kg, 67.5));
testar('+% com carga baixa sobe pelo menos um passo', () => igual(progredir({ ...base, carga_kg: 10 }, 'forca', 'percentagem', { pct: 2.5 }, cfg).carga_kg, 12.5));
testar('Deload: 3 séries → 2, 65 kg → 57,5 kg, RPE 7 → 5,5', () => { const p = deload({ ...base, carga_kg: 65 }, 'forca', cfg); return igual([p.series, p.carga_kg, p.rpe], [2, 57.5, 5.5]); });
testar('Depois do deload retoma a partir da última semana normal', () => {
  const s = sugerirSeguintes({ ...base, carga_kg: 60 }, 1, [{ semana: 2 }, { semana: 3, deload: 1 }, { semana: 4 }], 'forca', 'percentagem', { pct: 2.5 }, cfg);
  return igual([s[2].carga_kg, s[4].carga_kg], [62.5, 65]);
});
testar('Realizado: topo atingido → sobe carga', () => { const a = ajustarComRealizado(base, [8, 8, 8].map((r) => ({ reps: r, carga_kg: 62.5, rpe: 8, qualidade: 2 })), 'forca', 'dupla', { rep_min: 6, rep_max: 8 }); return igual([a.base.reps_min, a.travar], [8, false]); });
testar('Realizado: reps abaixo do alvo → repete', () => igual(ajustarComRealizado({ ...base, reps_min: 7 }, [{ reps: 5, carga_kg: 62.5, qualidade: 2 }], 'forca', 'dupla', { rep_min: 6, rep_max: 8 }).travar, true));
testar('Realizado: qualidade 0 é ignorada', () => igual(ajustarComRealizado(base, [{ reps: 8, carga_kg: 62.5, qualidade: 0 }], 'forca', 'dupla', {}).motivo, null));
testar('Resistência: +10% de duração (30 → 33 min)', () => igual(progredir({ duracao_min: 30, tipo_sessao: 'continuo' }, 'resistencia', 'volume', { pct: 10 }, cfg).duracao_min, 33));

// ---- Ritmos e Hyrox
testar('Riegel 3 km 13:45 → 5 km ≈ 23:38', () => (perto(riegel(825, 3000, 5000), 1418, 1) ? true : riegel(825, 3000, 5000)));
testar('Cooper 2600 m → 5 km estimados', () => (tempo5kDoTeste('cooper_12min', null, 2600) > 1300 ? true : 'valor inesperado'));
testar('Zonas de ritmo: Z2 = 5k + 60–90 s/km', () => { const z = zonasRitmoCorrida(284, DEFINICOES_PADRAO.zonas_ritmo_corrida)[1]; return igual([z.rapido, z.lento], [344, 374]); });
testar('Hyrox: metas escalam para o tempo-meta', () => { const ref = DEFINICOES_PADRAO.hyrox_referencias.open_ind.tempos; const m = metasHyrox(ref, 5400); return perto(totalHyrox(m.metas), 5400, 1) ? true : totalHyrox(m.metas); });

// ---- Check-in (WhatsApp)
testar('Check-in "4 3 1 5 dormi mal"', () => { const r = interpretarCheckin('4 3 1 5 dormi mal'); return igual([r.sono, r.energia, r.dor, r.alimentacao, r.notas, r.completo], [4, 3, 1, 5, 'dormi mal', true]); });
testar('Check-in com nomes e ordem trocada', () => { const r = interpretarCheckin('dor 2, sono 5, alimentação 3, energia 4 — tudo bem'); return igual([r.sono, r.energia, r.dor, r.alimentacao], [5, 4, 2, 3]); });
testar('Check-in incompleto é assinalado', () => igual(interpretarCheckin('5 4').completo, false));

// ---- Calendário
testar('.ics: estrutura e fim de linha CRLF', () => { const t = gerarICS([{ uid: 'a@b', inicio: '2026-10-20T07:00:00', titulo: 'Treino' }]); return t.startsWith('BEGIN:VCALENDAR\r\n') && t.includes('DTSTART:20261020T070000') && t.trim().endsWith('END:VCALENDAR') ? true : t; });
testar('.ics: escapa vírgulas e ponto e vírgula', () => (gerarICS([{ uid: 'x', dia: '2026-10-20', titulo: 'A, B; C' }]).includes('SUMMARY:A\\, B\\; C') ? true : 'sem escape'));
testar('Iniciais no calendário', () => igual(nomeCalendario('Ana Ribeiro (exemplo)', true), 'A. R.'));

// ---- Mostrar
const ok = resultados.filter((r) => r.ok).length;
document.getElementById('resumo').innerHTML = `<strong class="${ok === resultados.length ? 'ok' : 'erro'}">${ok}/${resultados.length} testes passaram</strong>`;
document.getElementById('tabela').innerHTML = resultados
  .map((r) => `<tr><td class="${r.ok ? 'ok' : 'erro'}">${r.ok ? '✓' : '✕'}</td><td>${r.nome}${r.detalhe ? `<br><code>${r.detalhe.replace(/</g, '&lt;')}</code>` : ''}</td></tr>`)
  .join('');
window.__testes = { ok, total: resultados.length, falhas: resultados.filter((r) => !r.ok) };
