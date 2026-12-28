// Peso corporal: registar/atualizar o peso do cliente e escolher a carga extra ou a assistência de uma série.
import { pesoEm, def } from '../repo.js';
import { registarPeso, sessaoEmCurso, sincronizarPeso } from '../repo-sessoes.js';
import { todos, atualizar, transacao, gravarDefinicao } from '../db.js';
import { PESO_CORPORAL_NOVOS, PESO_CORPORAL_DUVIDA } from '../peso-corporal.js';
import { html, raw, normalizar, data, hojeISO, lerNum, numCarga, lerForm, Validador, mostrarErros, aviso } from '../util.js';
import { dialogo, campo } from './ui.js';

// Guarda na ficha com data; um treino em curso (ou séries que ficaram sem peso) atualiza-se logo.
export function dialogoPeso(clienteId, { dia = hojeISO(), onGuardado = () => {} } = {}) {
  const ant = pesoEm(clienteId, dia);
  dialogo(ant ? 'Atualizar peso' : 'Registar peso', html`
    <div class="grelha-2">
      ${campo('peso_kg', 'Peso corporal (kg)', { tipo: 'number', valor: '', attrs: 'autofocus' })}
      ${campo('data', 'Data', { tipo: 'date', valor: dia, attrs: `max="${hojeISO()}"` })}
    </div>
    <p class="ajuda">${ant ? `Último: ${numCarga(ant.peso_kg)} kg (${data(ant.data)}). ` : ''}Fica guardado na ficha do cliente. As séries já feitas mantêm o peso com que foram feitas.</p>`, {
    onSubmit(form) {
      const f = lerForm(form);
      const v = new Validador();
      const kg = v.numero('peso_kg', f.peso_kg, { min: 20, max: 300, obrigatorio: true, nome: 'Peso', unidade: 'kg' });
      const d = v.data('data', f.data, { obrigatorio: true });
      if (d && d > hojeISO()) v.erro('data', 'A data não pode ser no futuro.');
      if (!v.ok) return mostrarErros(form, v.erros), false;
      registarPeso(clienteId, d, Math.round(kg * 100) / 100);
      aviso('Peso guardado na ficha.');
      onGuardado();
    },
  });
}

// ---------------------------------------------------------------- Rever a lista de exercícios de peso corporal
// Nada muda antes de confirmar: até lá os exercícios continuam como carga externa.
export const listaPCPorRever = () => !def('peso_corporal_revisto');
export function dialogoReverPC(depois = () => {}) {
  const revisto = !listaPCPorRever();
  const exs = todos("SELECT id, nome, tipo_carga, peso_corporal_pct AS pct FROM exercicios WHERE tipo_registo = 'forca' AND ativo = 1 ORDER BY nome COLLATE NOCASE");
  const marcado = (e) => (revisto ? e.tipo_carga === 'peso_corporal' : e.tipo_carga === 'peso_corporal' || e.pct != null || e.nome in PESO_CORPORAL_NOVOS);
  const duvida = (e) => !marcado(e) && PESO_CORPORAL_DUVIDA.includes(e.nome);
  const linha = (e) => html`<li class="pc-linha" data-nome="${normalizar(e.nome)}"><label class="campo-check"><input type="checkbox" name="pc_${e.id}" ${marcado(e) ? raw('checked') : ''}> ${e.nome}</label>
    <span><input name="pct_${e.id}" inputmode="decimal" value="${String(e.pct ?? PESO_CORPORAL_NOVOS[e.nome] ?? 100).replace('.', ',')}" aria-label="% do peso em ${e.nome}"> %</span></li>`;
  const d = dialogo('Exercícios de peso corporal', html`
    <p>Nestes exercícios a app usa o peso do cliente e no treino registas só as repetições. A carga extra (colete) ou a assistência (banda) abre à mão. Confirma a lista:</p>
    <p class="ajuda">A percentagem é a parte do peso que o exercício desloca. O histórico já registado não é alterado.</p>
    <ul class="pc-lista">${exs.filter(marcado).map(linha)}</ul>
    ${exs.some(duvida) ? html`<h4>Em dúvida (não marcados)</h4><ul class="pc-lista">${exs.filter(duvida).map(linha)}</ul>` : ''}
    <details class="mais-filtros"><summary>Acrescentar outros exercícios</summary>
      <input type="search" id="q-pc" placeholder="Pesquisar…" aria-label="Pesquisar exercício">
      <ul class="pc-lista" id="pc-outros">${exs.filter((e) => !marcado(e) && !duvida(e)).map(linha)}</ul></details>`, {
    textoOk: 'Confirmar lista',
    onSubmit(form) {
      const f = lerForm(form);
      const v = new Validador();
      const novos = exs.map((e) => {
        const pc = f[`pc_${e.id}`];
        return { id: e.id, pc, pct: pc ? v.numero(`pct_${e.id}`, f[`pct_${e.id}`], { min: 5, max: 150, obrigatorio: true, nome: e.nome, unidade: '%' }) : null };
      });
      if (!v.ok) return mostrarErros(form, v.erros), false;
      transacao(() => {
        for (const n of novos) atualizar('exercicios', n.id, n.pc ? { tipo_carga: 'peso_corporal', peso_corporal_pct: n.pct } : { tipo_carga: 'externa' });
        gravarDefinicao('peso_corporal_revisto', true);
      });
      const s = sessaoEmCurso();
      if (s) sincronizarPeso(s.id);
      aviso(`${novos.filter((n) => n.pc).length} exercícios de peso corporal.`);
      depois();
    },
  });
  d.querySelector('#q-pc').oninput = (ev) => {
    const q = normalizar(ev.target.value.trim());
    d.querySelectorAll('#pc-outros li').forEach((li) => (li.hidden = !li.dataset.nome.includes(q)));
  };
}

// ---------------------------------------------------------------- Carga extra ou assistência
// Só repetições por defeito; a carga (colete/disco ou banda/máquina) só aparece se for escolhida.
export const camposCargaExtra = (extra, pre = '') => html`<div class="grelha-2">
  ${campo(`${pre}extra_tipo`, 'Carga', { tipo: 'select', valor: extra > 0 ? 'mais' : extra < 0 ? 'menos' : '', opcoes: [['', 'Só peso corporal'], ['mais', 'Com carga extra (+)'], ['menos', 'Com assistência (−)']] })}
  <div data-extra-de="${pre}extra_tipo">${campo(`${pre}extra_kg`, 'Quantos kg', { tipo: 'number', valor: extra ? Math.abs(extra) : '' })}</div></div>`;
export function ligarCargaExtra(raiz) {
  raiz.querySelectorAll('[data-extra-de]').forEach((w) => {
    const sel = raiz.querySelector(`[name="${w.dataset.extraDe}"]`);
    const sync = () => { w.hidden = !sel.value; };
    sel.addEventListener('change', sync);
    sync();
  });
}
// null = só peso corporal; NaN = número inválido ou em falta.
export function lerCargaExtra(f, pre = '') {
  const tipo = f[`${pre}extra_tipo`];
  if (!tipo) return null;
  const v = lerNum(f[`${pre}extra_kg`]);
  return v == null || isNaN(v) || v <= 0 ? NaN : tipo === 'menos' ? -v : v;
}
