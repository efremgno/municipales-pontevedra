"""Resultados de las generales por concello de Pontevedra.

El área de descargas de Interior bloquea las descargas automáticas, así que se leen las páginas de
resultados de Grupo Serra (Última Hora), que publican los datos del Ministerio del Interior por municipio:
  - página del 29N: generales 2026 y 2023
  - página del 10N: generales noviembre y abril de 2019

Guarda una copia de cada página en raw/generales/ (para no repetir descargas) y escribe
datos/G2026.json, G2023.json, G2019N.json y G2019A.json.
Uso:  python scripts/leer_generales.py
"""
import html
import os
import re
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comun import RAW, clave_nombre, guardar, numero, padron_por_nombre  # noqa: E402

BASE = "https://www.ultimahora.es"
PAGINAS = {
    # carpeta: (ruta de las páginas, {año en la página: id de elección})
    "29n": ("/elecciones/2026/29n/congreso/", {"2026": "G2026", "2023": "G2023"}),
    "10n": ("/elecciones/2019/10N/congreso-10n/", {"10N": "G2019N", "28A": "G2019A"}),
}
# Páginas que no son concellos (Baleares, España) o que ya no existen. Ojo: «pontevedra-1» es la ciudad.
SALTAR = {"illes-balears", "illes-balears-1", "mallorca", "total-estatal", "cerdedo", "cotobade"}
UA = {"User-Agent": "datos-electorales-pontevedra/1.0 (script de un solo uso)"}


def bajar(url, destino):
    if os.path.exists(destino):
        return open(destino, encoding="utf-8").read()
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        texto = r.read().decode("utf-8", "replace")
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    with open(destino, "w", encoding="utf-8") as f:
        f.write(texto)
    time.sleep(1)
    return texto


def enlaces_concellos(pagina, ruta):
    return sorted(set(re.findall(r'href="(?:https://www\.ultimahora\.es)?(' + re.escape(ruta) + r'[a-z0-9-]+\.html)"', pagina)))


def parsear(pagina):
    nombre = re.search(r"<title>[^<]*Resultados al? Congreso en ([^<|]+)", pagina)
    nombre = html.unescape(nombre.group(1)).strip() if nombre else None
    out = {}
    # Una tabla por elección: «<strong>2026</strong> / Resultados electorales»
    for m in re.finditer(r"<strong>([^<]+)</strong> / Resultados electorales</h5>(.*?)</table>", pagina, re.S):
        anio, tabla = m.group(1).strip(), m.group(2)
        partidos = []
        for fila in re.findall(r"<tr>(.*?)</tr>", tabla, re.S):
            leyenda = re.search(r'<td class="legends"><span[^>]*>\d+ ([^<]*)</span>', fila)
            ab = re.search(r'<abbr title="([^"]*)">', fila)
            celdas = re.findall(r'<td class="text-right">([^<]*)</td>', fila)
            if leyenda and celdas:
                s = html.unescape(leyenda.group(1)).strip()
                partidos.append({"s": s, "n": html.unescape(ab.group(1)).strip() if ab else s,
                                 "v": numero(celdas[0].strip())})
        out[anio] = {"partidos": partidos}
    # Tabla de participación: columnas en el mismo orden que la cabecera
    cab = re.search(r'<td colspan="2" class="text-center"><strong>([^<]+)</strong></td>\s*'
                    r'<td colspan="2" class="text-center"><strong>([^<]+)</strong></td>', pagina)
    if cab:
        anios = [cab.group(1).strip(), cab.group(2).strip()]
        for etiqueta, campo in (("Abstenci", "abst"), ("Participaci", "votantes"), ("Votos en blanco", "blancos"), ("Votos nulos", "nulos")):
            m = re.search(r"<th>" + etiqueta + r"[^<]*</th>((?:\s*<td[^>]*>[^<]*</td>){4})", pagina)
            if m:
                vals = re.findall(r"<td[^>]*>([^<]*)</td>", m.group(1))
                for i, a in enumerate(anios):
                    if a in out:
                        out[a][campo] = numero(vals[i * 2 + 1].strip())
    return nombre, out


def main():
    codigos = padron_por_nombre()
    resultados = {}
    for carpeta, (ruta, ids) in PAGINAS.items():
        vigo = bajar(BASE + ruta + "vigo.html", os.path.join(RAW, "generales", carpeta, "vigo.html"))
        enlaces = enlaces_concellos(vigo, ruta)
        print(f"{carpeta}: {len(enlaces)} enlaces")
        for enlace in enlaces:
            slug = enlace.rsplit("/", 1)[1][:-5]
            if slug in SALTAR:
                continue
            try:
                pagina = bajar(BASE + enlace, os.path.join(RAW, "generales", carpeta, slug + ".html"))
            except urllib.error.HTTPError as e:
                print(f"  {slug}: {e.code}, se omite")
                continue
            nombre, datos = parsear(pagina)
            ine = codigos.get(clave_nombre(nombre or slug))
            if not ine:
                print(f"  {slug} («{nombre}»): no es un concello actual, se omite")
                continue
            for anio, eid in ids.items():
                d = datos.get(anio)
                if not d or "votantes" not in d:
                    print(f"  {slug}: sin datos de {anio}")
                    continue
                suma = sum(p["v"] for p in d["partidos"]) + d.get("blancos", 0) + d.get("nulos", 0)
                if suma != d["votantes"]:
                    print(f"  {eid} {nombre}: partidos+blancos+nulos {suma} ≠ votantes {d['votantes']}")
                resultados.setdefault(eid, {})[ine] = {
                    "nombre_fuente": nombre, "censo": d["votantes"] + d.get("abst", 0), "votantes": d["votantes"],
                    "blancos": d.get("blancos", 0), "nulos": d.get("nulos", 0), "partidos": d["partidos"]}
    for eid, res in resultados.items():
        print(f"{eid}: {len(res)} concellos")
        guardar(f"{eid}.json", {"fuente": "Ministerio del Interior, vía resultados por municipio de Grupo Serra (ultimahora.es)",
                                "concellos": res})


if __name__ == "__main__":
    main()
