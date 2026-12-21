"""Check the final, unsigned MSIX against the remote bundle just tested in CI."""

import argparse
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree
from zipfile import ZipFile


def verify(package: Path, dist: Path, version: str = "") -> None:
    expected = {"remote/remote.mjs": dist / "remote.mjs"}
    expected.update(
        ("remote/" + path.relative_to(dist).as_posix(), path)
        for path in (dist / "phone").rglob("*") if path.is_file()
    )
    if "remote/phone/index.html" not in expected:
        raise ValueError("Missing phone client")
    with ZipFile(package) as archive:
        names = archive.namelist()
        if "AppxSignature.p7x" in names or archive.testzip() is not None:
            raise ValueError("Expected an intact unsigned package")
        identity = ElementTree.fromstring(archive.read("AppxManifest.xml")).find("{*}Identity")
        if identity is None or identity.get("Name") != "Frange.App" or identity.get("ProcessorArchitecture") != "x64":
            raise ValueError("Not the Interfrange x64 package")
        if version and identity.get("Version") != version:
            raise ValueError(f"Expected Windows version {version} in the packaged app")
        if any(n.lower().endswith((".pfx", ".pem", ".key", ".env", ".cer", "bridge.json")) for n in names):
            raise ValueError("Unexpected local file in MSIX")
        parts = [n for n in names if n.startswith("remote/")]
        if len(parts) != len(expected) or {unquote(n) for n in parts} != set(expected):
            raise ValueError("Remote files missing, duplicated or stale")
        for name in parts:
            if archive.read(name) != expected[unquote(name)].read_bytes():
                raise ValueError(f"Packaged content changed: {name}")
    print(f"Verified {len(expected)} remote files in unsigned MSIX")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("msix", type=Path)
    parser.add_argument("--version", default="", help="Expected four-part MSIX version")
    args = parser.parse_args()
    verify(args.msix, Path(__file__).parent / "dist", args.version)
