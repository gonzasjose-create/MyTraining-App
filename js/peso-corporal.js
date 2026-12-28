// Exercícios de peso corporal: regras e textos (funções puras, sem base de dados nem HTML).
//
// Uma série "de peso corporal" guarda a fotografia do momento: peso do cliente (peso_corporal_kg), % que o
// exercício desloca (peso_corporal_pct) e a carga extra (carga_extra_kg: + colete/disco, − banda/máquina,
// NULL = nenhuma). carga_kg é sempre a carga TOTAL (NULL se o peso não for conhecido).
// peso_corporal_pct preenchido = série deste tipo. As séries anteriores a esta versão têm-no a NULL e
// nunca são alteradas: só se comparam as repetições, nunca os kg.
import { numCarga, num } from './util.js';

const r2 = (v) => Math.round(v * 100) / 100;

// % do peso do cliente que cada exercício desloca (sugestão; editável na biblioteca).
export const PESO_CORPORAL_PCT = {
  'Pull-up': 100, 'Chin-up': 100, 'Pull-up excêntrico': 100, 'Dips (paralelas)': 100,
  'Flexões com pés elevados': 70, 'Flexões': 65, 'Flexões diamante': 65, 'Remada invertida': 60,
  'Flexões inclinadas (mãos elevadas)': 50, 'Dips no banco': 50,
};
// Exercícios da biblioteca que ainda não tinham %: propostos na revisão.
export const PESO_CORPORAL_NOVOS = {
  'Pull-up assistido': 100, 'Pike push-up': 100, 'Handstand push-up': 100, 'Remada no TRX': 100, 'Agachamento pistol (assistido)': 100,
};
export const PESO_CORPORAL_DUVIDA = ['Nordic hamstring curl', 'Glute ham raise', 'Sissy squat', 'Step-down (descida controlada)'];

// ---------------------------------------------------------------- Carga
export const ehPC = (x) => x?.peso_corporal_pct != null;
export const baseCorporal = (peso, pct) => (peso == null ? null : r2((peso * (pct ?? 100)) / 100));
export const cargaTotal = (peso, pct, extra) => (peso == null ? null : r2((peso * (pct ?? 100)) / 100 + (extra || 0)));
// Colunas de uma série (ou teste) de peso corporal.
export const instantaneo = (peso, pct, extra) => ({
  peso_corporal_kg: peso ?? null, peso_corporal_pct: pct ?? 100, carga_extra_kg: extra ?? null, carga_kg: cargaTotal(peso, pct, extra),
});
// Carga extra para comparar: nas séries antigas, a carga que lá estivesse era a extra.
export const extraDe = (x) => (ehPC(x) ? x.carga_extra_kg : x.carga_kg) || 0;

// ---------------------------------------------------------------- Textos
export const comSinal = (v) => (v ? `${v > 0 ? '+' : '−'}${numCarga(Math.abs(v))}` : '0');
// "72,3 kg + 10 kg = 82,3 kg" · "72,3 kg − 20 kg = 52,3 kg"
export function textoTotal(peso, pct, extra) {
  const b = baseCorporal(peso, pct);
  if (b == null) return '';
  return extra ? `${numCarga(b)} kg ${extra > 0 ? '+' : '−'} ${numCarga(Math.abs(extra))} kg = ${numCarga(r2(b + extra))} kg` : `${numCarga(b)} kg`;
}
// "Peso corporal: 72,3 kg" ou "65% de 72,3 kg = 47 kg"
export const textoPeso = (peso, pct) =>
  peso == null ? '' : (pct ?? 100) === 100 ? `${numCarga(peso)} kg` : `${num(pct)}% de ${numCarga(peso)} kg = ${numCarga(baseCorporal(peso, pct))} kg`;
// Série curta: "+10 kg × 6", "6 reps", "40 kg × 6". p: { carga, reps, extra } (extra definido = peso corporal).
export const textoSerieCurto = (p) =>
  p.extra != null ? (p.extra ? `${comSinal(p.extra)} kg × ${p.reps}` : `${p.reps} reps`) : `${numCarga(p.carga)} kg × ${p.reps}`;

// ---------------------------------------------------------------- Recordes
// Uma série é recorde se nenhuma anterior teve carga extra E repetições iguais ou superiores e, além disso:
//  - 'reps': já houve séries com a mesma carga extra ou mais → são mais repetições do que nunca com essa carga;
//  - 'rm': tem mais carga extra do que nunca e o 1RM estimado (com a carga total) também é o maior.
// Assim, ganhar peso nunca dá um recorde por si só. atual/anteriores: { extra, reps, valor (1RM ou null) }.
export function recordePC(atual, anteriores) {
  if (!anteriores.length || !(atual.reps >= 1)) return null;
  const extra = atual.extra || 0;
  const iguais = anteriores.filter((p) => (p.extra || 0) >= extra);
  if (iguais.some((p) => p.reps >= atual.reps)) return null;
  if (iguais.length) return { tipo: 'reps', repsAnterior: Math.max(...iguais.map((p) => p.reps)) };
  const valores = anteriores.map((p) => p.valor).filter((v) => v != null);
  const melhor = valores.length ? Math.max(...valores) : null;
  return atual.valor != null && melhor != null && atual.valor > melhor ? { tipo: 'rm', anterior: melhor } : null;
}
// O melhor de vários recordes do mesmo exercício.
export const melhorRecorde = (lista) =>
  lista.reduce((m, p) => (!m || (p.valor ?? 0) > (m.valor ?? 0) || ((p.valor ?? 0) === (m.valor ?? 0) && p.reps > m.reps) ? p : m), null);

// Textos de um recorde, iguais em todos os ecrãs (treino, análise, relatórios, imagem e WhatsApp).
const comExtra = (p) => (!p.extra ? '' : p.extra > 0 ? ` com ${comSinal(p.extra)} kg` : ` com ${numCarga(-p.extra)} kg de ajuda`);
export const prValor = (p) => (p.tipo === 'reps' ? `${p.reps} repetições${comExtra(p)}` : `${num(p.valor)} kg`);
export const prGanho = (p) => (p.tipo === 'reps' ? `+${p.reps - p.repsAnterior} rep${p.reps - p.repsAnterior > 1 ? 's' : ''}` : `+${num(p.valor - p.anterior)} kg`);
export const prAntes = (p) => (p.tipo === 'reps' ? `${p.repsAnterior} reps` : `${num(p.anterior)} kg`);
export const prNota = (p) => (p.tipo === 'reps' ? 'mais repetições do que nunca' : p.extra != null ? '1RM est., com o peso corporal' : '1RM est.');
export const prPct = (p) => (p.tipo === 'reps' ? ((p.reps - p.repsAnterior) / p.repsAnterior) * 100 : ((p.valor - p.anterior) / p.anterior) * 100);
