"""Extrae los resultados municipales de Pontevedra de las resoluciones de la Junta Electoral Central (BOE).

Fuentes oficiales:
  2019: BOE-A-2019-13263 (BOE de 17 de septiembre de 2019)
  2023: BOE-A-2023-21146 (BOE de 12 de octubre de 2023)

Necesita pdftotext (Xpdf o Poppler) con el modo -table. Guarda datos/M2019.json y datos/M2023.json.
Uso:  python scripts/leer_boe.py
"""
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comun import RAW, clave_nombre, guardar, numero, padron_por_nombre  # noqa: E402

FICHEROS = {
    "M2019": ("BOE-A-2019-13263", "https://www.boe.es/boe/dias/2019/09/17/pdfs/BOE-A-2019-13263.pdf"),
    "M2023": ("BOE-A-2023-21146", "https://www.boe.es/boe/dias/2023/10/12/pdfs/BOE-A-2023-21146.pdf"),
}
NUM = r"\d{1,3}(?:\.\d{3})*"
RE_TOTALES = re.compile(rf"^\s*({NUM})\s+({NUM})\s+({NUM})\s+({NUM})\s+({NUM})\s+({NUM})\s*$")
RE_CAND = re.compile(rf"^(\S.*?\))\s{{2,}}({NUM})(?:\s+(\d{{1,2}}))?(?:\s{{3,}}.*)?$")
RUIDO = ("BOLETÍN OFICIAL", "Núm. ", "cve: BOE", "Verificable en", "Candidatura", "Nº. electores")


def texto_pdf(id_boe):
    pdf = os.path.join(RAW, "boe", id_boe + ".pdf")
    if not os.path.exists(pdf):
        raise SystemExit(f"Falta {pdf}: descárgalo de {FICHEROS}")
    return subprocess.run(["pdftotext", "-table", "-enc", "UTF-8", pdf, "-"],
                          capture_output=True, check=True).stdout.decode("utf-8")


def bloques_pontevedra(texto):
    """Divide en bloques «Provincia: PONTEVEDRA … Municipio: X …» y une los que siguen en otra página."""
    trozos = re.split(r"(?m)^Provincia: ", texto)
    bloques = []
    for t in trozos[1:]:
        if not t.startswith("PONTEVEDRA"):
            continue
        m = re.search(r"(?m)^Municipio: (.+?)\s*$", t)
        nombre = m.group(1).strip() if m else None
        if nombre is None and bloques:
            bloques[-1][1] += "\n" + t        # continuación tras salto de página
        else:
            bloques.append([nombre, t])
    return bloques


def parsear_bloque(t):
    lineas = [l.rstrip() for l in t.splitlines()]
    totales = None
    partidos = []
    pendiente = ""      # nombre de candidatura partido en dos líneas
    for l in lineas:
        # La marca lateral del BOE puede compartir renglón con una candidatura: se quita solo ella
        l = re.sub(r"\s*(cve: BOE-A-\d{4}-\d+|Verificable en https?://www\.boe\.es)\s*", "  ", l).rstrip()
        if not l.strip() or any(r in l for r in RUIDO) or re.match(r"^PONTEVEDRA\s+JEZ", l) or l.startswith("Municipio:"):
            continue
        if totales is None:
            m = RE_TOTALES.match(l)
            if m:
                totales = [numero(x) for x in m.groups()]
            continue
        m = RE_CAND.match((pendiente + " " + l.strip()).strip() if pendiente else l)
        if m:
            nombre = re.sub(r"\s+", " ", m.group(1))
            partidos.append({"nombre": nombre, "v": numero(m.group(2)), "e": int(m.group(3) or 0)})
            pendiente = ""
        else:
            pendiente = (pendiente + " " + l.strip()).strip()
    return totales, partidos, pendiente


def siglas_de(nombre):
    m = re.search(r"\(([^()]*)\)\s*$", nombre)
    return (m.group(1).strip() if m else nombre), (nombre[:m.start()].strip() if m else nombre)


def main():
    codigos = padron_por_nombre()
    for eid, (id_boe, _url) in FICHEROS.items():
        texto = texto_pdf(id_boe)
        res = {}
        for nombre, t in bloques_pontevedra(texto):
            if nombre and "E.L.M." in nombre:
                continue    # entidades locales menores: no son el pleno municipal
            ine =codigos.get(clave_nombre(nombre))
            if not ine:
                print(f"  {eid}: «{nombre}» sin código INE")
                continue
            totales, partidos, resto = parsear_bloque(t)
            if not totales:
                print(f"  {eid}: {nombre} sin totales")
                continue
            electores, votantes, a_cand, blancos, validos, nulos = totales
            suma = sum(p["v"] for p in partidos)
            if suma != a_cand or a_cand + blancos != validos or validos + nulos != votantes:
                print(f"  {eid}: {nombre} no cuadra: suma {suma} / candidaturas {a_cand}; resto «{resto}»")
            filas = []
            for p in partidos:
                s, n = siglas_de(p["nombre"])
                fila = {"s": s, "n": n, "v": p["v"]}
                if p["e"]:
                    fila["e"] = p["e"]
                filas.append(fila)
            res[ine] = {"nombre_fuente": nombre, "censo": electores, "votantes": votantes,
                        "blancos": blancos, "nulos": nulos, "partidos": filas,
                        "concejales": sum(p["e"] for p in partidos)}
        print(f"{eid}: {len(res)} concellos")
        guardar(f"{eid}.json", {"fuente": f"BOE {id_boe} (Junta Electoral Central)", "url": _url,
                                "concellos": res})


if __name__ == "__main__":
    main()
