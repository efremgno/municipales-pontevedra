"use strict";

// ---------- Estado ----------
const S = {
  datos: null, mapa: null,
  base: null, ref: null, ret: 1, ajuste: false, partic: true,
  sel: null, verElec: null,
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

// ---------- Clases de retención para el mapa ----------
const CLASES = [
  { max: 0.5, var: "--r1", txt: "Hasta 50 %" },
  { max: 0.75, var: "--r2", txt: "50–75 %" },
  { max: 1.0, var: "--r3", txt: "75–100 %" },
  { max: 1.5, var: "--r4", txt: "100–150 % (hay que crecer)" },
  { max: Infinity, var: "--r5", txt: "Más del 150 %" },
];
function clase(r) {
  if (r == null) return { var: "--r0", txt: "Sin voto de referencia" };
  return CLASES.find(c => r <= c.max);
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
  const xy = p => { const [x, y] = proj(p); return ((x - minX) * esc_).toFixed(1) + "," + ((y - minY) * esc_).toFixed(1); };
  svg.innerHTML = S.mapa.features.map(f => {
    const d = f.geometry.coordinates.map(pol => pol.map(r => "M" + r.map(xy).join("L") + "Z").join("")).join("");
    return `<path data-ine="${f.id}" d="${d}"></path>`;
  }).join("");

  const tip = $("#tip"), wrap = $(".mapa-wrap");
  svg.addEventListener("mousemove", e => {
    const ine = e.target.dataset && e.target.dataset.ine;
    if (!ine) { tip.hidden = true; return; }
    const c = S.datos.concellos[ine], k2 = S.calc[ine], st = estado(k2);
    tip.innerHTML = `<b>${esc(c ? c.nombre : ine)}</b>` + (k2 ?
      `Retención necesaria: <strong>${pct(k2.retNec, 0)}</strong><br>
       Votos para el 1.er concejal: ${fmt(k2.necesarios[0])}<br>
       Escenario: ${fmt(k2.proy)} votos · ${st.txt}` : "Sin datos");
    tip.hidden = false;
    const b = wrap.getBoundingClientRect();
    let x = e.clientX - b.left + 14, y = e.clientY - b.top + 14;
    if (x + 240 > b.width) x = e.clientX - b.left - 250;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  });
  svg.addEventListener("mouseleave", () => { tip.hidden = true; });
  svg.addEventListener("click", e => { const ine = e.target.dataset && e.target.dataset.ine; if (ine) seleccionar(ine); });

  $("#leyenda").innerHTML = [...CLASES, { var: "--r0", txt: "Sin voto de referencia" }]
    .map(c => `<span><i style="background:var(${c.var})"></i>${c.txt}</span>`).join("");
}

function pintarMapa() {
  document.querySelectorAll("#mapa path").forEach(p => {
    const k = S.calc[p.dataset.ine];
    p.style.fill = `var(${clase(k ? k.retNec : null).var})`;
    p.classList.toggle("sel", p.dataset.ine === S.sel);
  });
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
  <tbody>${filas.map(([ine, c]) => `<tr data-ine="${ine}" class="${ine === S.sel ? "sel" : ""}">${COLS.map(col => `<td class="${col.num ? "num" : ""}">${col.html(c, S.calc[ine])}</td>`).join("")}</tr>`).join("")}</tbody>`;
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
    <table class="calc"><thead><tr><th></th><th class="num">Votos</th><th class="num">% válidos</th><th class="num">Retención necesaria</th></tr></thead><tbody>
    ${k.necesarios.map((v, i) => v == null ? "" : `<tr><td>${i + 1}.º concejal</td><td class="num">${fmt(v)}</td><td class="num">${pct(k.necPct[i])}</td><td class="num">${k.voxRefAj ? pct(v / k.voxRefAj, 0) : "—"}</td></tr>`).join("")}
    <tr><td>Prueba con</td><td class="num"><input type="number" id="probar" min="0" step="10" value="${k.proy}"> votos</td><td colspan="2" id="probarRes" class="num"></td></tr>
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
    return `<tr><td>${esc(e.largo)}</td><td class="num">${v ? fmt(v) : "—"}</td><td class="num">${v ? pct(v / validos(r)) : "—"}</td><td class="num">${e.tipo === "municipales" ? (v ? conc : "no se presentó") : ""}</td></tr>`;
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

function todo() {
  recalcular();
  pintarResumen(); pintarMapa(); pintarTabla(); pintarFicha();
}

// ---------- Inicio ----------
Promise.all([fetch("data/datos.json?v=4").then(r => r.json()), fetch("data/mapa.json?v=4").then(r => r.json())])
  .then(([datos, mapa]) => {
    S.datos = datos; S.mapa = mapa;
    montarControles(); montarMapa();
    const h = location.hash.slice(1);
    if (datos.concellos[h]) S.sel = h;
    todo();
  })
  .catch(e => { document.body.insertAdjacentHTML("afterbegin", `<p style="padding:1rem;color:#b3261e">No se pudieron cargar los datos: ${esc(e.message)}</p>`); });
