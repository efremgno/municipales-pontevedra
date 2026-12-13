"""Utilidades compartidas por los scripts de datos."""
import json
import os
import re
import unicodedata

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(RAIZ, "raw")
INTERMEDIOS = os.path.join(RAIZ, "datos")   # resultados ya extraídos, sí se suben al repositorio


def clave_nombre(nombre):
    """Normaliza un nombre de municipio para emparejar fuentes distintas.

    «GROVE, O», «Grove (O)», «O Grove» y «grove-o» dan lo mismo.
    """
    s = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode().upper()
    s = s.replace("-", " ")
    m = re.match(r"^(.*?)\s*[,(]\s*(A|O|AS|OS)\s*\)?$", s.strip())
    if m:
        s = f"{m.group(2)} {m.group(1)}"
    s = re.sub(r"[^A-Z ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def padron_por_nombre():
    """{clave_nombre: código INE} de los 61 concellos actuales."""
    d = json.load(open(os.path.join(RAW, "padron.json"), encoding="utf-8"))
    out = {}
    for serie in d:
        prov, sexo = serie["MetaData"][0], serie["MetaData"][1]
        if sexo["Codigo"] == "0" and len(prov["Codigo"]) == 5 and serie["Data"]:
            out[clave_nombre(prov["Nombre"])] = prov["Codigo"]
    return out


def numero(s):
    return int(s.replace(".", "")) if s else 0


def guardar(nombre, datos):
    os.makedirs(INTERMEDIOS, exist_ok=True)
    with open(os.path.join(INTERMEDIOS, nombre), "w", encoding="utf-8") as f:
        json.dump(datos, f, ensure_ascii=False, indent=1)
