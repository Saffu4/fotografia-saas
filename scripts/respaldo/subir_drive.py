"""Sube los archivos del respaldo al Google Drive por medio del receptor
de Apps Script (scripts/respaldo/drive_receptor.gs) y borra las copias viejas.

Uso: python subir_drive.py <carpeta YYYY-MM-DD> <archivo> [<archivo> ...]
Variables de entorno: DRIVE_URL (URL del receptor) y DRIVE_CLAVE.
"""
import base64
import json
import os
import sys
import urllib.request

GUARDAR_SEMANAS = 12


def enviar(datos):
    req = urllib.request.Request(
        os.environ["DRIVE_URL"],
        data=json.dumps(datos).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    # Apps Script responde con una redirección; urllib la sigue con GET,
    # que es como Google entrega la respuesta del doPost.
    with urllib.request.urlopen(req, timeout=300) as r:
        cuerpo = r.read().decode("utf-8", "replace")
    try:
        resp = json.loads(cuerpo)
    except ValueError:
        sys.exit(f"Respuesta inesperada del receptor de Drive: {cuerpo[:300]}")
    if not resp.get("ok"):
        sys.exit(f"El receptor de Drive rechazó la petición: {resp.get('error')}")
    return resp


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    if not os.environ.get("DRIVE_URL") or not os.environ.get("DRIVE_CLAVE"):
        sys.exit("Faltan los secretos DRIVE_URL o DRIVE_CLAVE en GitHub.")
    clave = os.environ["DRIVE_CLAVE"]
    carpeta = sys.argv[1]
    for ruta in sys.argv[2:]:
        with open(ruta, "rb") as f:
            contenido = f.read()
        if not contenido:
            sys.exit(f"{ruta} está vacío; no se sube.")
        resp = enviar({
            "clave": clave,
            "accion": "subir",
            "carpeta": carpeta,
            "nombre": os.path.basename(ruta),
            "base64": base64.b64encode(contenido).decode(),
        })
        print(f"Subido {os.path.basename(ruta)} ({len(contenido) / 1024:.0f} KB) -> {resp.get('url', '')}")
    resp = enviar({"clave": clave, "accion": "limpiar", "guardar": GUARDAR_SEMANAS})
    print(f"Copias en Drive: {resp.get('quedan')}; enviadas a la papelera: {resp.get('borradas')}")


if __name__ == "__main__":
    main()
