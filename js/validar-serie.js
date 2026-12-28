// Validação de uma série registada (função pura: usada no treino, na correção de sessões e nos testes).
import { lerTempo } from './util.js';

// Valida valores impossíveis; devolve { ok, erro, campos } prontos a gravar.
export function validarSerie(d, resist) {
  const erro = (m) => ({ ok: false, erro: m });
  const nan = (x) => x != null && isNaN(x);
  if (resist) {
    const dur = d.duracao_txt ? lerTempo(d.duracao_txt) : null;
    if (d.duracao_txt && dur == null) return erro('Duração inválida (usa m:ss ou h:mm:ss).');
    if (dur != null && (dur < 10 || dur > 6 * 3600)) return erro('Duração impossível (entre 0:10 e 6:00:00).');
    if (nan(d.distancia_km) || (d.distancia_km != null && (d.distancia_km <= 0 || d.distancia_km > 100))) return erro('Distância impossível (0–100 km).');
    if (nan(d.fc_media) || (d.fc_media != null && (d.fc_media < 40 || d.fc_media > 230))) return erro('FC média impossível (40–230 bpm).');
    if (nan(d.rpe) || (d.rpe != null && (d.rpe < 1 || d.rpe > 10))) return erro('RPE entre 1 e 10.');
    return { ok: true, campos: { duracao_seg: dur, distancia_m: d.distancia_km != null ? Math.round(d.distancia_km * 1000) : null, fc_media: d.fc_media != null ? Math.round(d.fc_media) : null, rpe: d.rpe, dor: d.dor, dor_local: d.dor ? d.dor_local : null, notas: d.notas } };
  }
  const comExtra = d.carga_extra_kg !== undefined; // peso corporal: carga extra (+) ou assistência (−)
  if (comExtra) {
    if (nan(d.carga_extra_kg) || Math.abs(d.carga_extra_kg ?? 0) > 200) return erro('Indica os kg da carga extra ou da assistência (até 200).');
    if (d.base != null && d.base + (d.carga_extra_kg || 0) <= 0) return erro('A assistência não pode ser igual ou superior ao peso corporal.');
  }
  if (nan(d.carga_kg) || (d.carga_kg != null && (d.carga_kg < 0 || d.carga_kg > 400))) return erro('Carga impossível (0 a 400 kg).');
  if (nan(d.reps) || (d.reps != null && (d.reps < 0 || d.reps > 100 || !Number.isInteger(d.reps)))) return erro('Repetições impossíveis (número inteiro de 0 a 100).');
  if (d.reps == null) return erro('Indica as repetições feitas.');
  if (nan(d.rpe) || (d.rpe != null && (d.rpe < 1 || d.rpe > 10 || (d.rpe * 2) % 1))) return erro('RPE entre 1 e 10, em passos de 0,5.');
  if (nan(d.rir) || (d.rir != null && (d.rir < 0 || d.rir > 10 || !Number.isInteger(d.rir)))) return erro('RIR inteiro entre 0 e 10.');
  return { ok: true, campos: { ...(comExtra ? { carga_extra_kg: d.carga_extra_kg } : { carga_kg: d.carga_kg }), reps: d.reps, rpe: d.rpe, rir: d.rir, qualidade: d.qualidade, aquecimento: d.aquecimento ? 1 : 0, dor: d.dor, dor_local: d.dor ? d.dor_local : null, notas: d.notas } };
}
