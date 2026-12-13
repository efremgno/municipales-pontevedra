"""Prepara los datos de la web.

Entradas:
  - datos/*.json: resultados por concello ya extraídos (scripts/leer_boe.py y scripts/leer_generales.py).
  - raw/padron.json: INE, tabla 2890 (cifras oficiales del padrón, provincia de Pontevedra).
  - raw/atlas.json: límites municipales (paquete es-atlas, a partir del IGN).

Salidas (docs/data/):
  - datos.json: concellos, población, concejales y resultados de cada elección.
  - mapa.json: contornos de los 61 concellos en GeoJSON simplificado.

Uso:  python scripts/build_data.py
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comun import INTERMEDIOS, RAIZ, RAW  # noqa: E402

SALIDA = os.path.join(RAIZ, "docs", "data")
PROV = "36"

# Elecciones, en orden cronológico: (id, nombre corto, nombre largo, tipo)
ELECCIONES = [
    ("G2019A", "Gen. A-2019", "Generales 28 de abril de 2019", "generales"),
    ("M2019", "Mun. 2019", "Municipales 26 de mayo de 2019", "municipales"),
    ("G2019N", "Gen. N-2019", "Generales 10 de noviembre de 2019", "generales"),
    ("M2023", "Mun. 2023", "Municipales 28 de mayo de 2023", "municipales"),
    ("G2023", "Gen. 2023", "Generales 23 de julio de 2023", "generales"),
    ("G2026", "Gen. 2026", "Generales 29 de noviembre de 2026", "generales"),
]

# Familias de partidos, para colores y para comparar entre elecciones.
# Las grandes se reconocen por siglas o por el nombre completo; Sumar y Cs solo por siglas,
# porque palabras como «común» o «ciudadanos» aparecen en muchas candidaturas locales.
FAMILIAS_NOMBRE = [
    ("VOX", r"^VOX\b"),
    ("PP", r"^(PP|PPdeG)\b|^PARTIDO POPULAR"),
    ("PSOE", r"PSOE|^PSdeG"),
    ("BNG", r"^BNG\b|^BLOQUE NACIONALISTA GALEGO"),
]
FAMILIAS_SIGLAS = [
    ("SUMAR", r"^(SUMAR|PODEMOS|UNIDAS PODEMOS|EU\b|EN COM[ÚU]N|EN MAREA|SON EN COM[ÚU]N|MAREA|M[ÁA]S PA[ÍI]S|FRENTE AMPLIO)"),
    ("CS", r"^C'?s$"),
]


def familia(siglas, nombre=""):
    for fam, patron in FAMILIAS_NOMBRE:
        if re.search(patron, siglas, re.IGNORECASE) or re.search(patron, nombre, re.IGNORECASE):
            return fam
    for fam, patron in FAMILIAS_SIGLAS:
        if re.search(patron, siglas.strip(), re.IGNORECASE):
            return fam
    return "OTROS"


def concejales_por_poblacion(pob):
    """Art. 179 LOREG."""
    if pob <= 100:
        return 3
    if pob <= 250:
        return 5
    for limite, n in ((1000, 7), (2000, 9), (5000, 11), (10000, 13), (20000, 17), (50000, 21), (100000, 25)):
        if pob <= limite:
            return n
    n = 25 + -(-(pob - 100000) // 100000)
    return n + 1 if n % 2 == 0 else n


def cargar_padron():
    d = json.load(open(os.path.join(RAW, "padron.json"), encoding="utf-8"))
    out = {}
    for serie in d:
        prov, sexo = serie["MetaData"][0], serie["MetaData"][1]
        if sexo["Codigo"] != "0" or len(prov["Codigo"]) != 5 or not serie["Data"]:
            continue
        datos = {str(x["Anyo"]): int(x["Valor"]) for x in serie["Data"]}
        nombre = prov["Nombre"]
        m = re.match(r"^(.*), (A|O|As|Os)$", nombre)  # «Porriño, O» -> «O Porriño»
        if m:
            nombre = f"{m.group(2)} {m.group(1)}"
        out[prov["Codigo"]] = {"nombre": nombre, "pob": datos}
    return out


def cargar_mapa():
    """Convierte la parte de Pontevedra del TopoJSON a GeoJSON con coordenadas redondeadas."""
    topo = json.load(open(os.path.join(RAW, "atlas.json"), encoding="utf-8"))
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcos = []
    for arco in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arco:
            x += dx
            y += dy
            pts.append([round(x * sx + tx, 4), round(y * sy + ty, 4)])
        arcos.append(pts)

    def anillo(indices):
        pts = []
        for i in indices:
            a = arcos[i] if i >= 0 else arcos[~i][::-1]
            pts.extend(a if not pts else a[1:])
        return pts

    feats = []
    for g in topo["objects"]["municipalities"]["geometries"]:
        ine = str(g["id"]).zfill(5)
        if not ine.startswith(PROV):
            continue
        if g["type"] == "Polygon":
            coords = [[anillo(r) for r in g["arcs"]]]
        else:
            coords = [[anillo(r) for r in poly] for poly in g["arcs"]]
        feats.append({"type": "Feature", "id": ine,
                      "geometry": {"type": "MultiPolygon", "coordinates": coords}})
    return {"type": "FeatureCollection", "features": feats}


def main():
    os.makedirs(SALIDA, exist_ok=True)
    padron = cargar_padron()
    anio_pob = max(max(p["pob"]) for p in padron.values())
    concellos = {}
    for ine, p in padron.items():
        if anio_pob not in p["pob"]:
            continue  # municipios desaparecidos (Cerdedo y Cotobade)
        pob = p["pob"][anio_pob]
        concellos[ine] = {"nombre": p["nombre"], "pob": pob,
                          "concejales2027": concejales_por_poblacion(pob), "res": {}}

    elecciones = []
    for eid, corto, largo, tipo in ELECCIONES:
        ruta = os.path.join(INTERMEDIOS, eid + ".json")
        if not os.path.exists(ruta):
            print(f"Falta {ruta}: se omite {largo}")
            continue
        fuente = json.load(open(ruta, encoding="utf-8"))
        for ine, r in fuente["concellos"].items():
            partidos = []
            for p in sorted(r["partidos"], key=lambda p: -p["v"]):
                fam = familia(p["s"], p["n"])
                fila = {"s": p["s"], "n": p["n"], "f": fam, "v": p["v"]}
                if p.get("e"):
                    fila["e"] = p["e"]
                partidos.append(fila)
            res = {"censo": r["censo"], "votantes": r["votantes"], "blancos": r["blancos"],
                   "nulos": r["nulos"], "partidos": partidos}
            if r.get("concejales"):
                res["concejales"] = r["concejales"]
            concellos[ine]["res"][eid] = res
        print(f"{largo}: {len(fuente['concellos'])} concellos")
        elecciones.append({"id": eid, "corto": corto, "largo": largo, "tipo": tipo, "fuente": fuente["fuente"]})

    datos = {"anio_poblacion": int(anio_pob), "elecciones": elecciones, "concellos": concellos}
    with open(os.path.join(SALIDA, "datos.json"), "w", encoding="utf-8") as fh:
        json.dump(datos, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(SALIDA, "mapa.json"), "w", encoding="utf-8") as fh:
        json.dump(cargar_mapa(), fh, separators=(",", ":"))
    print(f"Listo: {len(concellos)} concellos, {len(elecciones)} elecciones, población {anio_pob}")


if __name__ == "__main__":
    main()
