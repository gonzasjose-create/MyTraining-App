// Componentes de interface partilhados.
import { html, raw, esc } from '../util.js';
import { icone } from '../icones.js';

export function cabecalho(titulo, { voltar = null, acoes = '' } = {}) {
  return html`<header class="cab">
    ${voltar ? raw(`<a class="voltar" href="#${esc(voltar)}" aria-label="Voltar">${icone('voltar')}</a>`) : ''}
    <h1>${titulo}</h1>
    <div class="cab-acoes">${raw(acoes)}</div>
  </header>`;
}

export const etiqueta = (texto, tipo = '') => html`<span class="tag ${tipo}">${texto}</span>`;

// Caixa de diálogo modal com formulário. onSubmit(form) devolve false para manter aberta.
// Fecha-se sempre por d.fechar() (não depender do evento "close", que nem todos os browsers disparam).
// No telemóvel abre como "folha" de baixo para cima: título e botões fixos, só o conteúdo desliza.
// semAcoes: sem a barra Cancelar/OK (ex.: menus de opções que fecham ao escolher).
export function dialogo(titulo, corpo, { onSubmit, onFechar, textoOk = 'Guardar', perigo = false, semAcoes = false } = {}) {
  const d = document.createElement('dialog');
  d.className = 'dialogo';
  d.innerHTML = html`<form method="dialog" novalidate>
    <div class="dialogo-cab"><h2>${titulo}</h2>
      <button type="button" class="dialogo-fechar" data-cancelar aria-label="Fechar">${icone('fechar')}</button></div>
    <div class="dialogo-corpo">${raw(corpo)}</div>
    ${semAcoes ? '' : html`<div class="dialogo-acoes">
      <button type="button" class="btn btn-sec" data-cancelar>Cancelar</button>
      <button type="submit" class="btn ${perigo ? 'btn-perigo' : ''}">${textoOk}</button>
    </div>`}
  </form>`;
  document.body.appendChild(d);
  const form = d.querySelector('form');
  let fechado = false;
  d.fechar = () => {
    if (fechado) return;
    fechado = true;
    if (d.open) d.close();
    d.remove();
    onFechar?.();
  };
  d.querySelectorAll('[data-cancelar]').forEach((b) => (b.onclick = () => d.fechar()));
  // Nos menus, tocar fora (no fundo escurecido) fecha. Nos formulários não, para não perder o que foi escrito.
  if (semAcoes) d.addEventListener('click', (ev) => { if (ev.target === d) d.fechar(); });
  d.addEventListener('cancel', (ev) => { ev.preventDefault(); d.fechar(); }); // tecla Esc
  d.addEventListener('close', () => d.fechar());
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (!onSubmit || onSubmit(form) !== false) d.fechar();
  };
  d.showModal();
  return d;
}

// Folha de ações (estilo iOS): grupos de linhas; tocar numa fecha a folha e executa-a.
// item: { texto, detalhe, icone, perigo, ligado (true/false → interruptor), fn }
export function folhaAcoes(titulo, grupos) {
  const itens = [];
  const linhaItem = (it) => {
    itens.push(it);
    return html`<button type="button" class="folha-item ${it.perigo ? 'perigo' : ''}" data-i="${itens.length - 1}" ${it.ligado != null ? raw(`role="switch" aria-checked="${it.ligado}"`) : ''}>
      ${it.icone ? icone(it.icone) : ''}<span>${it.texto}${it.detalhe ? html`<small>${it.detalhe}</small>` : ''}</span>${it.ligado != null ? raw('<i class="interruptor"></i>') : ''}</button>`;
  };
  const d = dialogo(titulo, html`${grupos.filter((g) => g.itens.some(Boolean)).map((g) => html`
    ${g.titulo ? html`<h3 class="folha-titulo">${g.titulo}</h3>` : ''}<div class="folha-grupo">${g.itens.filter(Boolean).map(linhaItem)}</div>`)}`, { semAcoes: true });
  d.classList.add('folha-acoes');
  d.querySelectorAll('.folha-item').forEach((b) => (b.onclick = () => { d.fechar(); itens[+b.dataset.i].fn(); }));
  return d;
}

export function confirmar(msg, { textoOk = 'Confirmar', perigo = true } = {}) {
  return new Promise((resolve) => {
    let ok = false;
    dialogo('Confirmar', html`<p>${msg}</p>`, { textoOk, perigo, onSubmit: () => { ok = true; }, onFechar: () => resolve(ok) });
  });
}

// Campo de formulário com etiqueta. tipo: text | number | date | textarea | select | checkbox.
export function campo(nome, rotulo, { tipo = 'text', valor = '', opcoes = null, ajuda = '', attrs = '', classe = '' } = {}) {
  const id = 'f_' + nome.replace(/\W/g, '_');
  let input;
  if (tipo === 'textarea') input = html`<textarea id="${id}" name="${nome}" rows="3" ${raw(attrs)}>${valor ?? ''}</textarea>`;
  else if (tipo === 'select')
    input = html`<select id="${id}" name="${nome}" ${raw(attrs)}>${(opcoes || []).map(([v, t]) =>
      raw(html`<option value="${v}" ${String(v) === String(valor ?? '') ? raw('selected') : ''}>${t}</option>`)
    )}</select>`;
  else if (tipo === 'checkbox')
    return html`<label class="campo campo-check ${classe}"><input type="checkbox" id="${id}" name="${nome}" ${valor ? raw('checked') : ''} ${raw(attrs)}> <span>${rotulo}</span>${ajuda ? raw(`<small>${esc(ajuda)}</small>`) : ''}</label>`;
  else {
    // Números usam inputmode decimal (teclado numérico no iPhone) e aceitam vírgula.
    const t = tipo === 'number' ? 'text' : tipo;
    const im = tipo === 'number' ? raw('inputmode="decimal"') : '';
    input = html`<input type="${t}" id="${id}" name="${nome}" value="${valor ?? ''}" ${im} ${raw(attrs)}>`;
  }
  return html`<div class="campo ${classe}"><label for="${id}">${rotulo}</label>${raw(input)}${ajuda ? raw(`<small>${esc(ajuda)}</small>`) : ''}</div>`;
}

export const vazio = (msg, acao = '') => html`<div class="vazio"><p>${msg}</p>${raw(acao)}</div>`;
