# Municipales 2027 · Provincia de Pontevedra

Web estática con los resultados de los 61 concellos y una calculadora de lo que hace falta para obtener concejales.

- **Mapa** con dos vistas: concejales que saldrían con la retención elegida (rotulados en cada concello) y retención necesaria para el primer concejal.
- **Ficha por concello**: votos y % para el 1.º, 2.º y 3.º concejal, escenario con la retención elegida, reparto simulado y resultados de cada elección.
- **Tabla** ordenable de todos los concellos.

## Datos

| Elección | Fuente |
|---|---|
| Municipales 2019 y 2023 | Junta Electoral Central, BOE-A-2019-13263 y BOE-A-2023-21146 |
| Generales abril y noviembre 2019, 2023 y 29N 2026 | Ministerio del Interior, páginas por municipio de Grupo Serra (ultimahora.es) |
| Población (concejales de 2027) | INE, padrón a 1 de enero de 2026 |
| Mapa | IGN, a través del paquete es-atlas |

Los resultados ya extraídos están en `datos/`. Para regenerarlos hacen falta los ficheros de `raw/`, que no se suben:

```
python scripts/leer_boe.py        # municipales (necesita pdftotext y los PDF del BOE en raw/boe/)
python scripts/leer_generales.py  # generales
python scripts/build_data.py      # genera docs/data/
```

## Cálculo

- Concejales por población: art. 179 de la LOREG.
- Reparto: D'Hondt con barrera del 5 % de los votos válidos (candidaturas más blancos); los empates se resuelven por votos totales.
- Escenario: los demás partidos como en la base municipal; Vox con su voto en la elección de referencia × retención.
  Por defecto ese voto se escala a la participación de la base municipal. Opcionalmente, los demás partidos se mueven
  según su variación entre las generales comparables.

La web se sirve desde `docs/` con GitHub Pages. Está marcada para que los buscadores no la indexen.
