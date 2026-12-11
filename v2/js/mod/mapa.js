// Mapa do Amazonas: condição (IRI), sinistros, obras ativas e investimento por município. [Claude] 23/11/2026
// Geometria: data/mapa.pmtiles (pipelines/mapa/gerar.py --tiles, robô semanal). Sem ele, cai para GeoJSON:
// data/mapa_malha.geojson (IBGE) + rodovias/ramais/hidrovias do Atlas Amazonas (carregados só quando ligados).
// Números: data/mapa_municipios.json, data/mapa_trechos.json, data/sinistros_analise.json, data/eobras.json.
// Os números entram por expressão "match" no navegador, então o .pmtiles só muda quando muda a geometria.
// v3 (acabamento): painel de camadas e legenda flutuantes sobre o mapa, escala em rampa rotulada, ficha diagramada.
// v4 [Proton] 11/12/2026 ("sala de situação"): mapa na altura da tela, resumo da camada em cards (modelo painel-dmob), busca de
// rodovia/município, legenda do IRI que isola classes, ficha lateral sem véu (o mapa segue clicável), faixa linear da condição
// por km, link da vista no endereço (?rod= ?km= ?mun= ?camada=), onde estou e tela cheia. Concepção: projetos/dmob/seinfra-hub/CONCEPCAO-v4-casca-e-mapa.md
import { talvez, contratos, municipios, historico, PUBLICO, RAIZ } from "../dados.js";
import { esc, num, brlCurto, semAcento } from "../fmt.js";
import { $, $$, fonte, chipSit, kpi } from "../ui.js";

const ML = "https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/";
const PMT = "https://cdn.jsdelivr.net/npm/pmtiles@3.2.1/dist/pmtiles.js";
const ATLAS = "https://leonzordhue.github.io/atlas-amazonas/geojson/";
// Basemap raster sem chave (Esri World Gray Canvas); CARTO exige chave.
const ESRI = t => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${t}_Gray_Base/MapServer/tile/{z}/{y}/{x}`;
const APELIDO = { "AM-151": "Carlos Braga", "AM-450": "Anel Sul" };  // CLAUDE.md: nomes históricos

// DNIT, Manual de Restauração de Pavimentos Asfálticos (IPR-720, 2006): condição do pavimento pelo IRI (m/km).
// Mesmos limites de pipelines/mapa/gerar.py (classe_iri). Cores = escala do levantamento em data/icm.json,
// clareada no tema escuro para manter contraste sobre o fundo escuro.
const IRI = [["Excelente", "até 1,9"], ["Bom", "1,9 a 2,7"], ["Regular", "2,7 a 3,5"], ["Ruim", "3,5 a 4,6"], ["Péssimo", "acima de 4,6"], ["Sem medição", ""]];
const IRI_LIM = ["1,9", "2,7", "3,5", "4,6"];
const COR_IRI = () => escuro() ? ["#3FB37A", "#8BCF6A", "#F5B544", "#F08C3A", "#F07A70", "#5B6777"] : ["#157347", "#4CAF50", "#F5A623", "#E8730C", "#C0392B", "#9AA5B5"];
// pública: só o cadastro das rodovias; a condição do pavimento (IRI) fica fora por enquanto (pedido do Paulo, 11/12/2026)
const CAMADAS = PUBLICO ? [["rodovias", "Rodovias estaduais"]]
  : [["iri", "Condição (IRI)"], ["sinistros", "Sinistros por km"], ["obras", "Obras ativas"], ["invest", "Investimento por município"]];
const EXTRAS = [["ramais", "Ramais", "RAMAIS_SEINFRA.geojson"], ["hidrovias", "Hidrovias", "HIDROVIAS.geojson"], ["federais", "Rodovias federais", "RODOVIAS_FEDERAIS.geojson"]];

const estado = { camada: "iri", porHab: false, extras: {}, tresD: false, off: new Set() };  // off: classes do IRI escondidas pela legenda
let mapa, libs;

function script(src) {
  return new Promise((ok, erro) => document.head.append(Object.assign(document.createElement("script"),
    { src, onload: ok, onerror: () => erro(new Error(`Não carregou ${src}`)) })));
}
const carregarLibs = () => libs ||= (async () => {
  document.head.insertAdjacentHTML("beforeend", `<link rel="stylesheet" href="${ML}maplibre-gl.css">`);
  await Promise.all([script(ML + "maplibre-gl.js"), script(PMT)]);
  maplibregl.addProtocol("pmtiles", new pmtiles.Protocol().tile);
})().catch(e => { libs = null; throw e; });

const escuro = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches; };
// sequenciais (claro -> escuro no tema claro; escuro -> claro no tema escuro)
const SEQ_AZUL = () => escuro() ? ["#1E3354", "#28508A", "#3A72C0", "#6FA0F0", "#B3CCF8"] : ["#DCE6F5", "#A9C1E6", "#6F95D0", "#3566B0", "#002D72"];
const SEQ_RISCO = ["#F7D79A", "#F5A623", "#E8730C", "#C0362C"];

// quebras por quantis dos valores > 0 (5 classes)
function quebras(vals) {
  const v = vals.filter(x => x > 0).sort((a, b) => a - b);
  if (!v.length) return [];
  return [0.2, 0.4, 0.6, 0.8].map(q => v[Math.min(v.length - 1, Math.floor(q * v.length))]);
}
const classe = (v, qs) => qs.filter(q => v > q).length;

// CSS no <head>: a gaveta da ficha fica fora do container do módulo
const CSS = `
.mapa-caixa { position: relative; height: calc(100vh - 300px); height: calc(100dvh - 300px); min-height: 520px; border: 1px solid var(--borda); border-radius: 10px; overflow: hidden; background: var(--sup-2); }
.mapa-caixa:fullscreen { height: 100%; border-radius: 0; border: 0; }
.mp-cab { margin-bottom: 14px; padding-bottom: 14px; }
/* resumo da camada: cards com filete de cor no topo (modelo painel-dmob); o número fica na cor do texto, o filete identifica */
.mp-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0 0 14px; }
.mp-kpi { position: relative; overflow: hidden; background: var(--sup); border: 1px solid var(--borda); border-radius: 10px; padding: 12px 16px; min-width: 0; }
.mp-kpi::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 3px; background: var(--k, var(--azul)); }
.mp-kpi .r { font-size: 12px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--tinta-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp-kpi .v { font: 600 1.55rem/1.2 var(--f-titulo); color: var(--tinta); margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp-kpi .v small { font: 500 .8rem var(--f-corpo); color: var(--tinta-3); margin-left: 4px; }
.mp-kpi .s { font-size: 12.5px; color: var(--tinta-3); margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* busca de rodovia ou município (combobox) */
.mp-busca { left: 10px; top: 10px; width: 300px; max-width: calc(100% - 70px); }
.mp-busca label { display: flex; align-items: center; gap: 8px; padding: 0 12px; cursor: text; }
.mp-busca label svg { width: 18px; height: 18px; flex: none; fill: none; stroke: var(--tinta-3); stroke-width: 1.8; stroke-linecap: round; }
.mp-busca input { flex: 1; min-width: 0; border: 0; background: transparent; padding: 10px 0; font-size: 14px; color: var(--tinta); outline: none; }
.mp-busca:focus-within { outline: 2px solid var(--foco); outline-offset: 1px; }
.mp-sug { list-style: none; margin: 0; padding: 4px; border-top: 1px solid var(--borda); max-height: 320px; overflow: auto; }
.mp-sug[hidden] { display: none; }
.mp-sug li { display: flex; align-items: baseline; gap: 8px; padding: 8px 10px; border-radius: 6px; cursor: pointer; font-size: 13.5px; color: var(--tinta-2); }
.mp-sug li b { font-weight: 600; color: var(--tinta); white-space: nowrap; }
.mp-sug li small { margin-left: auto; font-size: 12px; color: var(--tinta-3); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.mp-sug li[aria-selected="true"], .mp-sug li:hover { background: var(--azul-3); }
.mp-painel { top: 62px !important; max-height: calc(100% - 72px) !important; }
/* legenda do IRI: cada classe é um botão (mostra/esconde) com km e % da malha levantada */
.mp-cls { display: grid; gap: 1px; margin: 0 -6px; }
.mp-cls button { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto 3.2em; gap: 8px; align-items: center; width: 100%; border: 0; background: none; text-align: left; padding: 5px 6px; border-radius: 4px; font-size: 12.5px; color: var(--tinta-2); cursor: pointer; }
.mp-cls button:hover { background: var(--sup-2); }
.mp-cls button i { width: 16px; height: 9px; border-radius: 2px; }
.mp-cls button small { color: var(--tinta-3); margin-left: 5px; font-size: 12px; }
.mp-cls .km { text-align: right; color: var(--tinta); font-variant-numeric: tabular-nums; }
.mp-cls .pc { text-align: right; color: var(--tinta-3); font-variant-numeric: tabular-nums; }
.mp-cls button[aria-pressed="false"] { color: var(--tinta-3); text-decoration: line-through; }
.mp-cls button[aria-pressed="false"] i { background: transparent !important; outline: 1.5px dashed var(--tinta-3); outline-offset: -1.5px; }
/* ficha lateral dentro do mapa: sem véu, o mapa continua clicável */
.mp-lado { position: absolute; z-index: 3; top: 10px; right: 10px; bottom: 10px; width: min(420px, calc(100% - 20px)); background: var(--sup); color: var(--tinta-2); border: 1px solid var(--borda-2); border-radius: 10px; box-shadow: 0 2px 14px rgba(0,23,61,.14); overflow: auto; padding: 14px 18px 24px; transform: translateX(calc(100% + 24px)); visibility: hidden; transition: transform .2s ease, visibility 0s .2s; overscroll-behavior: contain; }
.mp-lado.aberta { transform: none; visibility: visible; transition: transform .2s ease; }
.mp-lado .mp-fechar { float: right; margin: 0 0 6px 10px; }
.mapa-caixa .maplibregl-ctrl-top-right { transition: right .2s ease; }
.mapa-caixa.com-ficha .maplibregl-ctrl-top-right { right: 432px; }
.mapa-caixa.com-ficha .mp-leg { display: none; }  /* a ficha já traz a distribuição por classe; o mapa fica livre */
.mp-lado h2:focus { outline: none; }
.mp-lado .mp-ficha .g-kpi { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.mp-lado .mp-ficha .kpi { padding: 10px 10px 12px; min-width: 0; }
.mp-lado .mp-ficha .kpi .val { font-size: 1rem; line-height: 1.3; }
/* faixa linear (diagrama unifilar) da condição por km */
.mp-faixa { margin: 12px 0 2px; }
.mp-faixa svg { display: block; width: 100%; height: 30px; border-radius: 3px; background: var(--sup-3); cursor: crosshair; }
.mp-faixa rect:hover { opacity: .65; }
.mp-regua { position: relative; height: 18px; margin-top: 3px; font-size: 12px; color: var(--tinta-3); font-variant-numeric: tabular-nums; }
.mp-regua span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
.mp-regua span:first-child { transform: none; }
.mp-regua span:last-child { transform: translateX(-100%); }
.mp-faixa-info { margin: 4px 0 0; min-height: 1.5em; font-size: 13px; color: var(--tinta-2); }
.mp-dist { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto 3.2em; gap: 5px 10px; align-items: center; margin-top: 10px; font-size: 13px; }
.mp-dist i { width: 16px; height: 9px; border-radius: 2px; }
.mp-dist small { color: var(--tinta-3); margin-left: 5px; font-size: 12px; }
.mp-dist b { text-align: right; font-weight: 600; color: var(--tinta); font-variant-numeric: tabular-nums; }
.mp-dist .pc { text-align: right; color: var(--tinta-3); font-variant-numeric: tabular-nums; }
@media (max-width: 1100px) { .mp-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 700px) {
  .mp-busca { right: 64px; width: auto; max-width: none; }
  .mp-lado .mp-ficha .g-kpi { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .mp-lado .mp-ficha .kpi:last-child:nth-child(odd) { grid-column: 1 / -1; }
  .mp-cls .pc, .mp-cls button small { display: none; }
  .mp-cls button { grid-template-columns: 16px minmax(0, 1fr) auto; }
  .mp-lado { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 62%; border-radius: 14px 14px 0 0; transform: translateY(calc(100% + 10px)); }
  .mapa-caixa.com-ficha .maplibregl-ctrl-top-right { right: 0; }
  .mapa-caixa.com-ficha .mp-leg { display: none; }
}
.mapa-caixa .maplibregl-map { position: absolute; inset: 0; }
.mapa-caixa .maplibregl-ctrl-group { border-radius: var(--raio); box-shadow: none; border: 1px solid var(--borda-2); }
.mapa-caixa .maplibregl-ctrl-group { background: var(--sup); }
.mapa-caixa .maplibregl-ctrl-group button + button { border-top-color: var(--borda); }
:root[data-theme="dark"] .mapa-caixa .maplibregl-ctrl-icon, .mapa-caixa .maplibregl-ctrl-attrib-button { filter: invert(.88); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .mapa-caixa .maplibregl-ctrl-icon, .mapa-caixa .maplibregl-ctrl-attrib-button { filter: invert(.88); } }
#mapa .maplibregl-ctrl-attrib { background: var(--sup); opacity: .85; color: var(--tinta-3); font-size: 12px; }
#mapa .maplibregl-ctrl-attrib a { color: inherit; }
#mapa .maplibregl-ctrl-scale { font-size: 12px; background: var(--sup); color: var(--tinta-2); border-color: var(--tinta-3); opacity: .9; }
.mp-flut { position: absolute; z-index: 2; background: var(--sup); color: var(--tinta-2); border: 1px solid var(--borda-2); border-radius: var(--raio); box-shadow: 0 2px 10px rgba(0,23,61,.10); }
.mp-painel { left: 10px; top: 10px; width: 236px; max-height: calc(100% - 20px); overflow: auto; }
.mp-painel summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px; padding: 9px 12px; font: 600 13px var(--f-titulo); color: var(--tinta); }
.mp-painel summary::-webkit-details-marker { display: none; }
.mp-painel summary::after { content: ""; margin-left: auto; width: 7px; height: 7px; border: solid var(--tinta-3); border-width: 0 1.5px 1.5px 0; transform: translateY(-2px) rotate(45deg); flex: none; }
.mp-painel[open] summary::after { transform: translateY(2px) rotate(-135deg); }
.mp-painel summary small { font: 400 12px var(--f-corpo); color: var(--tinta-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-painel[open] summary small { display: none; }
.mp-corpo { padding: 2px 8px 10px; border-top: 1px solid var(--borda); }
.mp-rot { font-size: 12px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--tinta-3); margin: 10px 4px 4px; }
.mp-opcoes { display: grid; gap: 1px; }
.mp-opcoes[hidden], .mp-rot[hidden] { display: none; }
.mp-opcoes button { display: flex; align-items: center; gap: 9px; width: 100%; text-align: left; border: 0; background: none; padding: 7px 8px; border-radius: 4px; font-size: 13.5px; color: var(--tinta-2); cursor: pointer; }
.mp-opcoes button::before { content: ""; box-sizing: border-box; width: 13px; height: 13px; border-radius: 50%; border: 1.5px solid var(--borda-2); flex: none; }
.mp-opcoes button:hover { background: var(--sup-2); color: var(--tinta); }
.mp-opcoes button[aria-pressed="true"] { background: var(--azul-3); color: var(--azul); font-weight: 600; }
.mp-opcoes button[aria-pressed="true"]::before { border: 4px solid var(--azul); }
.mp-painel .seg { display: flex; margin: 6px 4px 2px; }
.mp-painel .seg button { flex: 1; padding: 6px 8px; font-size: 12.5px; }
.mp-extra { display: flex; gap: 9px; align-items: center; padding: 6px 8px; font-size: 13.5px; cursor: pointer; border-radius: 4px; }
.mp-extra:hover { background: var(--sup-2); }
@media (pointer: coarse) { .mp-extra { min-height: 44px; } }
.mp-extra input { accent-color: var(--azul); margin: 0; width: 14px; height: 14px; }
.mp-leg { right: 10px; bottom: 30px; width: 296px; transition: right .2s ease; max-width: calc(100% - 20px); padding: 10px 14px 10px; font-size: 12px; }
.mp-leg b { display: block; color: var(--tinta); font: 600 12.5px var(--f-titulo); margin-bottom: 8px; }
.mp-leg b small { display: block; font: 400 12px var(--f-corpo); color: var(--tinta-3); margin-top: 1px; }
.mp-cores { display: flex; gap: 1px; height: 10px; border-radius: 2px; overflow: hidden; }
.mp-cores i { flex: 1; }
.mp-lims { position: relative; height: 16px; margin-top: 4px; font-variant-numeric: tabular-nums; color: var(--tinta-2); font-size: 12px; }
.mp-lims span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
.mp-lims span::before { content: ""; position: absolute; left: 50%; top: -4px; height: 3px; border-left: 1px solid var(--tinta-3); }
.mp-nomes { display: flex; font-size: 12px; color: var(--tinta-3); margin-top: 1px; }
.mp-nomes span { flex: 1; min-width: 0; text-align: center; white-space: nowrap; }
.mp-sw { display: flex; align-items: center; gap: 7px; margin: 4px 0 0; color: var(--tinta-2); }
.mp-sw i { flex: none; width: 16px; height: 9px; border-radius: 2px; }
.mp-sw i.lin { height: 3px; }
.mp-sep { height: 1px; background: var(--borda); margin: 8px 0 6px; }
.mp-leg p { margin: 7px 0 0; color: var(--tinta-3); font-size: 12px; line-height: 1.4; }
@media (max-width: 700px) {
  .mapa-caixa { height: calc(100vh - 72px); height: calc(100dvh - 72px); min-height: 420px; }
  .mp-painel { width: min(236px, calc(100% - 64px)); }
  .mp-leg { width: auto; right: 10px; bottom: 34px; }
  .mapa-caixa .maplibregl-ctrl-scale { display: none; }
  .mp-leg p { display: none; }
}
.mp-ficha .mp-sobre { display: block; font-size: 12px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--ouro-2); margin: 6px 0 4px; }
.mp-ficha h2 { font-size: 1.4rem; }
.mp-ficha h2 small { font: 400 .68em var(--f-corpo); color: var(--tinta-3); margin-left: 6px; }
.mp-ficha .mp-intro { margin: 6px 0 0; color: var(--tinta-2); font-size: 14px; }
.mp-ficha .g-kpi { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); margin: 16px 0 4px; }
.mp-ficha .kpi { padding: 12px 14px 14px; }
.mp-ficha .kpi .val { font-size: 1.35rem; }
.mp-ficha h3 { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 22px 0 2px; padding-bottom: 6px; border-bottom: 2px solid var(--azul); font-size: .8rem; letter-spacing: .05em; text-transform: uppercase; }
.mp-ficha h3 span { font: 400 12.5px var(--f-corpo); color: var(--tinta-3); text-transform: none; letter-spacing: 0; }
.mp-ficha dl.ficha { margin: 10px 0 0; }
.mp-lista { list-style: none; margin: 0; padding: 0; }
.mp-lista li { padding: 10px 0; border-bottom: 1px solid var(--borda); }
.mp-lista .l1 { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
.mp-lista .l1 b { color: var(--tinta); font-weight: 600; }
.mp-lista .l1 .v { margin-left: auto; font: 600 13.5px var(--f-titulo); color: var(--tinta); white-space: nowrap; }
.mp-lista p { margin: 3px 0 0; font-size: 13px; color: var(--tinta-3); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mp-ficha .mp-vazio { color: var(--tinta-3); font-size: 14px; margin: 10px 0; }
.mp-ficha .mp-acao { margin-top: 20px; }
.mp-classe { display: inline-flex; align-items: center; gap: 6px; }
.mp-classe i { width: 11px; height: 11px; border-radius: 2px; flex: none; }
`;

export async function render(el, params) {
  mapa?.remove(); mapa = null;
  if (!document.getElementById("mapa-css")) document.head.append(Object.assign(document.createElement("style"), { id: "mapa-css", textContent: CSS }));
  el.innerHTML = `<div class="carregando">Carregando o mapa…</div>`;
  // versão pública não baixa sinistros nem contratos; usa o levantamento (icm) e o cadastro das rodovias
  const [_, mun, tr, an, ct, temTiles, hist, icm, info] = await Promise.all([
    carregarLibs(), talvez("mapa_municipios"), talvez("mapa_trechos"), PUBLICO ? null : talvez("sinistros_analise"), PUBLICO ? { lista: [] } : contratos(),
    fetch(`${RAIZ}data/mapa.pmtiles`, { method: "HEAD" }).then(r => r.ok).catch(() => false), PUBLICO ? null : historico().catch(() => null),
    null, talvez("rodovias_info")]);  // cadastro nas duas versões: nomes na busca
  if (PUBLICO) { estado.camada = "rodovias"; estado.rodVis ??= true; }
  if (params?.get("camada") && CAMADAS.some(c => c[0] === params.get("camada"))) estado.camada = params.get("camada");

  const M = mun?.municipios || {};
  const obrasRod = PUBLICO ? {} : tr?._meta?.obras_por_rodovia || {};
  const ctPor = new Map(ct.lista.map(c => [c.id, c]));
  const munsEo = [...new Set(ct.lista.flatMap(municipios))];
  const rodAn = an?.rodovias || {};
  const largo = matchMedia("(min-width: 701px)").matches;

  el.innerHTML = `
    <div class="cab mp-cab"><div><h1>Mapa do Amazonas</h1>
      <p>${PUBLICO ? "Rodovias estaduais do Amazonas no cadastro da SEINFRA. Clique numa rodovia ou num município para ver os dados." : "Condição das rodovias estaduais, sinistros, obras ativas e investimento da SEINFRA por município. Clique num trecho, rodovia ou município para ver a ficha."}</p></div>
      <div class="fontes">${fonte("municípios", mun?._meta?.gerado_em?.slice(0, 10) || "—")}${fonte("trechos", tr?._meta?.gerado_em?.slice(0, 10) || "—")}${fonte("geometria", temTiles ? "PMTiles" : "GeoJSON")}</div></div>
    ${mun && tr ? "" : `<div class="aviso" style="margin-bottom:16px">${PUBLICO ? "<b>Parte dos dados do mapa está indisponível no momento.</b> Por enquanto aparecem só os traçados." : `<b>Dados do mapa ainda não gerados.</b> Rode o robô "Mapa (semanal)" (pipelines/mapa/gerar.py); por enquanto aparecem só as geometrias.`}</div>`}
    <div class="mp-kpis" id="kpis" aria-live="polite"></div>
    <div class="mapa-caixa"><div id="mapa"></div>
      <div class="mp-flut mp-busca" role="search">
        <label><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          <span class="sr">Buscar rodovia ou município</span>
          <input id="mpBusca" type="text" autocomplete="off" spellcheck="false" placeholder="Buscar rodovia ou município"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="mpSug"></label>
        <ul class="mp-sug" id="mpSug" role="listbox" aria-label="Sugestões" hidden></ul>
      </div>
      <aside class="mp-lado" id="lado" aria-label="Ficha"></aside>
      <details class="mp-flut mp-painel" id="painel"${largo ? " open" : ""}>
        <summary>Camadas <small id="painelAtual"></small></summary>
        <div class="mp-corpo">
          <div class="mp-rot" id="rotTema"${CAMADAS.length < 2 ? " hidden" : ""}>Tema do mapa</div>
          <div class="mp-opcoes" id="fCamada" role="group" aria-labelledby="rotTema"${CAMADAS.length < 2 ? " hidden" : ""}>${CAMADAS.map(([v, r]) => `<button type="button" data-v="${v}" aria-pressed="${estado.camada === v}">${r}</button>`).join("")}</div>
          <div class="seg" id="fHab" role="group" aria-label="Medida do investimento"${estado.camada === "invest" ? "" : ' style="display:none"'}><button type="button" data-v="" aria-pressed="${!estado.porHab}">Valor total</button><button type="button" data-v="1" aria-pressed="${estado.porHab}">Por habitante</button></div>
          ${PUBLICO ? `<div class="mp-rot">Camadas do mapa</div><label class="mp-extra"><input type="checkbox" id="fRod" ${estado.rodVis ? "checked" : ""}> Rodovias estaduais</label>` : `<div class="mp-rot">Sobrepor</div>`}
          ${EXTRAS.map(([v, r]) => `<label class="mp-extra"><input type="checkbox" data-x="${v}" ${estado.extras[v] ? "checked" : ""}> ${r}</label>`).join("")}
          ${matchMedia("(hover: hover)").matches ? `<div class="mp-rot">Visualização</div>
          <label class="mp-extra" title="Inclina o mapa; o município sob o mouse sobe em relevo"><input type="checkbox" id="f3d" ${estado.tresD ? "checked" : ""}> Visão em 3D (relevo)</label>` : ""}
        </div>
      </details>
      <div class="mp-flut mp-leg" id="leg" aria-live="polite"></div>
    </div>
    <details class="secao cartao"><summary style="padding:14px 18px;cursor:pointer;font-weight:600;color:var(--tinta)">Métodos e fontes</summary>
      <div class="corpo"><dl class="ficha">
        ${PUBLICO ? `<dt>Rodovias estaduais</dt><dd>Traçado, extensão e municípios atravessados conforme o cadastro de rodovias estaduais da SEINFRA-AM.</dd>` : `<dt>Condição</dt><dd>IRI médio de cada trecho de 1 km do levantamento RoadLab Pro (data/icm.json), classificado pelo DNIT, Manual de Restauração de Pavimentos Asfálticos (IPR-720, 2006): excelente até 1,9; bom até 2,7; regular até 3,5; ruim até 4,6; péssimo acima de 4,6 m/km. Condição preliminar, não é o ICM oficial do DNIT. ${esc(tr?._meta?.metodologia || "")}</dd>`}
        ${PUBLICO ? `<dt>Municípios</dt><dd>Limites municipais e população estimada pelo IBGE (${esc(mun?._meta?.ano_populacao || "")}). A extensão de cada rodovia por município é medida sobre o traçado da SEINFRA.</dd>` : `<dt>Sinistros</dt><dd>Rodovia pintada pelas ocorrências por 100 km por ano (análise do módulo Sinistros); trechos destacados quando a notícia informa o km. A base são notícias, não boletins de ocorrência.</dd>
        <dt>Obras ativas</dt><dd>Contratos em andamento, vigentes, a iniciar ou em recebimento no e-Obras. Rodovia citada só como localização não conta como obra da rodovia.</dd>
        <dt>Municípios</dt><dd>${esc(mun?._meta?.metodologia || "")} Fonte: ${esc(mun?._meta?.fonte || "")}.</dd>`}
        <dt>Geometria</dt><dd>IBGE (malha municipal); Atlas Amazonas (rodovias estaduais SEINFRA, ramais, rodovias federais SNV/DNIT, hidrovias). Fundo: Esri World Gray Canvas.</dd>
      </dl></div></details>`;

  // ── fontes de geometria: PMTiles quando existe, senão GeoJSON ──
  const vt = temTiles ? { type: "vector", url: `pmtiles://${RAIZ}data/mapa.pmtiles` } : null;
  const GJ = { municipios: `${RAIZ}data/mapa_malha.geojson`, rodovias: ATLAS + "RODOVIAS_ESTADUAIS_AMAZONAS.geojson",
    ...Object.fromEntries(EXTRAS.map(([v, , a]) => [v, ATLAS + a])) };
  const fonteDe = nome => vt ? { source: "vt", "source-layer": nome } : { source: nome };
  const garantirFonte = nome => { if (!vt && !mapa.getSource(nome)) mapa.addSource(nome, { type: "geojson", data: GJ[nome] }); };

  const tema = escuro() ? "Dark" : "Light";
  mapa = new maplibregl.Map({
    container: $("#mapa", el), center: [-62.2159, -3.4653], zoom: 5, minZoom: 4, maxZoom: 14,  // PMTiles começa no zoom 4: abaixo disso não desenha nada attributionControl: { compact: true },
    locale: { "NavigationControl.ZoomIn": "Aproximar", "NavigationControl.ZoomOut": "Afastar", "GeolocateControl.FindMyLocation": "Mostrar onde estou",
      "GeolocateControl.LocationNotAvailable": "Localização indisponível", "FullscreenControl.Enter": "Tela cheia", "FullscreenControl.Exit": "Sair da tela cheia",
      "AttributionControl.ToggleAttribution": "Créditos do mapa", "ScaleControl.Meters": "m", "ScaleControl.Kilometers": "km" },
    style: { version: 8, sources: { base: { type: "raster", tiles: [ESRI(tema)], tileSize: 256, maxzoom: 16,
      attribution: "Fundo: Esri, HERE, Garmin, © colaboradores do OpenStreetMap · IBGE · Atlas Amazonas" } },
      // fundo discreto: sem saturação e com contraste reduzido, para os dados ficarem na frente
      layers: [{ id: "base", type: "raster", source: "base", paint: { "raster-saturation": -1, "raster-contrast": escuro() ? -0.25 : -0.15, "raster-opacity": escuro() ? 0.8 : 0.9 } }] },
  });
  mapa.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  mapa.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false, timeout: 10000 }, fitBoundsOptions: { maxZoom: 10 } }), "top-right");
  mapa.addControl(new maplibregl.FullscreenControl({ container: $(".mapa-caixa", el) }), "top-right");
  mapa.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-right");
  const m = mapa;
  await new Promise(ok => m.on("load", ok));
  if (m !== mapa) return;  // trocou de tela durante a carga
  if (vt) m.addSource("vt", vt);
  m.addSource("trechos", { type: "geojson", data: tr || { type: "FeatureCollection", features: [] } });

  // ── expressões de dados (match por código) ──
  const corLinha = escuro() ? "#C5CCD6" : "#3B4657";
  const corApagada = escuro() ? "#5B6777" : "#9AA5B5";
  const matchMun = (f, padrao) => Object.keys(M).length ? ["match", ["get", "cod"], ...Object.entries(M).flatMap(([c, x]) => [c, f(x)]), padrao] : padrao;
  const matchRod = (f, padrao) => {
    const cods = [...new Set([...Object.keys(rodAn), ...Object.keys(obrasRod)])];
    return cods.length ? ["match", ["get", "RODOVIA"], ...cods.flatMap(c => [c, f(c)]), padrao] : padrao;
  };

  garantirFonte("municipios"); garantirFonte("rodovias");
  m.addLayer({ id: "mun-fill", type: "fill", ...fonteDe("municipios"), paint: { "fill-color": "#000", "fill-opacity": 0 } });
  m.addLayer({ id: "mun-linha", type: "line", ...fonteDe("municipios"), paint: { "line-color": corLinha, "line-opacity": 0.35, "line-width": 0.6 } });
  // extras (ligados sob demanda: os GeoJSON de ramais e federais têm 7 a 8 MB)
  const EXTRA_PAINT = { ramais: ["#8A5A00", 1, [2, 2]], hidrovias: ["#2E86C1", 1.6, null], federais: ["#5B6777", 1.4, null] };
  if (escuro()) { EXTRA_PAINT.ramais[0] = "#C99A4A"; EXTRA_PAINT.hidrovias[0] = "#5FA8DC"; EXTRA_PAINT.federais[0] = "#98A2B1"; }
  const ligarExtra = (v, on) => {
    const id = "x-" + v;
    if (!m.getLayer(id)) {
      if (!on) return;
      garantirFonte(v);
      const [cor, w, tr2] = EXTRA_PAINT[v];
      m.addLayer({ id, type: "line", ...fonteDe(v), paint: { "line-color": cor, "line-width": w, ...(tr2 ? { "line-dasharray": tr2 } : {}) } }, "rod-linha");
    } else m.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  };
  m.addLayer({ id: "rod-linha", type: "line", ...fonteDe("rodovias"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": corLinha, "line-width": 2 } });
  m.addLayer({ id: "tr-linha", type: "line", source: "trechos", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#000", "line-width": 4 } });
  // [Proton] 11/12/2026 (Paulo): camadas de município ficavam por cima de rodovias e ramais. Toda camada de município
  // entra ANTES de "rod-linha" (abaixo das vias); os extras ligados depois também entram antes de "rod-linha", acima delas.
  m.addLayer({ id: "mun-sel", type: "line", ...fonteDe("municipios"), filter: ["==", ["get", "cod"], ""], paint: { "line-color": escuro() ? "#F5B544" : "#002D72", "line-width": 2.5 } }, "rod-linha");
  // seleção: halo dourado na rodovia escolhida e contorno no km escolhido (abaixo das linhas coloridas)
  m.addLayer({ id: "rod-sel", type: "line", ...fonteDe("rodovias"), filter: ["==", ["get", "RODOVIA"], ""], layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#F5A623", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 8, 11, 14], "line-opacity": 0.6 } }, "rod-linha");
  m.addLayer({ id: "tr-sel", type: "line", source: "trechos", filter: ["==", ["get", "rodovia"], ""], layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": escuro() ? "#FFFFFF" : "#0B1B33", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 9, 11, 16] } }, "tr-linha");

  // ── alto relevo do município sob o mouse ──
  // 2D (padrão): sombra deslocada + o município "levantado" alguns pixels, sem inclinar o mapa (leve, sem 3D).
  // 3D (opcional, só com mouse): mapa inclinado e extrusão de polígono do MapLibre (fill-extrusion), sem biblioteca extra.
  const reduz = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const comMouse = matchMedia("(hover: hover)").matches;
  const fCod = cod => ["==", ["get", "cod"], cod || ""];
  const realce = escuro() ? "#F5B544" : "#002D72";
  // [Claude] 27/11/2026: o "alto relevo" (polígono opaco deslocado + sombra) tampava fundo, ramais e hidrovias do município (Paulo).
  // Agora o realce não cobre nada: halo claro + borda forte e tom translúcido, sem deslocar. "mun-sombra" vira o halo da borda.
  m.addLayer({ id: "mun-sombra", type: "line", ...fonteDe("municipios"), filter: fCod(""),
    paint: { "line-color": escuro() ? "#0B1220" : "#FFFFFF", "line-width": 6, "line-opacity": 0.9 } }, "rod-linha");
  m.addLayer({ id: "mun-hover", type: "fill", ...fonteDe("municipios"), filter: fCod(""),
    paint: { "fill-color": realce, "fill-opacity": 0.1 } }, "rod-linha");
  m.addLayer({ id: "mun-hover-borda", type: "line", ...fonteDe("municipios"), filter: fCod(""),
    paint: { "line-color": realce, "line-width": 2.5 } }, "rod-linha");
  // 3D: extrusão translúcida e abaixo das vias, para rodovia e ramal continuarem visíveis através do relevo
  m.addLayer({ id: "mun-3d", type: "fill-extrusion", ...fonteDe("municipios"), filter: fCod(""), layout: { visibility: "none" },
    paint: { "fill-extrusion-color": "#1A4A96", "fill-extrusion-opacity": 0.55, "fill-extrusion-height": 0,
      "fill-extrusion-height-transition": { duration: reduz ? 0 : 320, delay: 0 }, "fill-extrusion-vertical-gradient": true } }, "rod-linha");
  m.moveLayer("rod-sel", "rod-linha");  // halo da seleção acima dos realces de município
  let hov = null;
  const ALTURA = 55000;   // metros: em zoom 5 a 7, com o mapa inclinado, dá um degrau bem visível
  function setHover(cod) {
    if (cod === hov) return;
    hov = cod;
    for (const id of ["mun-sombra", "mun-hover", "mun-hover-borda", "mun-3d"]) m.setFilter(id, fCod(cod));
    if (estado.tresD && cod) {
      m.setPaintProperty("mun-3d", "fill-extrusion-height", 0);
      requestAnimationFrame(() => hov === cod && m.setPaintProperty("mun-3d", "fill-extrusion-height", ALTURA));
    }
  }
  if (comMouse) {
    m.on("mousemove", "mun-fill", e => setHover(String(e.features[0]?.properties?.cod ?? "")));
    m.on("mouseleave", "mun-fill", () => setHover(null));
  }
  function modo3D(on) {
    estado.tresD = on;
    m.setLayoutProperty("mun-3d", "visibility", on ? "visible" : "none");
    for (const id of ["mun-sombra", "mun-hover", "mun-hover-borda"]) m.setLayoutProperty(id, "visibility", on ? "none" : "visible");
    m.easeTo({ pitch: on ? 50 : 0, bearing: on ? -12 : 0, duration: reduz ? 0 : 700 });
    const c = hov; hov = null; setHover(c);
  }

  // ── legenda: rampa contínua (cores em sequência, limites nas divisas, nomes das classes embaixo) ──
  const leg = $("#leg", el);
  const sw = (cor, txt, lin = false) => `<div class="mp-sw"><i class="${lin ? "lin" : ""}" style="background:${cor}"></i>${esc(txt)}</div>`;
  const rampa = (cores, lims = [], nomes = []) => `<div class="mp-cores">${cores.map(c => `<i style="background:${c}"></i>`).join("")}</div>
    ${lims.length ? `<div class="mp-lims">${lims.map((l, i) => `<span style="left:${(i + 1) / cores.length * 100}%">${esc(l)}</span>`).join("")}</div>` : ""}
    ${nomes.length ? `<div class="mp-nomes">${nomes.map(n => `<span>${esc(n)}</span>`).join("")}</div>` : ""}`;
  const sem$ = v => brlCurto(v).replace(/^R\$\s?/, "");  // "12,3 mi": a unidade R$ vai no título
  function pintar() {
    const c = estado.camada;
    $("#fHab", el).style.display = c === "invest" ? "" : "none";
    $("#painelAtual", el).textContent = CAMADAS.find(x => x[0] === c)[1];
    let fill = "#000", fillOp = 0, rodCor = corLinha, rodW = 2, trVis = "none", trPaint = {}, html = "";
    if (c === "rodovias") {
      rodW = ["interpolate", ["linear"], ["zoom"], 5, 2.5, 10, 4];
      html = `<b>Rodovias estaduais<small>cadastro SEINFRA · ${num(Object.keys(info?.rodovias || {}).length)} rodovias</small></b>
        ${estado.rodVis ? sw(corLinha, "Rodovia estadual", true) : `<p>Camada desligada.</p>`}<p>Clique numa rodovia para ver extensão e municípios.</p>`;
    } else if (c === "iri") {
      const k = COR_IRI();
      trVis = "visible";
      trPaint = { "line-color": ["match", ["get", "classe"], ...IRI.slice(0, 5).flatMap(([n], i) => [n, k[i]]), k[5]], "line-width": ["interpolate", ["linear"], ["zoom"], 5, 3, 10, 6] };
      rodCor = corApagada; rodW = 1.5;
      // v4: cada classe é um botão que mostra/esconde a classe no mapa, com km e % (segundo código além da cor: o verde-claro
      // e o âmbar se confundem para protanopes, ΔE 5,3 no validador da skill dataviz)
      html = `<b>Condição do pavimento<small>IRI em m/km · classes DNIT IPR-720/2006</small></b>
        <div class="mp-cls" role="group" aria-label="Mostrar ou esconder classes de condição">${IRI.map(([n, l], i) => kmCl[i] || i < 5 ? `<button type="button" data-cl="${n}" aria-pressed="${!estado.off.has(n)}"><i style="background:${k[i]}"></i><span>${n}${l ? `<small>${l}</small>` : ""}</span><span class="km">${num(kmCl[i], kmCl[i] < 10 ? 1 : 0)} km</span><span class="pc">${num(kmTot ? kmCl[i] / kmTot * 100 : 0, 0)}%</span></button>` : "").join("")}</div>
        <div class="mp-sep"></div>${sw(rodCor, "Rodovia sem levantamento", true)}<p>Clique numa classe para escondê-la ou mostrá-la. Levantamento RoadLab Pro, preliminar (não é o ICM oficial).</p>`;
    } else if (c === "sinistros") {
      const faixas = [[1, "menos de 1"], [3, "1 a 3"], [6, "3 a 6"], [Infinity, "6 ou mais"]];
      const cor = t => t == null ? corApagada : SEQ_RISCO[faixas.findIndex(([lim]) => t < lim)];
      rodCor = matchRod(r => cor(rodAn[r]?.taxa_100km_ano), corApagada); rodW = 3;
      trVis = "visible";
      const corKm = escuro() ? "#F07A70" : "#8E1B12";
      trPaint = { "line-color": corKm, "line-width": ["interpolate", ["linear"], ["get", "sinistros"], 1, 5, 5, 11],
        "line-opacity": ["case", [">", ["get", "sinistros"], 0], 1, 0] };
      const rs = Object.values(rodAn), pctKm = rs.length ? Math.round(rs.reduce((s, r) => s + (r.km_informado_pct || 0) * r.ocorrencias, 0) / Math.max(1, rs.reduce((s, r) => s + r.ocorrencias, 0))) : null;
      html = `<b>Sinistros na rodovia<small>ocorrências por 100 km por ano</small></b>${rampa(SEQ_RISCO, ["1", "3", "6"])}
        <div class="mp-sep"></div>${sw(corKm, "Km com ocorrência (mais grosso, mais casos)", true)}${sw(corApagada, "Sem registro", true)}<p>Base: notícias desde 2019; ${num(pctKm)}% informam o km.</p>`;
    } else if (c === "obras") {
      const seq = SEQ_AZUL(), lims = [1, 2, 4, 10];
      const corAt = n => n ? seq[Math.min(4, lims.filter(l => n >= l).length)] : "rgba(0,0,0,0)";
      fill = matchMun(x => corAt(x.ativos), "rgba(0,0,0,0)"); fillOp = 0.75;
      rodCor = matchRod(r => obrasRod[r]?.length ? "#F5A623" : corLinha, corLinha);
      rodW = ["case", ["in", ["get", "RODOVIA"], ["literal", Object.keys(obrasRod)]], 4.5, 1.6];
      html = `<b>Obras ativas<small>contratos ativos no município (e-Obras)</small></b>${rampa(seq.slice(1), [], ["1", "2 a 3", "4 a 9", "10 ou mais"])}
        <div class="mp-sep"></div>${sw("#F5A623", "Rodovia com obra ativa", true)}${sw(corLinha, "Rodovia sem obra ativa", true)}`;
    } else {
      const k = estado.porHab ? "r_hab" : "v_contratado", seq = SEQ_AZUL(), SEM = escuro() ? "#3A3A3A" : "#D6D3CC";  // cinza neutro, fora da escala azul
      const qs = quebras(Object.values(M).map(x => x[k] || 0));
      fill = matchMun(x => x[k] > 0 ? seq[classe(x[k], qs)] : SEM, "rgba(0,0,0,0)"); fillOp = 0.85;
      rodW = 1.2;
      html = `<b>${estado.porHab ? "Valor contratado por habitante" : "Valor contratado (valor atual)"}<small>R$ · quintis entre municípios com contrato</small></b>${rampa(seq, qs.map(sem$))}
        <div class="mp-sep"></div>${sw(SEM, "Sem contrato")}<p>Contrato de vários municípios tem o valor rateado.${estado.porHab ? ` População: IBGE, estimativa ${esc(mun?._meta?.ano_populacao || "")}.` : ""}</p>`;
    }
    m.setPaintProperty("mun-fill", "fill-color", fill); m.setPaintProperty("mun-fill", "fill-opacity", fillOp);
    // relevo: o município levantado mantém a cor do tema quando a camada pinta municípios; senão, azul claro
    // realce translúcido em qualquer camada (o tom opaco do relevo escondia o que há embaixo)
    m.setPaintProperty("mun-3d", "fill-extrusion-color", fillOp > 0 ? fill : "#1A4A96");
    m.setPaintProperty("rod-linha", "line-color", rodCor); m.setPaintProperty("rod-linha", "line-width", rodW);
    if (PUBLICO) ["rod-linha", "rod-sel"].forEach(id => m.setLayoutProperty(id, "visibility", estado.rodVis ? "visible" : "none"));
    m.setLayoutProperty("tr-linha", "visibility", trVis);
    for (const [p, v] of Object.entries(trPaint)) m.setPaintProperty("tr-linha", p, v);
    if (c !== "sinistros") m.setPaintProperty("tr-linha", "line-opacity", 1);
    m.setFilter("tr-linha", c === "iri" && estado.off.size ? ["!", ["in", ["get", "classe"], ["literal", [...estado.off]]]] : null);
    const extras = EXTRAS.filter(([v]) => estado.extras[v]).map(([v, r]) => sw(EXTRA_PAINT[v][0], r, true)).join("");
    leg.innerHTML = html + (extras ? `<div class="mp-sep"></div>${extras}` : "");
    $("#kpis", el).innerHTML = resumo(c);
  }
  leg.addEventListener("click", e => {
    const b = e.target.closest("[data-cl]"); if (!b) return;
    const cl = b.dataset.cl;
    estado.off.has(cl) ? estado.off.delete(cl) : estado.off.add(cl);
    pintar();
    $(`[data-cl="${cl}"]`, leg)?.focus();
  });

  // ── v4: ficha lateral, seleção, link da vista, enquadramento ── [Proton] 11/12/2026
  const caixa = $(".mapa-caixa", el), lado = $("#lado", el);
  let origemFicha = null, atual = {}, painelAberto = false;
  function ficha(html) {
    if (!lado.classList.contains("aberta")) origemFicha = document.activeElement;
    lado.innerHTML = `<button type="button" class="icone-btn mp-fechar" aria-label="Fechar a ficha"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>${html}
      <p class="mp-acao"><button type="button" class="btn" id="copiaLink">Copiar link desta vista</button> <span class="peq" id="copiado" aria-live="polite"></span></p>`;
    if (!lado.classList.contains("aberta") && largo) { painelAberto = $("#painel", el).open; $("#painel", el).open = false; }  // libera o meio do mapa
    lado.classList.add("aberta"); caixa.classList.add("com-ficha");
    $(".mp-fechar", lado).onclick = fecharFicha;
    $("#copiaLink", lado).onclick = async () => {
      const ok = await navigator.clipboard?.writeText(location.href).then(() => true, () => false);
      $("#copiado", lado).textContent = ok ? "Link copiado." : location.href;
    };
    ligarFaixa();
    lado.scrollTop = 0;
    if (!largo) caixa.scrollIntoView({ block: "end", behavior: reduz ? "auto" : "smooth" });
    const h2 = lado.querySelector("h2");
    if (h2) { h2.setAttribute("tabindex", "-1"); h2.focus({ preventScroll: true }); }
  }
  function fecharFicha() {
    if (!lado.classList.contains("aberta")) return;
    lado.classList.remove("aberta"); caixa.classList.remove("com-ficha");
    if (largo && painelAberto) $("#painel", el).open = true;
    selecionar({}); vista({});
    if (origemFicha?.isConnected) origemFicha.focus({ preventScroll: true });
    origemFicha = null;
  }
  lado.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); fecharFicha(); } });
  function selecionar(s) {
    m.setFilter("rod-sel", ["==", ["get", "RODOVIA"], s.rod || ""]);
    m.setFilter("mun-sel", ["==", ["get", "cod"], s.mun || ""]);
    m.setFilter("tr-sel", s.rod && s.km != null ? ["all", ["==", ["get", "rodovia"], s.rod], ["==", ["get", "km"], s.km]] : ["==", ["get", "rodovia"], ""]);
  }
  // endereço da vista: replaceState não dispara hashchange (não recarrega a tela)
  function vista(q) {
    atual = q;
    const p = new URLSearchParams();
    if (estado.camada !== CAMADAS[0][0]) p.set("camada", estado.camada);
    for (const [k, v] of Object.entries(q)) if (v != null && v !== "") p.set(k, v);
    const h = "#/mapa" + (String(p) ? "?" + p : "");
    if (location.hash !== h) history.replaceState(null, "", h);
  }
  const bboxDe = fs => {
    const b = [180, 90, -180, -90];
    const add = c => { if (typeof c[0] === "number") { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); } else c.forEach(add); };
    fs.forEach(f => f.geometry && add(f.geometry.coordinates));
    return b[0] <= b[2] ? [[b[0], b[1]], [b[2], b[3]]] : null;
  };
  const folga = () => largo ? { top: 70, bottom: 40, left: 30, right: 450 } : { top: 70, bottom: Math.round(caixa.clientHeight * 0.62) + 10, left: 20, right: 20 };
  const enquadrar = (bb, maxZoom = 11) => bb && m.fitBounds(bb, { padding: folga(), maxZoom, duration: reduz ? 0 : 900 });
  function bboxRod(r) {
    const fs = (tr?.features || []).filter(f => f.properties.rodovia === r);
    const filtro = ["==", ["get", "RODOVIA"], r];
    try { fs.push(...m.querySourceFeatures(vt ? "vt" : "rodovias", vt ? { sourceLayer: "rodovias", filter: filtro } : { filter: filtro })); } catch { /* fonte ainda sem tiles */ }
    return bboxDe(fs);
  }
  let malha = null;  // limites municipais para enquadrar o município (158 KB, só quando a busca pede)
  async function bboxMun(cod) {
    malha ||= fetch(`${RAIZ}data/mapa_malha.geojson`).then(r => r.ok ? r.json() : null).catch(() => null);
    return bboxDe(((await malha)?.features || []).filter(f => String(f.properties.cod) === String(cod)));
  }
  const abrirRodovia = (r, zoom) => { fichaRodovia(r); if (zoom) enquadrar(bboxRod(r)); };
  async function abrirMun(cod, zoom) { fichaMunicipio(cod, M[cod]?.nome || ""); if (zoom) enquadrar(await bboxMun(cod), 9); }
  function abrirKm(r, km, zoom) {
    const fs = (tr?.features || []).filter(f => f.properties.rodovia === r && f.properties.km === km);
    if (!fs.length) return abrirRodovia(r, zoom);
    fichaTrecho(fs[0].properties);
    if (zoom) enquadrar(bboxDe(fs), 12);
  }

  // ── faixa linear (diagrama unifilar) da condição por km ──
  const idxIri = cl => { const i = IRI.findIndex(x => x[0] === cl); return i < 0 ? 5 : i; };
  const kmsPor = new Map();
  (tr?.features || []).forEach(f => { const p = f.properties; (kmsPor.get(p.rodovia) || kmsPor.set(p.rodovia, []).get(p.rodovia)).push(p); });
  kmsPor.forEach(a => a.sort((x, y) => x.km - y.km));
  const extPorClasse = ps => { const e = Array(6).fill(0); ps.forEach(p => { e[idxIri(p.classe)] += (p.ext_m || 1000) / 1000; }); return e; };
  const kmCl = extPorClasse((tr?.features || []).map(f => f.properties)), kmTot = kmCl.reduce((a, b) => a + b, 0);
  const distHtml = (e, k) => { const t = e.reduce((a, b) => a + b, 0) || 1;
    return `<div class="mp-dist">${IRI.map(([n, l], i) => e[i] ? `<i style="background:${k[i]}"></i><span>${n}${l ? `<small>${l}</small>` : ""}</span><b>${num(e[i], 1)} km</b><span class="pc">${num(e[i] / t * 100, 0)}%</span>` : "").join("")}</div>`; };
  function faixaLinear(r) {
    const ks = kmsPor.get(r);
    if (!ks?.length) return `<h3>Condição ao longo da rodovia</h3><p class="mp-vazio">Esta rodovia ainda não tem levantamento de IRI.</p>`;
    const k = COR_IRI(), max = ks.at(-1).km + 1, e = extPorClasse(ks);
    const marcas = [...new Set([0, .25, .5, .75, 1].map(f => Math.round(f * max)))];
    return `<h3>Condição ao longo da rodovia <span>${num(e.reduce((a, b) => a + b, 0), 0)} km levantados</span></h3>
      <div class="mp-faixa" data-rod="${esc(r)}">
        <svg viewBox="0 0 ${max} 10" preserveAspectRatio="none" role="img" tabindex="0" aria-label="Condição do pavimento km a km. Setas mudam o km; Enter leva o mapa até ele">${ks.map(p =>
          `<rect x="${p.km}" y="0" width="1.02" height="10" fill="${k[idxIri(p.classe)]}" data-km="${p.km}"><title>km ${p.km} a ${p.km + 1} · ${p.iri == null ? "sem medição" : `IRI ${num(p.iri, 2)}`} · ${esc(p.classe || "")}</title></rect>`).join("")}</svg>
        <div class="mp-regua" aria-hidden="true">${marcas.map(t => `<span style="left:${t / max * 100}%">km ${num(t)}</span>`).join("")}</div>
        <p class="mp-faixa-info" aria-live="polite">Passe o mouse ou toque num km para ver o IRI; o clique leva o mapa até ele.</p>
      </div>${distHtml(e, k)}`;
  }
  function ligarFaixa() {
    const fx = $(".mp-faixa", lado); if (!fx) return;
    const r = fx.dataset.rod, info2 = $(".mp-faixa-info", fx), svg = $("svg", fx);
    const kmDe = e => { const t = e.target.closest("rect"); return t ? +t.dataset.km : null; };
    const mostra = km => { const p = kmsPor.get(r)?.find(x => x.km === km);
      if (p) info2.textContent = `km ${num(km)} a ${num(km + 1)} · ${p.iri == null ? "sem medição" : `IRI ${num(p.iri, 2)} m/km`} · ${p.classe}`; };
    const kms = (kmsPor.get(r) || []).map(p => p.km); let cur = -1;
    const vai = km => { mostra(km); selecionar({ rod: r, km }); vista({ rod: r, km });
      enquadrar(bboxDe((tr?.features || []).filter(f => f.properties.rodovia === r && f.properties.km === km)), 12); };
    svg.addEventListener("keydown", e => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); cur = Math.max(0, Math.min(kms.length - 1, cur + (e.key === "ArrowRight" ? 1 : -1))); mostra(kms[cur]); }
      else if (e.key === "Enter" && cur >= 0) { e.preventDefault(); vai(kms[cur]); }
    });
    svg.addEventListener("mousemove", e => { const km = kmDe(e); if (km != null) mostra(km); });
    svg.addEventListener("click", e => {
      const km = kmDe(e); if (km != null) { cur = kms.indexOf(km); vai(km); }
    });
  }

  // ── resumo da camada (cards acima do mapa) ──
  const classeDe = v => v == null ? "" : IRI[[1.9, 2.7, 3.5, 4.6].filter(l => v > l).length][0];
  const card = (r, v, s, cor) => `<div class="mp-kpi" style="--k:${cor}"><div class="r">${r}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  function resumo(c) {
    const k = COR_IRI();
    if (c === "rodovias") {
      const rs = Object.entries(info?.rodovias || {}).map(([cod, x]) => [cod, (x.municipios || []).reduce((t, m) => t + m.km, 0), x.municipios || []]);
      const ext = rs.reduce((t, r) => t + r[1], 0), muns = new Set(rs.flatMap(r => r[2].map(m => m.nome))), maior = [...rs].sort((a, b) => b[1] - a[1])[0];
      return card("Rodovias estaduais", num(rs.length), "no cadastro da SEINFRA", "var(--azul)")
        + card("Extensão cadastrada", `${num(ext, 0)}<small>km</small>`, "soma do traçado por município", "#F5A623")
        + card("Municípios atravessados", `${num(muns.size)}<small>de 62</small>`, "por ao menos uma rodovia estadual", "#4CAF50")
        + card("Maior rodovia", maior ? esc(maior[0]) : "—", maior ? `${num(maior[1], 0)} km no cadastro` : "", "var(--tinta-3)");
    }
    if (c === "iri") {
      let kmI = 0, soma = 0;
      (tr?.features || []).forEach(({ properties: p }) => { if (p.iri != null) { const e = (p.ext_m || 1000) / 1000; kmI += e; soma += p.iri * e; } });
      const med = kmI ? soma / kmI : null, bom = kmCl[0] + kmCl[1], ruim = kmCl[3] + kmCl[4];
      return card("Malha levantada", `${num(kmTot, 0)}<small>km</small>`, `${num(kmsPor.size)} rodovias · RoadLab Pro`, "var(--azul)")
        + card("IRI médio", `${med == null ? "—" : num(med, 2)}<small>m/km</small>`, med == null ? "" : `ponderado pela extensão · ${classeDe(med)}`, "#F5A623")
        + card("Bom ou excelente", `${num(kmTot ? bom / kmTot * 100 : 0, 0)}<small>%</small>`, `${num(bom, 0)} km da malha levantada`, k[0])
        + card("Ruim ou péssimo", `${num(kmTot ? ruim / kmTot * 100 : 0, 0)}<small>%</small>`, `${num(ruim, 0)} km da malha levantada`, k[4]);
    }
    if (c === "sinistros") {
      const rs = Object.entries(rodAn), oc = rs.reduce((t, [, a]) => t + (a.ocorrencias || 0), 0), fat = rs.reduce((t, [, a]) => t + (a.fatais || 0), 0);
      const pior = rs.filter(([, a]) => a.taxa_100km_ano != null).sort((x, y) => y[1].taxa_100km_ano - x[1].taxa_100km_ano)[0];
      return card("Sinistros desde 2019", num(oc), "notícias com rodovia estadual", "#E8730C") + card("Com morte", num(fat), "ocorrências fatais", "#C0392B")
        + card("Rodovias com registro", num(rs.filter(([, a]) => a.ocorrencias).length), "estaduais", "var(--azul)")
        + card("Maior taxa", pior ? esc(pior[0]) : "—", pior ? `${num(pior[1].taxa_100km_ano, 1)} por 100 km/ano` : "", "#F5A623");
    }
    const ms = Object.values(M);
    if (c === "obras") return card("Contratos ativos", num(ms.reduce((t, x) => t + (x.ativos || 0), 0)), "no e-Obras", "var(--azul)")
      + card("Municípios com obra", `${num(ms.filter(x => x.ativos).length)}<small>de ${num(ms.length)}</small>`, "com contrato ativo", "#F5A623")
      + card("Rodovias com obra", num(Object.keys(obrasRod).length), "estaduais", "#4CAF50")
      + card("Paralisados", num(ms.reduce((t, x) => t + (x.paralisados || 0), 0)), "contratos", "#C0392B");
    const vc = ms.reduce((t, x) => t + (x.v_contratado || 0), 0), vm = ms.reduce((t, x) => t + (x.v_medido || 0), 0);
    return card("Valor contratado", brlCurto(vc), "valor atual, contratos rateados", "var(--azul)") + card("Valor medido", brlCurto(vm), vc ? `${num(vm / vc * 100, 0)}% do contratado` : "", "#F5A623")
      + card("Municípios com contrato", `${num(ms.filter(x => x.contratos).length)}<small>de ${num(ms.length)}</small>`, "e-Obras", "#4CAF50")
      + card("Contratos", num(ms.reduce((t, x) => t + (x.contratos || 0), 0)), "somados por município", "var(--tinta-3)");
  }

  // ── busca de rodovia ou município (combobox ARIA 1.2) ──
  const norm = s => semAcento(String(s || "")).toLowerCase().replace(/[^a-z0-9]/g, "");
  const ITENS = [
    ...[...new Set([...Object.keys(info?.rodovias || {}), ...kmsPor.keys(), ...Object.keys(rodAn), ...Object.keys(obrasRod)])].sort()
      .map(r => ({ t: "rod", id: r, rot: r + (APELIDO[r] ? ` · ${APELIDO[r]}` : ""), sub: info?.rodovias?.[r]?.nome_alt || "Rodovia estadual" })),
    ...Object.entries(M).map(([cod, x]) => ({ t: "mun", id: cod, rot: x.nome, sub: "Município" })).sort((a, b) => a.rot.localeCompare(b.rot, "pt")),
  ].map(i => ({ ...i, n: norm(`${i.rot} ${i.sub}`) }));
  function ligarBusca() {
    const inp = $("#mpBusca", el), lista = $("#mpSug", el);
    let sug = [], ativo = -1;
    const desenha = () => {
      lista.innerHTML = sug.map((s, i) => `<li role="option" id="mpSug${i}" data-i="${i}" aria-selected="${i === ativo}"><b>${esc(s.rot)}</b><small>${esc(s.sub)}</small></li>`).join("");
      lista.hidden = !sug.length;
      inp.setAttribute("aria-expanded", String(!!sug.length));
      if (ativo >= 0) { inp.setAttribute("aria-activedescendant", `mpSug${ativo}`); $(`#mpSug${ativo}`, el)?.scrollIntoView({ block: "nearest" }); }
      else inp.removeAttribute("aria-activedescendant");
    };
    const fecha = () => { sug = []; ativo = -1; desenha(); };
    const escolhe = s => { if (!s) return; inp.value = s.rot; fecha(); s.t === "rod" ? abrirRodovia(s.id, true) : abrirMun(s.id, true); };
    inp.addEventListener("input", () => { const q = norm(inp.value); sug = q ? ITENS.filter(i => i.n.includes(q)).slice(0, 8) : []; ativo = sug.length ? 0 : -1; desenha(); });
    inp.addEventListener("keydown", e => {
      if (e.key === "ArrowDown" && sug.length) { ativo = (ativo + 1) % sug.length; desenha(); e.preventDefault(); }
      else if (e.key === "ArrowUp" && sug.length) { ativo = (ativo - 1 + sug.length) % sug.length; desenha(); e.preventDefault(); }
      else if (e.key === "Enter") { escolhe(sug[ativo]); e.preventDefault(); }
      else if (e.key === "Escape") { if (sug.length) fecha(); else inp.value = ""; e.stopPropagation(); }
    });
    lista.addEventListener("mousedown", e => { const li = e.target.closest("li"); if (li) { e.preventDefault(); escolhe(sug[+li.dataset.i]); } });
    inp.addEventListener("blur", () => setTimeout(fecha, 120));
  }

  // ── fichas ──
  const nomeRod = r => `${esc(r)}${APELIDO[r] ? ` <small>${esc(APELIDO[r])}</small>` : ""}`;
  const itemCt = (c, valor = false) => `<li><div class="l1"><b>${esc(c.id)}</b>${chipSit(c.sit)}${valor ? `<span class="v">${brlCurto(c.v_atual)}</span>` : ""}</div><p title="${esc(c.obj || "")}">${esc(c.obj || "")}</p></li>`;
  const listaObras = ids => { const cs = (ids || []).map(id => ctPor.get(id)).filter(Boolean);
    return cs.length ? `<ul class="mp-lista">${cs.map(c => itemCt(c)).join("")}</ul>` : `<p class="mp-vazio">Nenhuma obra ativa da rodovia no e-Obras.</p>`; };
  const linkBrief = (k, v, txt) => `<p class="mp-acao"><a class="btn pri" href="#/briefings?${k}=${encodeURIComponent(v)}">${txt}</a></p>`;
  const classeIri = cl => { const i = IRI.findIndex(x => x[0] === cl); return `<span class="mp-classe"><i style="background:${COR_IRI()[i < 0 ? 5 : i]}"></i>${esc(cl || "Sem medição")}</span>`; };
  const rodIcm = new Map((icm?.rodovias || []).map(x => [x.codigo, x]));
  const rodPorMun = new Map();  // município -> [{ cod, km }] (cadastro das rodovias)
  Object.entries(info?.rodovias || {}).forEach(([cod, x]) => (x.municipios || []).forEach(({ nome, km }) =>
    (rodPorMun.get(semAcento(nome)) || rodPorMun.set(semAcento(nome), []).get(semAcento(nome))).push({ cod, km })));
  function fichaRodoviaPub(r, sobre, extra) {
    const x = info?.rodovias?.[r];
    const ext = (x?.municipios || []).reduce((t, m) => t + m.km, 0);
    ficha(`<div class="mp-ficha"><span class="mp-sobre">${esc(sobre)}</span><h2>${nomeRod(r)}</h2>${x?.nome_alt ? `<p class="mp-intro">${esc(x.nome_alt)}</p>` : ""}${extra}
      <div class="grade g-kpi">
        ${kpi("Extensão no cadastro", ext ? `${num(ext, 1)} km` : "—", "traçado da SEINFRA")}
        ${kpi("Municípios", num(x?.municipios?.length || 0), "atravessados")}
        ${kpi("Região", esc((x?.regiao || []).join(", ") || "—"), "")}
      </div>
      ${x?.municipios?.length ? `<h3>Municípios atravessados <span>${num(x.municipios.length)}</span></h3>
        <ul class="mp-lista">${x.municipios.map(m => `<li><div class="l1"><b>${esc(m.nome)}</b><span class="v">${num(m.km, 1)} km</span></div></li>`).join("")}</ul>` : ""}</div>`);
  }
  function fichaRodovia(r, sobre = "Rodovia estadual", extra = "") {
    selecionar({ rod: r }); vista({ rod: r });
    if (PUBLICO) return fichaRodoviaPub(r, sobre, extra);
    const a = rodAn[r];
    ficha(`<div class="mp-ficha"><span class="mp-sobre">${esc(sobre)}</span><h2>${nomeRod(r)}</h2>${info?.rodovias?.[r]?.nome_alt ? `<p class="mp-intro">${esc(info.rodovias[r].nome_alt)}</p>` : ""}${extra}
      <div class="grade g-kpi">
        ${kpi("Sinistros desde 2019", a ? num(a.ocorrencias) : "0", a ? `${num(a.taxa_100km_ano, 1)} por 100 km/ano` : "sem registro")}
        ${kpi("Com morte", a ? num(a.fatais) : "0", "ocorrências fatais", !!a?.fatais)}
        ${kpi("IRI médio", a?.iri_medio != null ? num(a.iri_medio, 2) : "—", a?.iri_medio != null ? `m/km · ${classeDe(a.iri_medio)}` : "sem levantamento")}
      </div>
      ${faixaLinear(r)}
      ${a?.prioridade != null || a?.trechos_criticos?.length ? `<dl class="ficha">
        ${a?.prioridade != null ? `<dt>Prioridade</dt><dd>${num(a.prioridade, 0)} (${esc(a.faixa || "")})</dd>` : ""}
        ${a?.trechos_criticos?.length ? `<dt>Trechos críticos</dt><dd>${a.trechos_criticos.map(t => `km ${t.km_ini}–${t.km_fim} (${num(t.ocorrencias)})`).join(", ")}</dd>` : ""}
      </dl>` : ""}
      <h3>Obras ativas da rodovia <span>${num(obrasRod[r]?.length || 0)}</span></h3>${listaObras(obrasRod[r])}
      ${linkBrief("rodovia", r, "Abrir briefing da rodovia")}</div>`);
  }
  function fichaTrecho(p) {
    fichaRodovia(p.rodovia, `Trecho de 1 km · km ${num(p.km)} ao ${num(p.km + 1)}`,
      `<dl class="ficha"><dt>IRI do trecho</dt><dd>${p.iri == null ? "—" : `${num(p.iri, 2)} m/km`} · ${classeIri(p.classe)} <span class="peq" style="color:var(--tinta-3)">(DNIT IPR-720)</span></dd>
      ${PUBLICO ? "" : `<dt>Sinistros neste km</dt><dd>${num(p.sinistros)}${p.fatais ? ` (${num(p.fatais)} com morte)` : ""}</dd>`}</dl>
      <p class="mp-intro" style="font-size:12.5px;color:var(--tinta-3)">km contado do início do levantamento.</p>`);
    selecionar({ rod: p.rodovia, km: p.km }); vista({ rod: p.rodovia, km: p.km });
  }
  const pRamal = p => ({ nome: p.nome || p["Descriçã"] || p["Descriç_1"], cod: p.cod || p["CÓDIGO"], mun: p.mun || p["Município"], rod: p.rod || p["Rodovia/Es"] });
  function fichaRamal(p) {
    const r = pRamal(p);
    selecionar({}); vista({});
    ficha(`<div class="mp-ficha"><span class="mp-sobre">Ramal</span><h2>${esc(r.nome || "Ramal da SEINFRA")}</h2>
      ${r.nome ? `<dl class="ficha">${r.cod ? `<dt>Código</dt><dd>${esc(r.cod)}</dd>` : ""}${r.mun ? `<dt>Município</dt><dd>${esc(r.mun)}</dd>` : ""}${r.rod ? `<dt>Acesso por</dt><dd>${esc(r.rod)}</dd>` : ""}</dl>`
        : `<p class="mp-intro">Os detalhes deste ramal (nome, extensão, município) estão no módulo Ramais.</p>`}
      <p class="mp-acao"><a class="btn pri" href="#/m/ramais">Abrir o módulo Ramais</a></p></div>`);
  }
  function fichaFederal(p) {
    selecionar({}); vista({});
    const br = p.br ?? p.Codigo_BR, sup = { PAV: "Pavimentada", DUP: "Duplicada", IMP: "Implantada (leito natural)", PLA: "Planejada", LEN: "Leito natural", EOP: "Em obra de pavimentação" };
    const s = p.sup ?? p.Superficie;
    ficha(`<div class="mp-ficha"><span class="mp-sobre">Rodovia federal (DNIT)</span><h2>BR-${esc(String(br ?? "").padStart(3, "0"))}</h2>
      <dl class="ficha">${(p.snv ?? p.Codigo_SNV) ? `<dt>Trecho SNV</dt><dd>${esc(p.snv ?? p.Codigo_SNV)}</dd>` : ""}${s ? `<dt>Superfície</dt><dd>${esc(sup[s] || s)}</dd>` : ""}${(p.ext ?? p.Extensao) != null ? `<dt>Extensão do trecho</dt><dd>${num(+(p.ext ?? p.Extensao), 1)} km</dd>` : ""}</dl>
      <p class="mp-intro">Rodovia sob jurisdição federal (Sistema Nacional de Viação). Fonte: DNIT/SNV, camada do Atlas Amazonas.</p></div>`);
  }
  function fichaMunicipio(cod, nome) {
    const x = M[cod] || {};
    nome = x.nome || nome;
    if (PUBLICO) {
      const rs = (rodPorMun.get(semAcento(nome)) || []).sort((a, b) => b.km - a.km);
      selecionar({ mun: cod }); vista({ mun: cod });
      return ficha(`<div class="mp-ficha"><span class="mp-sobre">Município</span><h2>${esc(nome)}</h2>
        <p class="mp-intro">${x.pop ? `${num(x.pop)} habitantes (IBGE, estimativa ${esc(mun?._meta?.ano_populacao || "")})` : ""}</p>
        ${rs.length ? `<h3>Rodovias estaduais no município <span>${num(rs.reduce((t, r) => t + r.km, 0), 1)} km</span></h3>
          <ul class="mp-lista">${rs.map(r => `<li><div class="l1"><b>${nomeRod(r.cod)}</b><span class="v">${num(r.km, 1)} km</span></div></li>`).join("")}</ul>`
          : `<p class="mp-vazio">Nenhuma rodovia estadual cadastrada no território do município.</p>`}</div>`);
    }
    const nomeEo = munsEo.find(n => semAcento(n) === semAcento(nome)) || nome;
    const cs = ct.lista.filter(c => municipios(c).includes(nomeEo)).sort((a, b) => (b.v_atual || 0) - (a.v_atual || 0));
    const hs = (hist?.lista || []).filter(c => municipios(c).some(m => semAcento(m) === semAcento(nome))).sort((a, b) => String(b.ass || b.ano).localeCompare(String(a.ass || a.ano)));
    const hAnos = hs.map(c => c.ano).filter(Boolean).sort();
    selecionar({ mun: cod }); vista({ mun: cod });
    ficha(`<div class="mp-ficha"><span class="mp-sobre">Município</span><h2>${esc(nome)}</h2>
      <p class="mp-intro">${num(x.pop)} habitantes (IBGE, estimativa ${esc(mun?._meta?.ano_populacao || "")}) · ${num(x.sinistros)} sinistros em rodovias estaduais</p>
      <div class="grade g-kpi">
        ${kpi("Contratos", num(x.contratos), `${num(x.ativos)} ativos · ${num(x.paralisados)} paralisados`, x.paralisados > 0)}
        ${kpi("Valor contratado", brlCurto(x.v_contratado), x.r_hab == null ? "—" : `${brlCurto(x.r_hab)} por habitante`)}
        ${kpi("Valor medido", brlCurto(x.v_medido), x.v_contratado ? `${num(x.v_medido / x.v_contratado * 100)}% do contratado` : "")}
      </div>
      ${cs.length ? `<h3>Contratos no e-Obras <span>${num(cs.length)}, por valor</span></h3><ul class="mp-lista">${cs.slice(0, 12).map(c => itemCt(c, true)).join("")}</ul>${cs.length > 12 ? `<p class="mp-vazio">e mais ${num(cs.length - 12)} no briefing.</p>` : ""}` : `<p class="mp-vazio">Nenhum contrato do município no e-Obras.</p>`}
      ${hs.length ? `<h3>Histórico anterior ao e-Obras <span>${num(hs.length)} contratos${hAnos.length ? `, ${hAnos[0]} a ${hAnos[hAnos.length - 1]}` : ""} · ${brlCurto(hs.reduce((t, c) => t + (c.v_atual || 0), 0))}</span></h3>
        <ul class="mp-lista">${hs.slice(0, 8).map(c => `<li><div class="l1"><b>${esc(c.id)}</b><span class="peq">${esc(c.ano || "")}</span>${c.v_atual ? `<span class="v">${brlCurto(c.v_atual)}</span>` : ""}</div><p title="${esc(c.obj)}">${esc(c.obj)}</p></li>`).join("")}</ul>
        ${hs.length > 8 ? `<p class="mp-vazio">e mais ${num(hs.length - 8)} no briefing (Planilha Geral, contratos removidos).</p>` : ""}` : ""}
      ${linkBrief("municipio", nomeEo, "Abrir briefing do município")}</div>`);
  }

  // Clique: vias primeiro, numa caixa de ±6 px (linha de 1,5 px quase nunca é acertada no pixel exato e o clique caía no
  // polígono do município, que cobre tudo). Município só quando não há via perto. [Proton] 11/12/2026, pedido do Paulo.
  const TOL = matchMedia("(pointer: coarse)").matches ? 12 : 6;
  const PRIOR = ["tr-linha", "rod-linha", "x-ramais", "x-federais", "x-hidrovias"];
  const visivel = id => m.getLayer(id) && m.getLayoutProperty(id, "visibility") !== "none";
  function viaEm(pt) {
    const caixa2 = [[pt.x - TOL, pt.y - TOL], [pt.x + TOL, pt.y + TOL]];
    const fs = m.queryRenderedFeatures(caixa2, { layers: PRIOR.filter(visivel) })
      .filter(f => f.layer.id !== "tr-linha" || estado.camada !== "sinistros" || f.properties.sinistros > 0);
    return fs.sort((a, b) => PRIOR.indexOf(a.layer.id) - PRIOR.indexOf(b.layer.id))[0];
  }
  m.on("click", e => {
    const f = viaEm(e.point) || m.queryRenderedFeatures(e.point, { layers: ["mun-fill"] })[0];
    if (!f) return;
    const p = f.properties;
    if (f.layer.id === "tr-linha") fichaTrecho(p);
    else if (f.layer.id === "rod-linha") fichaRodovia(p.RODOVIA, p["KM INICIAL"] != null ? `Segmento do km ${num(+p["KM INICIAL"], 2)} ao ${num(+p["KM FINAL"], 2)} (cadastro SEINFRA)` : "Rodovia estadual");
    else if (f.layer.id === "x-ramais") fichaRamal(p);
    else if (f.layer.id === "x-federais") fichaFederal(p);
    else if (f.layer.id === "x-hidrovias") ficha(`<div class="mp-ficha"><span class="mp-sobre">Hidrovia</span><h2>Hidrovia do Amazonas</h2><p class="mp-intro">Traçado do Sistema Nacional de Viação (DNIT/ANTAQ), camada do Atlas Amazonas.</p></div>`);
    else fichaMunicipio(String(p.cod), p.nome);
  });
  m.on("mousemove", e => { m.getCanvas().style.cursor = viaEm(e.point) || m.queryRenderedFeatures(e.point, { layers: ["mun-fill"] }).length ? "pointer" : ""; });

  // ── controles ──
  $$("#fCamada button", el).forEach(b => b.onclick = () => {
    estado.camada = b.dataset.v;
    $$("#fCamada button", el).forEach(x => x.setAttribute("aria-pressed", x === b));
    pintar(); vista(atual);
  });
  $$("#fHab button", el).forEach(b => b.onclick = () => {
    estado.porHab = !!b.dataset.v;
    $$("#fHab button", el).forEach(x => x.setAttribute("aria-pressed", x === b));
    pintar();
  });
  $("#fRod", el)?.addEventListener("change", e => { estado.rodVis = e.target.checked; if (!estado.rodVis) fecharFicha(); pintar(); });
  $$("[data-x]", el).forEach(i => i.onchange = () => { estado.extras[i.dataset.x] = i.checked; ligarExtra(i.dataset.x, i.checked); pintar(); });
  EXTRAS.forEach(([v]) => estado.extras[v] && ligarExtra(v, true));
  const c3d = $("#f3d", el);
  if (c3d) { c3d.onchange = () => modo3D(c3d.checked); if (estado.tresD) modo3D(true); }
  pintar();
  ligarBusca();
  // computador: o mapa vai até o fim da janela (sala de situação); no celular vale a altura do CSS
  const ajustaAltura = () => { if (!caixa.isConnected) return removeEventListener("resize", ajustaAltura);
    if (!largo || document.fullscreenElement) return;
    caixa.style.height = Math.max(480, innerHeight - (caixa.getBoundingClientRect().top + scrollY) - 20) + "px"; m.resize(); };
  ajustaAltura(); addEventListener("resize", ajustaAltura);
  m.fitBounds([[-73.8, -9.9], [-56.1, 2.3]], { padding: largo ? { top: 20, bottom: 20, left: 250, right: 20 } : { top: 60, bottom: 190, left: 10, right: 10 }, duration: 0 });
  // link da vista: #/mapa?rod=AM-010[&km=12] ou ?mun=1302603 abre a ficha e enquadra
  const pr = params?.get("rod"), pm = params?.get("mun"), pk = params?.get("km");
  if (pr) m.once("idle", () => (!PUBLICO && pk != null && pk !== "" ? abrirKm(pr, +pk, true) : abrirRodovia(pr, true)));
  else if (pm && M[pm]) abrirMun(pm, true);
}

export const mapaAtual = () => mapa;  // para teste no console/Playwright

// autoteste (console): quebras e classe
export function teste() {
  const q = quebras([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  console.assert(q.length === 4 && q[0] === 3 && q[3] === 9, q);
  console.assert(classe(1, q) === 0 && classe(10, q) === 4);
}
