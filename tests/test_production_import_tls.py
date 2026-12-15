"""Exercise the external driver against a disposable, certificate-verified PostgreSQL cluster."""
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

from app import production_postgres as pg


def postgres_binary(name):
    found = shutil.which(name)
    if found or os.name != "nt":
        return found
    return next(iter(Path(os.environ["ProgramFiles"]).glob(f"PostgreSQL/*/bin/{name}.exe")), None)


def certificates(root):
    now = datetime.now(timezone.utc)
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    server_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Import test CA")])
    def certificate(name, key):
        return (x509.CertificateBuilder().subject_name(name).issuer_name(ca_name)
                .public_key(key.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1)))
    ca = certificate(ca_name, ca_key).add_extension(x509.BasicConstraints(ca=True, path_length=0), True).sign(ca_key, hashes.SHA256())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
    server = certificate(name, server_key).add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost")]), False).sign(ca_key, hashes.SHA256())
    for file, cert in [("ca.crt", ca), ("server.crt", server)]:
        (root / file).write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    keyfile = root / "server.key"
    keyfile.write_bytes(server_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                serialization.NoEncryption()))
    keyfile.chmod(0o600)


@unittest.skipUnless(postgres_binary("initdb") and postgres_binary("pg_ctl") and
                     not (hasattr(os, "geteuid") and os.geteuid() == 0), "requires local unprivileged PostgreSQL binaries")
class ProductionTlsTests(unittest.TestCase):
    def test_empty_and_sparse_queries_over_verified_tls(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / "data"
            pw = secrets.token_urlsafe(24)
            pwfile = root / "pw"
            pwfile.write_text(pw, encoding="ascii")
            def run(*args):
                with (root / "command.log").open("wb") as log:
                    result = subprocess.run(args, cwd=root, stdin=subprocess.DEVNULL, stdout=log, stderr=log, timeout=60,
                                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                self.assertEqual(result.returncode, 0, (root / "command.log").read_text(errors="replace"))
            run(postgres_binary("initdb"), "-D", data, "-N", "-U", "fixture", "--auth=scram-sha-256",
                "--pwfile", pwfile, "--encoding=UTF8", "--no-locale")
            pwfile.unlink()
            certificates(data)
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
            with (data / "postgresql.conf").open("a") as conf:
                conf.write(f"\nssl=on\nlisten_addresses='127.0.0.1'\nport={port}\nfsync=off\nsynchronous_commit=off\n")
            ctl = postgres_binary("pg_ctl")
            run(ctl, "-D", data, "-l", root / "pg.log", "-w", "start")
            try:
                with patch.dict(os.environ, PRODUCTION_IMPORT_CA=str(data / "ca.crt")):
                    credentials = dict(host="localhost", port=port, dbname="postgres", user="fixture", password=pw)
                    pg.test_connection(credentials)
                    with self.assertRaisesRegex(ValueError, "TLS"):
                        pg.test_connection({**credentials, "host": "127.0.0.1"})
                    production = {"resolution_hours": 1, "grid_anchor": "2026-10-20T00:00:00-03:00", "timezone": "America/Santiago"}
                    period = "SELECT '2026-10-20 00:00'::timestamptz AS desde, '2026-10-20 03:00'::timestamptz AS hasta"
                    readings = "SELECT desde + interval '1 hour' AS fecha_hora, 80::numeric AS valor FROM periodo"
                    at, values = pg.read_series(credentials, pg.import_query(period, readings), production)
                    self.assertEqual(at.isoformat(), "2026-10-20T03:00:00+00:00")
                    self.assertEqual(values, [None, 80, None])
                    _, empty = pg.read_series(credentials, pg.import_query(period, readings + " WHERE false"), production)
                    self.assertEqual(empty, [None] * 3)
                    self.check_materialized_run(credentials, period)
            finally:
                run(ctl, "-D", data, "-m", "fast", "-w", "stop")

    def check_materialized_run(self, credentials, period):
        from cryptography.fernet import Fernet
        from fastapi.testclient import TestClient
        from app.main import create_app
        from app.persistence import AnalystStore
        from tests.mesa_execution_fixture import seed_executable_mesa
        from tests.test_ts3_case_variant_api import RecordingRunQueue, StubValidationService

        # The application database and the connection supplied via the form both use real PostgreSQL.
        store = AnalystStore("postgresql://{user}:{password}@localhost:{port}/{dbname}".format(**credentials))
        try:
            from app.auth import hash_password
            store.create_user(email="fixture@example.test", display_name="Fixture", role="admin",
                              password_hash=hash_password(secrets.token_urlsafe()))
            fixture = seed_executable_mesa(store)
            sid = fixture["scenario"]["id"]
            url = f"/api/scenarios/{sid}/mesa"
            app = create_app(store=store, auth_enabled=False, run_queue=RecordingRunQueue(),
                             validation_service=StubValidationService())
            with TestClient(app) as client, patch.dict(os.environ, PRODUCTION_IMPORT_KEY=Fernet.generate_key().decode()):
                base = url + "/production/imports"
                state = client.get(base).json()
                response = client.put(base + "/connection", json=credentials)
                self.assertEqual(response.status_code, 204, response.text)
                for series in state["series"]:
                    response = client.put(base + "/query", json={"key": series["key"], "period_sql": period,
                        "data_sql": """SELECT d AS fecha_hora, 2 AS valor FROM periodo,
                        generate_series(desde, hasta - interval '1 hour', interval '1 hour') d"""})
                    self.assertEqual(response.status_code, 204, response.text)
                self.assertEqual(client.post(base + "/refresh").status_code, 204)
                for series in client.get(base).json()["series"]:
                    self.assertIsNotNone(series["last_success"], series["last_error"])
                payload = {"case_id": fixture["case"]["id"], "variant_id": state["variant_id"],
                    "range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00",
                    "timezone": "America/Santiago", "resolution_hours": 1}
                preview = client.post(url + "/execution/preview", json=payload)
                self.assertEqual(preview.status_code, 200, preview.text)
                result = client.post(url + "/execution/runs", json={**payload,
                    "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "production-import"})
                self.assertEqual(result.status_code, 201, result.text)
                version = store.get_scenario_version(result.json()["scenario_version_id"])
                self.assertEqual([p["load_demand_mw"]["load_north"] for p in version["system_case_json"]["time_series"]], [2, 2])
        finally:
            store.close()
