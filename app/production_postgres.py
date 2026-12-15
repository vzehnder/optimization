"""Read a single production series from a separately authenticated PostgreSQL source."""
import json
import math
import os
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import psycopg
from cryptography.fernet import Fernet, InvalidToken
from pglast import ast, parse_sql, parser
from pglast.stream import RawStream
from pglast.visitors import Visitor


MAX_INTERVALS = 1048575


def cipher():
    try:
        return Fernet(os.environ["PRODUCTION_IMPORT_KEY"].encode("ascii"))
    except (KeyError, ValueError, UnicodeError):
        raise ValueError("Configura una clave Fernet válida en PRODUCTION_IMPORT_KEY del servidor.") from None


def encrypt_credentials(credentials):
    return cipher().encrypt(json.dumps(credentials).encode()).decode()


def decrypt_credentials(token):
    try:
        return json.loads(cipher().decrypt(token.encode()))
    except InvalidToken:
        raise ValueError("La clave del servidor no permite abrir la conexión guardada.") from None


def connect(credentials):
    return psycopg.connect(**credentials, sslmode="verify-full", gssencmode="disable",
        sslrootcert=os.environ.get("PRODUCTION_IMPORT_CA") or "system", connect_timeout=8,
        application_name="mesa_importacion", options="-c default_transaction_read_only=on -c statement_timeout=30000")


def test_connection(credentials):
    try:
        with connect(credentials) as conn:
            conn.execute("SELECT 1").fetchone()
    except (psycopg.Error, OSError, ValueError):
        raise ValueError("No se pudo verificar la conexión. Revisa los datos de acceso y el certificado TLS.") from None


class SelectOnly(Visitor):
    def visit(self, ancestors, node):
        if type(node).__name__.endswith("Stmt") and not isinstance(node, ast.SelectStmt):
            raise ValueError("Cada bloque debe contener una sola consulta SELECT de lectura.")
        if isinstance(node, ast.SelectStmt) and (node.intoClause or node.lockingClause):
            raise ValueError("La consulta debe ser de solo lectura.")


def select_body(source):
    try:
        statements = parse_sql(source)
    except parser.ParseError:
        raise ValueError("Revisa la sintaxis SQL del bloque.") from None
    if len(statements) != 1 or not isinstance(statements[0].stmt, ast.SelectStmt):
        raise ValueError("Cada bloque debe contener una sola consulta SELECT de lectura.")
    statement = statements[0].stmt
    SelectOnly()(statement)
    return RawStream()(statement)


def import_query(period_sql, data_sql):
    # Re-emit the parsed SELECTs, so SQL comments and delimiters cannot escape the CTEs.
    return f"""WITH periodo AS MATERIALIZED ({select_body(period_sql)}),
        datos AS ({select_body(data_sql)})
        SELECT (SELECT desde FROM periodo), (SELECT hasta FROM periodo), d.fecha_hora, d.valor, d.present
        FROM (SELECT 1) anchor LEFT JOIN
            (SELECT fecha_hora, valor, TRUE AS present FROM datos) d ON TRUE
        LIMIT {MAX_INTERVALS + 1}"""


def utc(value):
    if not isinstance(value, datetime) or value.tzinfo is None:
        raise ValueError("Usa fechas PostgreSQL timestamptz con zona horaria.")
    return value.astimezone(timezone.utc)


def read_series(credentials, query, production):
    try:
        with connect(credentials) as conn:
            conn.execute("SELECT set_config('TimeZone', %s, true)", (production["timezone"],))
            with conn.cursor(name="production_series") as cursor:
                cursor.execute(query)
                return read_rows(iter(cursor), production)
    except (psycopg.Error, OSError):
        raise ValueError("Falló la consulta PostgreSQL. Revisa la conexión, los permisos y las columnas del SQL.") from None


def read_rows(rows, production):
    from itertools import chain
    first = next(rows, None)
    if first is None:
        raise ValueError("El bloque periodo debe devolver exactamente una fila.")
    start, end = utc(first[0]), utc(first[1])
    step = timedelta(hours=production["resolution_hours"])
    count, remainder = divmod(end - start, step)
    if remainder or (start - datetime.fromisoformat(production["grid_anchor"])) % step or not 0 < count <= MAX_INTERVALS:
        raise ValueError("El período debe cubrir intervalos completos alineados a la grilla de Producción.")
    values = [None] * count
    seen = set()
    for _, _, timestamp, value, present in chain([first], rows):
        if not present:  # LEFT JOIN sentinel for a valid, entirely empty period.
            continue
        at = utc(timestamp)
        index, remainder = divmod(at - start, step)
        if remainder or not 0 <= index < count:
            raise ValueError(f"Fecha fuera del período o desalineada: {at.isoformat()}.")
        if index in seen:
            raise ValueError(f"Fecha duplicada: {at.isoformat()}.")
        seen.add(index)
        if value is not None:
            if type(value) not in (int, float, Decimal) or not math.isfinite(value):
                raise ValueError(f"El valor de {at.isoformat()} debe ser numérico finito o NULL.")
            values[index] = float(value)
    return start, values
