"use strict";

// ---------- Estado ----------
const S = {
  datos: null, mapa: null,
  base: null, ref: null, ret: 1, ajuste: false, partic: true,
  sel: null, verElec: null, modoMapa: "escenario",
  orden: { clave: "retNec", asc: true }, filtro: "",
  calc: {},   // resultados del escenario por concello
};

const COLORES = { VOX: "#63be21", PP: "#1d84ce", PSOE: "#e1261c", BNG: "#7ab8e0", SUMAR: "#d6336c", CS: "#f07d22", OTROS: "#9a9a9a" };
const FAMILIAS_AJUSTE = ["PP", "PSOE", "BNG", "SUMAR", "CS"];
// Generales con las que comparar cada base municipal al mover a los demás partidos
const GENERAL_DE_BASE = { M2023: "G2023", M2019: "G2019N" };

const NF = new Intl.NumberFormat("es-ES", { useGrouping: "always", maximumFractionDigits: 0 });
const fmt = n => n == null || isNaN(n) ? "—" : NF.format(Math.round(n));
const pct = (n, d = 1) => n == null || !isFinite(n) ? "—" : (n * 100).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- Cálculo electoral ----------
const validos = r => r.partidos.reduce((a, p) => a + p.v, 0) + r.blancos;
const votosFam = (r, f) => r ? r.partidos.filter(p => p.f === f).reduce((a, p) => a + p.v, 0) : 0;

/** D'Hondt con barrera del 5 % de los votos válidos. lista: [{v}]; devuelve escaños por posición. */
function dhondt(lista, blancos, n) {
  const total = lista.reduce((a, p) => a + p.v, 0) + blancos;
  const umbral = 0.05 * total;
  const cocientes = [];
  lista.forEach((p, i) => {
    if (p.v <= 0 || p.v < umbral) return;
    for (let d = 1; d <= n; d++) cocientes.push({ i, q: p.v / d, v: p.v });
  });
  // Empate de cocientes: gana quien tenga más votos totales (art. 163 LOREG)
  cocientes.sort((a, b) => b.q - a.q || b.v - a.v);
  const esc = lista.map(() => 0);
  cocientes.slice(0, n).forEach(c => esc[c.i]++);
  return esc;
}

const escanosVox = (otros, blancos, n, v) => dhondt([{ v }, ...otros], blancos, n)[0];

/** Votos mínimos para que Vox obtenga k concejales, con los demás fijos. */
function minVotos(otros, blancos, n, k) {
  if (k > n) return null;
  let hi = 1;
  while (escanosVox(otros, blancos, n, hi) < k) { hi *= 2; if (hi > 2e7) return null; }
  let lo = 0;
  while (hi - lo > 1) {
    const m = Math.floor((lo + hi) / 2);
    if (escanosVox(otros, blancos, n, m) >= k) hi = m; else lo = m;
  }
  return hi;
}

/** Los demás partidos de la base municipal, ajustados si se pide. */
function otrosPartidos(c) {
  const base = c.res[S.base];
  let otros = base.partidos.filter(p => p.f !== "VOX").map(p => ({ s: p.s, n: p.n, f: p.f, v: p.v }));
  const comp = c.res[GENERAL_DE_BASE[S.base]], ref = c.res[S.ref];
  if (S.ajuste && comp && ref && GENERAL_DE_BASE[S.base] !== S.ref) {
    otros = otros.map(p => {
      if (!FAMILIAS_AJUSTE.includes(p.f)) return p;
      const a = votosFam(comp, p.f), b = votosFam(ref, p.f);
      if (!a) return p;
      const factor = Math.min(3, Math.max(0.33, b / a));
      return { ...p, v: Math.round(p.v * factor) };
    });
  }
  return otros;
}

function calcular(ine) {
  const c = S.datos.concellos[ine];
  const base = c.res[S.base];
  if (!base) return null;
  const n = c.concejales2027;
  const otros = otrosPartidos(c);
  const blancos = base.blancos;
  const ref = c.res[S.ref];
  const voxRef = votosFam(ref, "VOX");
  const voxRefPct = ref ? voxRef / validos(ref) : null;
  // En municipales vota menos gente que en generales: se escala al número de votantes de la base
  const factorPart = S.partic && ref && ref.votantes ? base.votantes / ref.votantes : 1;
  const voxRefAj = Math.round(voxRef * factorPart);
  const proy = Math.round(voxRefAj * S.ret);
  const reparto = dhondt([{ v: proy }, ...otros], blancos, n);
  const validosProy = otros.reduce((a, p) => a + p.v, 0) + blancos + proy;
  const necesarios = [1, 2, 3].map(k => minVotos(otros, blancos, n, k));
  const totalCon = v => otros.reduce((a, p) => a + p.v, 0) + blancos + v;
  return {
    ine, n, otros, blancos, voxRef, voxRefAj, factorPart, voxRefPct, proy, validosProy,
    escVox: reparto[0], reparto,
    necesarios,
    necPct: necesarios.map(v => v == null ? null : v / totalCon(v)),
    retNec: voxRefAj > 0 && necesarios[0] != null ? necesarios[0] / voxRefAj : null,
    voxBase: votosFam(base, "VOX"),
    voxBasePct: votosFam(base, "VOX") / validos(base),
    voxBaseEsc: base.partidos.filter(p => p.f === "VOX").reduce((a, p) => a + (p.e || 0), 0),
  };
}

function recalcular() {
  S.calc = {};
  for (const ine in S.datos.concellos) S.calc[ine] = calcular(ine);
}

// ---------- Clases del mapa ----------
// Modo «escenario»: concejales que saldrían con la retención elegida.
const CLASES_ESC = [
  { cls: "e3", txt: "3 o más concejales" },
  { cls: "e2", txt: "2 concejales" },
  { cls: "e1", txt: "1 concejal" },
  { cls: "ec", txt: "No entra, pero cerca (≥ 80 % de lo necesario)" },
  { cls: "e0", txt: "No entra" },
];
function claseEsc(k) {
  if (!k || k.retNec == null) return "sd";
  if (k.escVox >= 3) return "e3";
  if (k.escVox === 2) return "e2";
  if (k.escVox === 1) return "e1";
  return estado(k).cls === "cerca" ? "ec" : "e0";
}
// Modo «retención»: verde = alcanzable sin crecer, naranja = hace falta crecer.
const CLASES_RET = [
  { max: 0.6, cls: "g3", txt: "Menos del 60 % · muy asequible" },
  { max: 0.8, cls: "g2", txt: "60–80 %" },
  { max: 1.0, cls: "g1", txt: "80–100 % · justo" },
  { max: 1.3, cls: "o1", txt: "100–130 % · hay que crecer" },
  { max: Infinity, cls: "o2", txt: "Más del 130 % · difícil" },
];
function claseRet(k) {
  if (!k || k.retNec == null) return "sd";
  return CLASES_RET.find(c => k.retNec <= c.max).cls;
}
function estado(k) {
  if (!k || k.retNec == null) return { cls: "no", txt: "Sin datos" };
  if (k.escVox > 0) return { cls: "si", txt: `✔ Entra (${k.escVox})` };
  if (k.proy >= 0.8 * k.necesarios[0]) return { cls: "cerca", txt: "◐ Cerca" };
  return { cls: "no", txt: "✕ No entra" };
}

// ---------- Controles ----------
function montarControles() {
  const el = S.datos.elecciones;
  const muni = el.filter(e => e.tipo === "municipales");
  const otras = el.filter(e => e.tipo !== "municipales");
  $("#base").innerHTML = muni.map(e => `<option value="${e.id}">${esc(e.largo)}</option>`).reverse().join("");
  $("#ref").innerHTML = otras.map(e => `<option value="${e.id}">${esc(e.largo)}</option>`).reverse().join("");
  S.base = muni.length ? muni[muni.length - 1].id : null;
  const gens = otras.filter(e => e.tipo === "generales");
  S.ref = (gens.length ? gens[gens.length - 1] : otras[otras.length - 1] || {}).id || null;
  $("#base").value = S.base; $("#ref").value = S.ref;

  $("#base").onchange = e => { S.base = e.target.value; todo(); };
  $("#ref").onchange = e => { S.ref = e.target.value; todo(); };
  $("#ret").oninput = e => { S.ret = +e.target.value / 100; $("#retTxt").textContent = e.target.value + " %"; todo(); };
  $("#ajuste").onchange = e => { S.ajuste = e.target.checked; todo(); };
  $("#partic").onchange = e => { S.partic = e.target.checked; todo(); };
  $("#buscar").oninput = e => { S.filtro = e.target.value.toLowerCase(); pintarTabla(); };
  $("#anioPob").textContent = S.datos.anio_poblacion;
}

// ---------- Resumen ----------
function pintarResumen() {
  const ks = Object.values(S.calc).filter(Boolean);
  const entra = ks.filter(k => k.escVox > 0);
  const conc = entra.reduce((a, k) => a + k.escVox, 0);
  const cerca = ks.filter(k => estado(k).cls === "cerca").length;
  const refE = S.datos.elecciones.find(e => e.id === S.ref);
  const voxRef = ks.reduce((a, k) => a + k.voxRef, 0);
  const baseConc = ks.reduce((a, k) => a + k.voxBaseEsc, 0);
  const baseE = S.datos.elecciones.find(e => e.id === S.base);
  $("#resumen").innerHTML = `
    <div class="tile"><div class="v">${entra.length}</div><div class="l">concellos en los que se entraría</div></div>
    <div class="tile"><div class="v">${conc}</div><div class="l">concejales en el escenario</div></div>
    <div class="tile"><div class="v">${cerca}</div><div class="l">concellos cerca (≥ 80 % de lo necesario)</div></div>
    <div class="tile"><div class="v">${baseConc}</div><div class="l">concejales de Vox en ${esc(baseE ? baseE.corto : "")}</div></div>
    <div class="tile"><div class="v">${fmt(voxRef)}</div><div class="l">votos de Vox en ${esc(refE ? refE.corto : "")} (provincia)</div></div>`;
}

// ---------- Mapa ----------
function centroide(anillo) {
  // Centroide de un polígono (fórmula del área con signo)
  let A = 0, cx = 0, cy = 0;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [x0, y0] = anillo[j], [x1, y1] = anillo[i];
    const f = x0 * y1 - x1 * y0;
    A += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  return Math.abs(A) < 1e-9 ? [anillo[0][0], anillo[0][1], 0] : [cx / (3 * A), cy / (3 * A), Math.abs(A / 2)];
}

function montarMapa() {
  const svg = $("#mapa");
  const k = Math.cos(42.4 * Math.PI / 180);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const proj = ([lon, lat]) => [lon * k, -lat];
  for (const f of S.mapa.features) for (const pol of f.geometry.coordinates) for (const r of pol) for (const p of r) {
    const [x, y] = proj(p);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const W = 600, esc_ = W / (maxX - minX), H = (maxY - minY) * esc_;
  svg.setAttribute("viewBox", `0 0 ${W} ${H.toFixed(0)}`);
  const pxy = p => { const [x, y] = proj(p); return [(x - minX) * esc_, (y - minY) * esc_]; };
  let paths = "", etiquetas = "";
  for (const f of S.mapa.features) {
    const anillos = f.geometry.coordinates.map(pol => pol.map(r => r.map(pxy)));
    const d = anillos.map(pol => pol.map(r => "M" + r.map(([x, y]) => x.toFixed(1) + "," + y.toFixed(1)).join("L") + "Z").join("")).join("");
    paths += `<path data-ine="${f.id}" d="${d}"></path>`;
    // La etiqueta va en el centro del trozo más grande (las islas no cuentan)
    const [cx, cy] = anillos.map(pol => centroide(pol[0])).sort((a, b) => b[2] - a[2])[0];
    etiquetas += `<text class="lbl" data-ine="${f.id}" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}"></text>`;
  }
  svg.innerHTML = `<g class="capas">${paths}</g><g class="etiquetas">${etiquetas}</g>`;

  const tip = $("#tip"), wrap = $(".mapa-wrap");
  svg.addEventListener("pointermove", e => {
    if (e.pointerType !== "mouse") return;   // en pantallas táctiles no hay «pasar por encima»
    const ine = e.target.dataset && e.target.dataset.ine;
    if (!ine) { tip.hidden = true; return; }
    const c = S.datos.concellos[ine], k2 = S.calc[ine], st = estado(k2);
    tip.innerHTML = `<b>${esc(c ? c.nombre : ine)}</b>` + (k2 ?
      `${st.txt} con un ${Math.round(S.ret * 100)} % de retención<br>
       Votos para el 1.er concejal: <strong>${fmt(k2.necesarios[0])}</strong> (${pct(k2.necPct[0])})<br>
       Retención necesaria: <strong>${pct(k2.retNec, 0)}</strong><br>
       Vox en el escenario: ${fmt(k2.proy)} votos` : "Sin datos");
    tip.hidden = false;
    const b = wrap.getBoundingClientRect();
    let x = e.clientX - b.left + 14, y = e.clientY - b.top + 14;
    if (x + 250 > b.width) x = e.clientX - b.left - 260;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  });
  svg.addEventListener("pointerleave", () => { tip.hidden = true; });
  svg.addEventListener("click", e => { const ine = e.target.dataset && e.target.dataset.ine; if (ine) seleccionar(ine); });

  document.querySelectorAll(".modo-mapa button").forEach(bt => bt.onclick = () => {
    S.modoMapa = bt.dataset.modo; pintarMapa();
  });
}

function pintarMapaSel() {
  const caja = $("#mapaSel");
  const c = S.sel && S.datos.concellos[S.sel], k = S.sel && S.calc[S.sel];
  if (!c) { caja.hidden = true; return; }
  const st = estado(k);
  caja.hidden = false;
  caja.innerHTML = `<div><b>${esc(c.nombre)}</b> <span class="estado ${st.cls}">${st.txt}</span><br>
    <span class="dim">${k ? `1.er concejal: ${fmt(k.necesarios[0])} votos · retención ${pct(k.retNec, 0)}` : "Sin datos"}</span></div>
    <button type="button" id="irFicha">Ver ficha ↓</button>`;
  $("#irFicha").onclick = () => $("#ficha").scrollIntoView({ behavior: "smooth", block: "start" });
}

function pintarMapa() {
  const esc_ = S.modoMapa !== "retencion";
  document.querySelectorAll(".modo-mapa button").forEach(bt => bt.classList.toggle("on", bt.dataset.modo === (esc_ ? "escenario" : "retencion")));
  const svg = $("#mapa");
  svg.querySelectorAll("path").forEach(p => {
    const k = S.calc[p.dataset.ine];
    p.setAttribute("class", (esc_ ? claseEsc(k) : claseRet(k)) + (p.dataset.ine === S.sel ? " sel" : ""));
  });
  svg.querySelectorAll("text.lbl").forEach(t => {
    const k = S.calc[t.dataset.ine];
    const cls = esc_ ? claseEsc(k) : claseRet(k);
    t.setAttribute("class", "lbl t-" + cls);
    t.textContent = esc_ ? (k && k.escVox ? k.escVox : "") : (k && k.retNec != null ? Math.round(k.retNec * 100) : "");
  });
  pintarMapaSel();
  // Lo seleccionado, encima del resto para que se vea el borde
  const sel = svg.querySelector(`path[data-ine="${S.sel}"]`);
  if (sel) sel.parentNode.appendChild(sel);

  const ks = Object.values(S.calc).filter(Boolean);
  const cuenta = c => ks.filter(k => (esc_ ? claseEsc(k) : claseRet(k)) === c).length;
  const ret = Math.round(S.ret * 100);
  if (esc_) {
    const entra = ks.filter(k => k.escVox > 0), conc = entra.reduce((a, k) => a + k.escVox, 0);
    $("#mapaTitulo").textContent = `Con un ${ret} % de retención, Vox entraría en ${entra.length} concellos y sacaría ${conc} concejales`;
    $("#mapaNota").textContent = "El número de cada concello son los concejales que saldrían. Mueve la retención arriba para ver cómo cambia.";
  } else {
    $("#mapaTitulo").textContent = "Qué parte del voto de referencia hay que conservar para sacar el primer concejal";
    $("#mapaNota").textContent = "El número es esa retención en %. Cuanto más bajo, más fácil. No depende de la retención elegida.";
  }
  const clases = esc_ ? CLASES_ESC : CLASES_RET;
  $("#leyenda").innerHTML = clases.map(c => `<span><i class="${c.cls}"></i>${c.txt} <b>${cuenta(c.cls)}</b></span>`).join("") +
    (cuenta("sd") ? `<span><i class="sd"></i>Sin datos <b>${cuenta("sd")}</b></span>` : "");
}

// ---------- Tabla ----------
const COLS = [
  { clave: "nombre", txt: "Concello", val: (c) => c.nombre, html: (c) => esc(c.nombre) },
  { clave: "pob", txt: "Habitantes", num: true, val: (c) => c.pob, html: (c) => fmt(c.pob) },
  { clave: "conc", txt: "Concejales", num: true, val: (c) => c.concejales2027, html: (c) => c.concejales2027 },
  { clave: "voxBase", txt: "Vox base", num: true, val: (c, k) => k && k.voxBasePct, html: (c, k) => !k ? "—" : !k.voxBase ? `<span class="dim">no se presentó</span>` : `${fmt(k.voxBase)} <span class="dim">${pct(k.voxBasePct)}</span>${k.voxBaseEsc ? ` · <b>${k.voxBaseEsc}</b>` : ""}` },
  { clave: "voxRef", txt: "Vox referencia", num: true, val: (c, k) => k && k.voxRefPct, html: (c, k) => k ? `${fmt(k.voxRef)} <span class="dim">${pct(k.voxRefPct)}</span>` : "—" },
  { clave: "nec", txt: "Votos 1.er concejal", num: true, val: (c, k) => k && k.necesarios[0], html: (c, k) => k ? `${fmt(k.necesarios[0])} <span class="dim">${pct(k.necPct[0])}</span>` : "—" },
  { clave: "retNec", txt: "Retención necesaria", num: true, val: (c, k) => k && k.retNec, html: (c, k) => k ? `<b>${pct(k.retNec, 0)}</b>` : "—" },
  { clave: "escenario", txt: "Escenario", val: (c, k) => k ? (k.escVox * 10 + (k.proy / (k.necesarios[0] || 1))) : null, html: (c, k) => { const s = estado(k); return `<span class="estado ${s.cls}">${s.txt}</span>`; } },
];

function pintarTabla() {
  const t = $("#tabla");
  const col = COLS.find(c => c.clave === S.orden.clave);
  let filas = Object.entries(S.datos.concellos).filter(([, c]) => c.nombre.toLowerCase().includes(S.filtro));
  filas.sort(([ia, a], [ib, b]) => {
    let va = col.val(a, S.calc[ia]), vb = col.val(b, S.calc[ib]);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    const r = typeof va === "string" ? va.localeCompare(vb, "es") : va - vb;
    return S.orden.asc ? r : -r;
  });
  const baseE = S.datos.elecciones.find(e => e.id === S.base), refE = S.datos.elecciones.find(e => e.id === S.ref);
  const titulo = c => c.clave === "voxBase" && baseE ? `Vox ${baseE.corto}` : c.clave === "voxRef" && refE ? `Vox ${refE.corto}` : c.txt;
  t.innerHTML = `<thead><tr>${COLS.map(c => `<th data-c="${c.clave}" class="${c.num ? "num" : ""} ${c.clave === S.orden.clave ? "orden" + (S.orden.asc ? " asc" : "") : ""}">${esc(titulo(c))}</th>`).join("")}</tr></thead>
  <tbody>${filas.map(([ine, c]) => `<tr data-ine="${ine}" class="${ine === S.sel ? "sel" : ""}">${COLS.map(col => `<td class="${col.num ? "num" : ""} c-${col.clave}" data-l="${esc(titulo(col))}">${col.html(c, S.calc[ine])}</td>`).join("")}</tr>`).join("")}</tbody>`;
  const om = $("#ordenMovil");
  om.innerHTML = COLS.map(c => `<option value="${c.clave}">${esc(titulo(c))}</option>`).join("");
  om.value = S.orden.clave;
  om.onchange = () => { const c = om.value; S.orden = { clave: c, asc: c === "nombre" || c === "retNec" || c === "nec" }; pintarTabla(); };
  t.querySelectorAll("th").forEach(th => th.onclick = () => {
    const c = th.dataset.c;
    S.orden = S.orden.clave === c ? { clave: c, asc: !S.orden.asc } : { clave: c, asc: c === "nombre" || c === "retNec" || c === "nec" };
    pintarTabla();
  });
  t.querySelectorAll("tbody tr").forEach(tr => tr.onclick = () => { seleccionar(tr.dataset.ine); $("#ficha").scrollIntoView({ behavior: "smooth", block: "nearest" }); });
}

// ---------- Ficha ----------
function barras(r, maxPartidos = 8) {
  const val = validos(r);
  const ps = r.partidos.slice(0, maxPartidos);
  const resto = r.partidos.slice(maxPartidos).reduce((a, p) => a + p.v, 0);
  if (resto) ps.push({ s: "Resto", f: "OTROS", v: resto });
  const max = Math.max(...ps.map(p => p.v), 1);
  return `<div class="barras">${ps.map(p => `
    <span class="nom ${p.f === "VOX" ? "vox" : ""}" title="${esc(p.n || p.s)}">${esc(p.s)}</span>
    <span class="pista"><span class="barra" style="display:block;width:${(p.v / max * 100).toFixed(1)}%;background:${COLORES[p.f] || COLORES.OTROS}"></span></span>
    <span class="val">${fmt(p.v)} · ${pct(p.v / val)}${p.e ? ` · <b>${p.e}</b> conc.` : ""}</span>`).join("")}</div>
    <p class="nota">Participación ${pct(r.votantes / r.censo)} · blancos ${fmt(r.blancos)} · nulos ${fmt(r.nulos)}${r.concejales ? ` · ${r.concejales} concejales` : ""}</p>`;
}

function pintarFicha() {
  const f = $("#ficha");
  if (!S.sel) return;
  const c = S.datos.concellos[S.sel], k = S.calc[S.sel];
  const refE = S.datos.elecciones.find(e => e.id === S.ref);
  const base = c.res[S.base];
  let h = `<div class="ficha-cab"><h2>${esc(c.nombre)}</h2>
    <span class="datos-mini">${fmt(c.pob)} hab. (${S.datos.anio_poblacion}) · <b>${c.concejales2027}</b> concejales en 2027${base && base.concejales && base.concejales !== c.concejales2027 ? ` (antes ${base.concejales})` : ""}</span></div>`;

  if (k) {
    const st = estado(k);
    const falta = k.necesarios[0] != null ? k.necesarios[0] - k.proy : null;
    h += `<div class="veredicto ${k.escVox ? "" : "no"}">
      Con el <b>${Math.round(S.ret * 100)} %</b> del voto de ${esc(refE ? refE.corto : "")}
      (${fmt(k.voxRef)} votos${S.partic ? `, que con la participación de la base municipal serían ${fmt(k.voxRefAj)}` : ""}) Vox tendría
      <b>${fmt(k.proy)}</b> votos (${pct(k.proy / k.validosProy)}):
      <b>${k.escVox ? `${k.escVox} concejal${k.escVox > 1 ? "es" : ""}` : "no entraría"}</b>${!k.escVox && falta > 0 ? `; faltarían ${fmt(falta)} votos` : ""}.
    </div>
    <h3>Lo que hace falta</h3>
    <table class="calc"><thead><tr><th></th><th class="num">Votos</th><th class="num">% válidos</th><th class="num">Retención<span class="largo"> necesaria</span></th></tr></thead><tbody>
    ${k.necesarios.map((v, i) => v == null ? "" : `<tr><td>${i + 1}.º concejal</td><td class="num">${fmt(v)}</td><td class="num">${pct(k.necPct[i])}</td><td class="num">${k.voxRefAj ? pct(v / k.voxRefAj, 0) : "—"}</td></tr>`).join("")}
    <tr class="probar"><td>Prueba con</td><td colspan="3"><label><input type="number" id="probar" min="0" step="10" value="${k.proy}" inputmode="numeric"> votos</label> <span id="probarRes"></span></td></tr>
    </tbody></table>
    <p class="nota">Con los demás partidos como en ${esc(S.datos.elecciones.find(e => e.id === S.base).corto)}${S.ajuste ? ", movidos según el cambio entre generales" : ""}. La barrera es el 5 % de los votos válidos.</p>
    <h3>Reparto en el escenario</h3>
    <table><thead><tr><th>Candidatura</th><th class="num">Votos</th><th class="num">%</th><th class="num">Concejales</th></tr></thead><tbody>
    ${[{ s: "VOX", f: "VOX", v: k.proy }, ...k.otros].map((p, i) => ({ ...p, e: k.reparto[i] })).sort((a, b) => b.v - a.v)
      .filter(p => p.v > 0).map(p => `<tr><td><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${COLORES[p.f]};margin-right:6px"></i>${esc(p.s)}</td><td class="num">${fmt(p.v)}</td><td class="num">${pct(p.v / k.validosProy)}</td><td class="num">${p.e || ""}</td></tr>`).join("")}
    </tbody></table>`;
  } else {
    h += `<p class="vacio">No hay datos de la base municipal elegida para este concello.</p>`;
  }

  // Evolución de Vox
  const filas = S.datos.elecciones.filter(e => c.res[e.id]).map(e => {
    const r = c.res[e.id], v = votosFam(r, "VOX");
    const conc = r.partidos.filter(p => p.f === "VOX").reduce((a, p) => a + (p.e || 0), 0);
    return `<tr><td><span class="largo">${esc(e.largo)}</span><span class="corto">${esc(e.corto)}</span></td><td class="num">${v ? fmt(v) : "—"}</td><td class="num">${v ? pct(v / validos(r)) : "—"}</td><td class="num">${e.tipo === "municipales" ? (v ? conc : "no se presentó") : ""}</td></tr>`;
  }).join("");
  h += `<h3>Vox en cada elección</h3><table><thead><tr><th>Elección</th><th class="num">Votos</th><th class="num">% válidos</th><th class="num">Concejales</th></tr></thead><tbody>${filas}</tbody></table>`;

  // Resultados completos
  const disp = S.datos.elecciones.filter(e => c.res[e.id]);
  if (!S.verElec || !c.res[S.verElec]) S.verElec = disp.length ? disp[disp.length - 1].id : null;
  h += `<h3>Resultados</h3><div class="elec-sel">${disp.map(e => `<button data-e="${e.id}" class="${e.id === S.verElec ? "on" : ""}">${esc(e.corto)}</button>`).join("")}</div>`;
  h += S.verElec ? barras(c.res[S.verElec]) : "";
  f.innerHTML = h;

  f.querySelectorAll(".elec-sel button").forEach(b => b.onclick = () => { S.verElec = b.dataset.e; pintarFicha(); });
  const inp = $("#probar");
  if (inp && k) {
    const prueba = () => {
      const v = Math.max(0, +inp.value || 0);
      const e = escanosVox(k.otros, k.blancos, k.n, v);
      const tot = k.otros.reduce((a, p) => a + p.v, 0) + k.blancos + v;
      $("#probarRes").innerHTML = `${pct(v / tot)} → <b>${e ? e + " concejal" + (e > 1 ? "es" : "") : "no entra"}</b>`;
    };
    inp.oninput = prueba; prueba();
  }
}

function seleccionar(ine) {
  S.sel = ine;
  history.replaceState(null, "", "#" + ine);
  pintarMapa(); pintarFicha();
  document.querySelectorAll("#tabla tbody tr").forEach(tr => tr.classList.toggle("sel", tr.dataset.ine === ine));
}

function pintarAyuda() {
  const nombre = id => (S.datos.elecciones.find(e => e.id === id) || {}).corto || "";
  const comp = GENERAL_DE_BASE[S.base];
  $("#ayudaAjuste").textContent = comp === S.ref
    ? `Ahora no cambia nada: la referencia (${nombre(S.ref)}) es la misma generales con la que se compara la base.`
    : `PP, PSOE, BNG, Sumar y Cs suben o bajan en cada concello lo mismo que entre ${nombre(comp)} y ${nombre(S.ref)}. ` +
      "Las listas locales no cambian. Es un escenario más exigente si los demás crecieron.";
}

function todo() {
  pintarAyuda();
  recalcular();
  pintarResumen(); pintarMapa(); pintarTabla(); pintarFicha();
}

// ---------- Tema ----------
function montarTema() {
  const caja = $("#tema");
  const marcar = t => {
    caja.dataset.sel = t;
    caja.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.tema === t));
  };
  marcar(document.documentElement.dataset.tema || "auto");
  caja.querySelectorAll("button").forEach(b => b.onclick = () => {
    const t = b.dataset.tema, raiz = document.documentElement;
    raiz.classList.add("cambiando-tema");
    if (t === "auto") delete raiz.dataset.tema; else raiz.dataset.tema = t;
    try { t === "auto" ? localStorage.removeItem("tema") : localStorage.setItem("tema", t); } catch (e) {}
    marcar(t);
    setTimeout(() => raiz.classList.remove("cambiando-tema"), 350);
  });
}
montarTema();

// ---------- Inicio ----------
Promise.all([fetch("data/datos.json?v=12").then(r => r.json()), fetch("data/mapa.json?v=12").then(r => r.json())])
  .then(([datos, mapa]) => {
    S.datos = datos; S.mapa = mapa;
    montarControles(); montarMapa();
    const h = location.hash.slice(1);
    if (datos.concellos[h]) S.sel = h;
    todo();
    if (!S.sel) {
      // Sin concello en la dirección: se abre el que menos retención necesita
      const mejor = Object.values(S.calc).filter(k => k && k.retNec != null).sort((a, b) => a.retNec - b.retNec)[0];
      if (mejor) { S.sel = mejor.ine; pintarMapa(); pintarFicha(); pintarTabla(); }
    }
  })
  .catch(e => { document.body.insertAdjacentHTML("afterbegin", `<p style="padding:1rem;color:#b3261e">No se pudieron cargar los datos: ${esc(e.message)}</p>`); });
