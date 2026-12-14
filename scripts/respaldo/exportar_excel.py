"""Excel legible con los datos de Fotoshow, para el respaldo semanal.

Uso: python exportar_excel.py <archivo.xlsx>
La conexión se toma de la variable de entorno SUPABASE_DB_URL.

Lee cada tabla completa (select *) y arma las hojas en Python, así una
columna que falte en una versión vieja de la base no rompe el respaldo.
"""
import os
import sys
from datetime import datetime, date
from decimal import Decimal
from zoneinfo import ZoneInfo

import psycopg2
import psycopg2.extras
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter

BOGOTA = ZoneInfo("America/Bogota")
FUENTE = "Arial"
MONEDA = '"$"#,##0;-"$"#,##0;"-"'


def tabla(cur, nombre, orden=None):
    """Todas las filas de public.<nombre>, o [] si la tabla no existe."""
    try:
        cur.execute("savepoint s")
        sql = f'select * from public."{nombre}"'
        if orden:
            sql += f" order by {orden}"
        cur.execute(sql)
        filas = [dict(f) for f in cur.fetchall()]
        cur.execute("release savepoint s")
        return filas
    except psycopg2.Error:
        cur.execute("rollback to savepoint s")
        return []


def local(v):
    """timestamptz -> hora de Colombia sin zona (Excel no guarda zonas)."""
    if isinstance(v, datetime) and v.tzinfo is not None:
        return v.astimezone(BOGOTA).replace(tzinfo=None)
    return v


def num(v):
    return float(v) if isinstance(v, Decimal) else v


def hoja(wb, titulo, columnas, filas):
    """columnas: lista de (encabezado, formato) con formato en
    {'texto','moneda','fecha','fechahora','entero','decimal'}."""
    ws = wb.create_sheet(titulo)
    negrita = Font(name=FUENTE, bold=True, color="FFFFFF")
    relleno = PatternFill("solid", start_color="1F3A5F")
    normal = Font(name=FUENTE)
    ws.append([c[0] for c in columnas])
    for celda in ws[1]:
        celda.font = negrita
        celda.fill = relleno
        celda.alignment = Alignment(vertical="center")
    formatos = {
        "moneda": MONEDA,
        "fecha": "yyyy-mm-dd",
        "fechahora": "yyyy-mm-dd hh:mm",
        "entero": "#,##0",
        "decimal": "#,##0.00",
    }
    for fila in filas:
        ws.append([num(local(v)) for v in fila])
    for i, (enc, fmt) in enumerate(columnas, start=1):
        letra = get_column_letter(i)
        ancho = max([len(str(enc))] + [len(str(f[i - 1])) for f in filas[:500] if f[i - 1] is not None])
        ws.column_dimensions[letra].width = min(max(ancho + 2, 10), 45)
        for celda in ws[letra][1:]:
            celda.font = normal
            if fmt in formatos:
                celda.number_format = formatos[fmt]
    ws.freeze_panes = "A2"
    if filas:
        ws.auto_filter.ref = f"A1:{get_column_letter(len(columnas))}{len(filas) + 1}"
    return ws


def main(salida):
    url = os.environ.get("SUPABASE_DB_URL")
    if not url:
        sys.exit("Falta la variable SUPABASE_DB_URL")
    con = psycopg2.connect(url)
    con.set_session(readonly=True)
    cur = con.cursor(cursor_factory=psycopg2.extras.RealDictCursor)

    # Nombres de usuarios (perfil o correo) para las columnas "registrado por".
    usuarios = {}
    try:
        cur.execute("savepoint s")
        cur.execute(
            "select u.id, coalesce(nullif(btrim(p.nombre), ''), u.email) as quien "
            "from auth.users u left join public.perfiles p on p.user_id = u.id"
        )
        usuarios = {f["id"]: f["quien"] for f in cur.fetchall()}
        cur.execute("release savepoint s")
    except psycopg2.Error:
        cur.execute("rollback to savepoint s")
    quien = lambda uid: usuarios.get(uid, "") if uid else ""

    clientes = tabla(cur, "clients", "name")
    pedidos = tabla(cur, "orders", "created_at")
    abonos = tabla(cur, "payments", "payment_date")
    salidas = tabla(cur, "caja_salidas", "fecha")
    cierres = tabla(cur, "cierres_caja", "fecha")
    productos = tabla(cur, "productos", "nombre")
    movimientos = tabla(cur, "inventario_movimientos", "created_at")
    tipos = {t["id"]: t.get("nombre", "") for t in tabla(cur, "tipos_cliente")}
    con.close()

    cli = {c["id"]: c for c in clientes}
    ped = {p["id"]: p for p in pedidos}
    prod = {p["id"]: p for p in productos}
    abonado = {}
    for a in abonos:
        abonado[a["order_id"]] = abonado.get(a["order_id"], 0) + float(a["amount"] or 0)

    wb = Workbook()
    wb.remove(wb.active)

    generado = datetime.now(BOGOTA).replace(tzinfo=None)
    resumen = wb.create_sheet("Resumen")
    resumen.append(["Respaldo semanal Fotoshow"])
    resumen["A1"].font = Font(name=FUENTE, bold=True, size=14)
    resumen.append(["Generado (hora Colombia)", generado])
    resumen["B2"].number_format = "yyyy-mm-dd hh:mm"
    resumen.append([])
    resumen.append(["Hoja", "Filas"])
    for celda in resumen[4]:
        celda.font = Font(name=FUENTE, bold=True)
    for nombre, filas in [
        ("Pedidos", pedidos), ("Abonos", abonos), ("Clientes", clientes),
        ("Salidas de caja", salidas), ("Cierres de caja", cierres),
        ("Inventario", productos), ("Movimientos inventario", movimientos),
    ]:
        resumen.append([nombre, len(filas)])
    resumen.append([])
    resumen.append(["Este Excel es para consultar. Para restaurar el sistema se usa el archivo .dump de la misma carpeta."])
    for fila in resumen.iter_rows(min_row=2):
        for celda in fila:
            if not celda.font.bold:
                celda.font = Font(name=FUENTE)
    resumen.column_dimensions["A"].width = 28
    resumen.column_dimensions["B"].width = 20

    hoja(wb, "Pedidos", [
        ("N° pedido", "texto"), ("Fecha", "fecha"), ("Cliente", "texto"), ("Teléfono", "texto"),
        ("Tipo de trabajo", "texto"), ("Valor normal", "moneda"), ("Descuento", "moneda"),
        ("Total", "moneda"), ("Abonado", "moneda"), ("Saldo", "moneda"), ("Estado", "texto"),
        ("Responsable", "texto"), ("Observaciones", "texto"), ("Creado", "fechahora"),
    ], [[
        p.get("order_number"), p.get("date"),
        (cli.get(p.get("client_id")) or {}).get("name", ""),
        (cli.get(p.get("client_id")) or {}).get("phone", ""),
        p.get("work_type"), p.get("subtotal") if p.get("subtotal") is not None else p.get("total"),
        p.get("descuento") or 0, p.get("total"), abonado.get(p["id"], 0), p.get("balance"),
        p.get("status"), p.get("responsible"), p.get("observations"), p.get("created_at"),
    ] for p in pedidos])

    hoja(wb, "Abonos", [
        ("Fecha del pago", "fechahora"), ("N° pedido", "texto"), ("Cliente", "texto"),
        ("Monto", "moneda"), ("Medio", "texto"), ("Detalle", "texto"),
        ("Verificado", "texto"), ("Registrado por", "texto"),
    ], [[
        a.get("payment_date"), (ped.get(a["order_id"]) or {}).get("order_number", ""),
        (cli.get((ped.get(a["order_id"]) or {}).get("client_id")) or {}).get("name", ""),
        a.get("amount"), a.get("medio") or "", a.get("medio_detalle") or "",
        "Sí" if a.get("verificado_en") else "", quien(a.get("registrado_por")),
    ] for a in abonos])

    hoja(wb, "Clientes", [
        ("Nombre", "texto"), ("Teléfono", "texto"), ("Dirección", "texto"),
        ("Tipo de cliente", "texto"), ("Mostrador", "texto"), ("Creado", "fechahora"),
    ], [[
        c.get("name"), c.get("phone"), c.get("address"), tipos.get(c.get("tipo_cliente_id"), ""),
        "Sí" if c.get("es_mostrador") else "", c.get("created_at"),
    ] for c in clientes])

    hoja(wb, "Salidas de caja", [
        ("Fecha", "fechahora"), ("Tipo", "texto"), ("Concepto", "texto"),
        ("Monto", "moneda"), ("Registrado por", "texto"),
    ], [[s.get("fecha"), s.get("tipo"), s.get("concepto"), s.get("monto"), quien(s.get("registrado_por"))]
        for s in salidas])

    hoja(wb, "Cierres de caja", [
        ("Día", "fecha"), ("Base", "moneda"), ("Efectivo cobrado", "moneda"), ("Salidas", "moneda"),
        ("Efectivo esperado", "moneda"), ("Efectivo contado", "moneda"), ("Diferencia", "moneda"),
        ("Transferencias", "moneda"), ("Transf. sin verificar", "entero"), ("Abonos", "entero"),
        ("Nota", "texto"), ("Cerrado por", "texto"), ("Cerrado", "fechahora"),
    ], [[
        c.get("fecha"), c.get("base"), c.get("efectivo_cobrado"), c.get("salidas"),
        c.get("efectivo_esperado"), c.get("efectivo_contado"), c.get("diferencia"),
        c.get("transferencias"), c.get("transf_sin_verificar"), c.get("abonos"), c.get("nota"),
        quien(c.get("cerrado_por")), c.get("cerrado_en"),
    ] for c in cierres])

    hoja(wb, "Inventario", [
        ("Producto", "texto"), ("Unidad", "texto"), ("Existencia", "entero"), ("Mínimo", "entero"),
        ("Costo promedio", "decimal"), ("Por área (láser)", "texto"), ("Activo", "texto"),
    ], [[
        p.get("nombre"), p.get("unidad"), p.get("existencia"), p.get("minimo"), p.get("costo"),
        "Sí" if p.get("por_area") else "", "Sí" if p.get("activo", True) else "No",
    ] for p in productos])

    hoja(wb, "Movimientos inventario", [
        ("Fecha", "fechahora"), ("Producto", "texto"), ("Tipo", "texto"), ("Cantidad", "entero"),
        ("Costo unitario", "decimal"), ("N° pedido", "texto"), ("Nota", "texto"),
        ("Existencia después", "entero"), ("Registrado por", "texto"),
    ], [[
        m.get("created_at"), (prod.get(m.get("producto_id")) or {}).get("nombre", ""), m.get("tipo"),
        m.get("cantidad"), m.get("costo_unitario"),
        (ped.get(m.get("order_id")) or {}).get("order_number", ""), m.get("nota"),
        m.get("existencia_despues"), quien(m.get("registrado_por")),
    ] for m in movimientos])

    wb.save(salida)
    print(f"Excel listo: {salida} ({len(pedidos)} pedidos, {len(abonos)} abonos)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "fotoshow.xlsx")
