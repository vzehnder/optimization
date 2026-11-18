"""Identify the local EnergyDispatch runtime used for a frozen production input."""
import hashlib
import platform
import shutil
import subprocess
import tomllib
from functools import lru_cache
from pathlib import Path

from app.validation import resolve_julia_executable


@lru_cache(maxsize=8)
def _julia_version(path, mtime_ns, size):
    result = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=8, check=True)
    prefix = "julia version "
    if not result.stdout.startswith(prefix):
        raise ValueError("Versión de Julia desconocida.")
    return result.stdout.strip()[len(prefix):]


@lru_cache(maxsize=8)
def _project_versions(root, files):
    hashes = {}
    for name, _, _ in files:
        hashes[name] = hashlib.sha256((root / name).read_bytes()).hexdigest()
    manifest = tomllib.loads((root / "Manifest.toml").read_text(encoding="utf8"))
    project = tomllib.loads((root / "Project.toml").read_text(encoding="utf8"))
    from app.variant_revisions import fingerprint
    return {"engine": project["name"], "engine_version": project["version"],
            "engine_sha256": fingerprint(hashes), "dependencies_sha256": hashes["Manifest.toml"],
            "dependencies": manifest["deps"],
            "solver": "HiGHS", "solver_version": manifest["deps"]["HiGHS_jll"][0]["version"],
            "solver_package_version": manifest["deps"]["HiGHS"][0]["version"]}


def execution_environment(contract, *, root=None, executable=None):
    root = root or Path(__file__).resolve().parents[1]
    try:
        executable = shutil.which(executable or resolve_julia_executable())
        if not executable:
            return None
        stat = Path(executable).stat()
        julia = _julia_version(executable, stat.st_mtime_ns, stat.st_size)
        paths = [root / name for name in ("Manifest.toml", "Project.toml", "scripts/run_system_case.jl",
                                          "scripts/validate_system_case.jl")]
        paths.extend(sorted((root / "src").rglob("*.jl")))
        preferences = root / "LocalPreferences.toml"
        if preferences.is_file():
            paths.append(preferences)
        files = []
        for path in paths:
            stat = path.stat()
            files.append((path.relative_to(root).as_posix(), stat.st_mtime_ns, stat.st_size))
        return {**_project_versions(root, tuple(files)), "contract": contract, "julia_version": julia,
                "platform": platform.system(), "architecture": platform.machine()}
    except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError):
        return None
