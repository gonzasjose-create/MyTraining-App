// Separador "Treino": biblioteca de exercícios editável e templates de planos.
import * as rp from '../repo-planos.js';
import { listarPadroes } from '../repo.js';
import { escalar } from '../db.js';
import { CATEGORIAS_EXERCICIO, FAMILIAS_GRUPO, familiaDe } from '../catalogos.js';
import { html, raw, Validador, mostrarErros, lerForm, aviso, normalizar } from '../util.js';
import { cabecalho, etiqueta, dialogo, confirmar, campo, vazio } from './ui.js';
import { dialogoNovoPlano } from './planos.js';
import { dialogoReverPC } from './peso.js';

export function vistaTreino(el, { tab = 'exercicios' }) {
  el.innerHTML = html`
    ${cabecalho('Treino')}
    <nav class="separadores">
      <a href="#/treino?tab=exercicios" class="${tab === 'exercicios' ? 'ativo' : ''}">Exercícios</a>
      <a href="#/treino?tab=templates" class="${tab === 'templates' ? 'ativo' : ''}">Templates</a>
    </nav>
    <section id="corpo"></section>`;
  const sec = el.querySelector('#corpo');
  const recarregar = () => vistaTreino(el, { tab });
  (tab === 'templates' ? templates : exercicios)(sec, recarregar);
}

// ---------------------------------------------------------------- Biblioteca
function exercicios(sec, recarregar) {
  const lista = rp.listarBiblioteca({ incluirInativos: true }).map((e) => ({ ...e, familia: familiaDe(e.grupo_muscular) }));
  const padroes = listarPadroes();
  const familias = [...FAMILIAS_GRUPO.map(([f]) => f), 'Outros'].filter((f) => lista.some((e) => e.familia === f));
  let familia = '';

  sec.innerHTML = html`
    <div class="barra-filtros">
      <input type="search" id="q" placeholder="Pesquisar exercício…" aria-label="Pesquisar exercício">
      <button class="btn" id="novo" aria-label="Novo exercício">+ Novo</button>
    </div>
    <div class="chips chips-rolar" role="group" aria-label="Filtrar por grupo muscular">
      <button type="button" class="chip ativo" data-familia="">Todos <small>${lista.filter((e) => e.ativo).length}</small></button>
      ${familias.map((f) => html`<button type="button" class="chip" data-familia="${f}">${f} <small>${lista.filter((e) => e.ativo && e.familia === f).length}</small></button>`)}
    </div>
    <details class="mais-filtros"><summary>Mais filtros</summary>
      <select id="f-padrao" aria-label="Filtrar por padrão de movimento">
        <option value="">Todos os padrões de movimento</option>
        ${padroes.map((p) => html`<option value="${p.id}">${p.nome}</option>`)}
      </select>
      <label class="campo-check"><input type="checkbox" id="f-inativos"> Mostrar inativos</label>
    </details>
    <div id="lista">
      ${familias.map((f) => html`<section class="grupo-lista" data-grupo="${f}">
        <h3 class="grupo-titulo">${f}</h3>
        <ul class="lista">${lista.filter((e) => e.familia === f).map(
          (e) => html`<li data-texto="${normalizar(`${e.nome} ${e.grupo_muscular || ''} ${e.padrao_nome || ''} ${e.categoria || ''}`)}" data-padrao="${e.padrao_id ?? ''}" data-familia="${f}" data-ativo="${e.ativo}" ${e.ativo ? '' : raw('hidden')}>
            <button class="item item-botao item-compacto" data-id="${e.id}">
              <div class="item-principal"><strong>${e.nome}</strong>
                ${e.tipo_registo === 'resistencia' ? etiqueta('duração/zona', 'tag-resist') : ''}${e.tipo_carga === 'peso_corporal' ? etiqueta('peso corporal') : ''}${e.ativo ? '' : etiqueta('Inativo', 'tag-aviso')}
                <small class="item-linha2">${[e.grupo_muscular, e.padrao_nome, e.n_alternativas ? `${e.n_alternativas} alternativa(s)` : ''].filter(Boolean).join(' · ')}</small></div>
              <span class="item-sec" aria-hidden="true">›</span>
            </button>
          </li>`
        )}</ul></section>`)}
      <p class="ajuda centro" id="sem-resultados" hidden>Nenhum exercício encontrado.</p>
    </div>
    <p class="ajuda centro">${lista.length} exercícios na biblioteca.</p>
    <button type="button" class="btn btn-sec btn-largo" id="rever-pc">Exercícios de peso corporal (${lista.filter((e) => e.tipo_carga === 'peso_corporal').length}): rever lista</button>`;

  const filtrar = () => {
    const q = normalizar(sec.querySelector('#q').value.trim());
    const p = sec.querySelector('#f-padrao').value;
    const inat = sec.querySelector('#f-inativos').checked;
    let total = 0;
    sec.querySelectorAll('.grupo-lista').forEach((g) => {
      let n = 0;
      g.querySelectorAll('li').forEach((li) => {
        li.hidden = (q && !li.dataset.texto.includes(q)) || (p && li.dataset.padrao !== p) || (!inat && li.dataset.ativo === '0') || (familia && li.dataset.familia !== familia);
        if (!li.hidden) n++;
      });
      g.hidden = n === 0;
      total += n;
    });
    sec.querySelector('#sem-resultados').hidden = total > 0;
  };
  sec.querySelector('#q').oninput = filtrar;
  sec.querySelector('#f-padrao').onchange = filtrar;
  sec.querySelector('#f-inativos').onchange = filtrar;
  sec.querySelectorAll('.chips [data-familia]').forEach((b) => (b.onclick = () => {
    familia = b.dataset.familia;
    sec.querySelectorAll('.chips [data-familia]').forEach((x) => x.classList.toggle('ativo', x === b));
    filtrar();
  }));
  sec.querySelector('#rever-pc').onclick = () => dialogoReverPC(recarregar);
  sec.querySelector('#novo').onclick = () => dialogoExercicio(null, recarregar);
  sec.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => dialogoExercicio(+b.dataset.id, recarregar)));
}

export function dialogoExercicio(id, depois) {
  const e = id ? rp.obterExercicio(id) : null;
  const todos = rp.listarBiblioteca().filter((x) => x.id !== id);
  const padroes = listarPadroes();
  const grupos = rp.gruposMusculares();
  const alts = new Set(e?.alternativas || []);

  const d = dialogo(
    e ? 'Editar exercício' : 'Novo exercício',
    html`${campo('nome', 'Nome *', { valor: e?.nome })}
      <div class="grelha-2">
        ${campo('categoria', 'Categoria', { tipo: 'select', valor: e?.categoria || 'força', opcoes: CATEGORIAS_EXERCICIO.map((c) => [c, c]) })}
        ${campo('grupo_muscular', 'Grupo muscular', { valor: e?.grupo_muscular, attrs: 'list="dl-grupos" autocomplete="off"' })}
      </div>
      <datalist id="dl-grupos">${grupos.map((g) => html`<option value="${g}">`)}</datalist>
      <div class="grelha-2">
        ${campo('padrao_id', 'Padrão de movimento', { tipo: 'select', valor: e?.padrao_id ?? '', opcoes: [['', '— nenhum —'], ...padroes.map((p) => [p.id, p.nome]), ['novo', '+ Novo padrão…']] })}
        <div id="w-novo-padrao" hidden>${campo('novo_padrao', 'Nome do novo padrão', {})}</div>
      </div>
      <div class="grelha-2">
        ${campo('tipo_registo', 'Como se prescreve', { tipo: 'select', valor: e?.tipo_registo || 'forca', opcoes: [['forca', 'Séries · reps · carga'], ['resistencia', 'Duração · zona · ritmo']] })}
        <div id="w-ritmo">${campo('unidade_ritmo', 'Ritmo em', { tipo: 'select', valor: e?.unidade_ritmo ?? '', opcoes: [['', 'Sem ritmo'], ['km', 'min/km'], ['500m', 'min/500 m']] })}</div>
        <div id="w-tc">${campo('tipo_carga', 'Carga', { tipo: 'select', valor: e?.tipo_carga ?? 'externa', opcoes: [['externa', 'Externa (barra, halteres, máquina)'], ['peso_corporal', 'Peso corporal']], ajuda: 'Peso corporal: no treino registas só as repetições; a carga extra ou a assistência abre à mão.' })}</div>
        <div id="w-pc">${campo('peso_corporal_pct', '% do peso do cliente', { tipo: 'number', valor: e?.peso_corporal_pct ?? 100, attrs: 'inputmode="numeric"', ajuda: 'Pull-up ≈ 100, flexões ≈ 65. Mudar só afeta séries novas.' })}</div>
      </div>
      ${campo('notas_tecnicas', 'Notas técnicas', { tipo: 'textarea', valor: e?.notas_tecnicas })}
      <div class="campo"><label>Alternativas <small>(sugeridas quando este exercício está contraindicado)</small></label>
        <input type="search" id="q-alt" placeholder="Filtrar…" aria-label="Filtrar alternativas">
        <div class="lista-check" id="alts">
          ${[...todos].sort((a, b) => alts.has(b.id) - alts.has(a.id)).map(
            (x) => html`<label class="campo-check" data-nome="${x.nome.toLowerCase()}"><input type="checkbox" name="alt_${x.id}" ${alts.has(x.id) ? raw('checked') : ''}> ${x.nome}</label>`
          )}
        </div>
      </div>
      ${e ? campo('ativo', 'Ativo (aparece ao montar planos)', { tipo: 'checkbox', valor: e.ativo }) : ''}
      ${e ? html`<button type="button" class="btn btn-perigo btn-peq" id="remover">Remover exercício</button>` : ''}`,
    {
      onSubmit(form) {
        const f = lerForm(form);
        const v = new Validador();
        const nome = v.texto('nome', f.nome, { obrigatorio: true, max: 80, nome: 'Nome' });
        if (nome && escalar('SELECT COUNT(*) FROM exercicios WHERE nome = ? COLLATE NOCASE AND id <> ?', [nome, id ?? 0]))
          v.erro('nome', 'Já existe um exercício com este nome.');
        const pc = f.tipo_registo === 'forca' && f.tipo_carga === 'peso_corporal';
        const pcPct = pc ? v.numero('peso_corporal_pct', f.peso_corporal_pct, { min: 5, max: 150, obrigatorio: true, nome: 'Peso corporal', unidade: '%' }) : e?.peso_corporal_pct ?? null;
        let padrao_id = f.padrao_id ? +f.padrao_id || null : null;
        if (f.padrao_id === 'novo') {
          const np = v.texto('novo_padrao', f.novo_padrao, { obrigatorio: true, max: 60, nome: 'Nome do padrão' });
          if (np && escalar('SELECT COUNT(*) FROM padroes_movimento WHERE nome = ? COLLATE NOCASE', [np])) v.erro('novo_padrao', 'Esse padrão já existe.');
          if (v.ok) padrao_id = rp.criarPadrao(np);
        }
        if (!v.ok) return mostrarErros(form, v.erros), false;
        const dados = {
          nome, categoria: f.categoria, grupo_muscular: v.texto('grupo_muscular', f.grupo_muscular, { max: 60 }), padrao_id,
          tipo_registo: f.tipo_registo, unidade_ritmo: f.tipo_registo === 'resistencia' ? f.unidade_ritmo || null : null,
          notas_tecnicas: v.texto('notas_tecnicas', f.notas_tecnicas),
          tipo_carga: pc ? 'peso_corporal' : 'externa', peso_corporal_pct: pcPct,
        };
        if (e) dados.ativo = f.ativo;
        const alternativas = Object.keys(f).filter((k) => k.startsWith('alt_') && f[k]).map((k) => +k.slice(4));
        const novoId = rp.guardarExercicio(dados, alternativas, id);
        aviso('Exercício guardado.');
        depois?.(novoId);
      },
    }
  );
  const form = d.querySelector('form');
  const sync = () => {
    d.querySelector('#w-novo-padrao').hidden = form.padrao_id.value !== 'novo';
    d.querySelector('#w-ritmo').hidden = form.tipo_registo.value !== 'resistencia';
    d.querySelector('#w-tc').hidden = form.tipo_registo.value !== 'forca';
    d.querySelector('#w-pc').hidden = form.tipo_registo.value !== 'forca' || form.tipo_carga.value !== 'peso_corporal';
  };
  form.padrao_id.onchange = form.tipo_registo.onchange = form.tipo_carga.onchange = sync;
  sync();
  d.querySelector('#q-alt').oninput = (ev) => {
    const q = normalizar(ev.target.value.trim());
    d.querySelectorAll('#alts label').forEach((l) => (l.hidden = !normalizar(l.dataset.nome).includes(q)));
  };
  d.querySelector('#remover')?.addEventListener('click', async () => {
    d.fechar();
    if (!(await confirmar(`Remover "${e.nome}"? Se estiver usado em planos fica apenas inativo.`, { textoOk: 'Remover' }))) return;
    aviso(rp.removerExercicio(e.id) === 'apagado' ? 'Exercício apagado.' : 'Exercício usado em planos: ficou inativo.');
    depois?.();
  });
}

// ---------------------------------------------------------------- Templates
function templates(sec) {
  const ts = rp.listarTemplates();
  sec.innerHTML = html`
    <p class="ajuda">Templates são planos sem cliente, para reutilizar. Ao aplicar a um cliente, a app verifica as contraindicações dele.</p>
    <div class="barra-acoes-topo"><button class="btn" id="novo">+ Novo template</button></div>
    ${ts.length
      ? html`<ul class="lista">${ts.map(
          (t) => html`<li><a class="item" href="#/plano/${t.id}">
            <div class="item-principal"><strong>${t.nome}</strong>
              <div class="ajuda">${t.num_semanas} semanas · ${t.n_sessoes} sessão(ões)${t.objetivo ? ` · ${t.objetivo}` : ''}</div></div>
            <div class="item-sec">›</div></a></li>`
        )}</ul>`
      : vazio('Ainda não há templates. Cria um aqui ou guarda um plano de cliente como template.')}`;
  sec.querySelector('#novo').onclick = () => dialogoNovoPlano({ clienteId: null });
}
