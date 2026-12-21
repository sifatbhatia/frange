"""Verify the installed target's resources in the final Lynx IPA, not the build tree."""
import argparse
import plistlib
import re
from pathlib import Path
from zipfile import ZipFile


def verify(ipa: Path, bundle: Path, version: str = "") -> None:
    with ZipFile(ipa) as archive:
        targets = [n for n in archive.namelist() if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", n)]
        if len(targets) != 1:
            raise ValueError("Expected one top-level iOS app")
        info = plistlib.loads(archive.read(targets[0]))
        root = targets[0].removesuffix("Info.plist")
        if info.get("CFBundleIdentifier") != "app.frange.ios":
            raise ValueError("Not the Interfrange Lynx app")
        schemes = {scheme for entry in info.get("CFBundleURLTypes", [])
                   for scheme in entry.get("CFBundleURLSchemes", [])}
        if not {"hc", "hermescompanion", "interfrange"} <= schemes or not info.get("NSCameraUsageDescription"):
            raise ValueError("Pairing links or camera usage description missing from packaged iOS app")
        if version and info.get("CFBundleShortVersionString") != version:
            raise ValueError(f"Expected iOS version {version} in the packaged app")
        icon = info.get("CFBundleIcons", {}).get("CFBundlePrimaryIcon", {})
        if icon.get("CFBundleIconName") != "AppIcon":
            raise ValueError("Missing AppIcon primary icon in the packaged app")
        if root + "Assets.car" not in archive.namelist() or not archive.read(root + "Assets.car"):
            raise ValueError("Missing compiled asset catalog in the packaged app")
        expected = bundle.read_bytes()
        if not expected or archive.read(root + "main.lynx.bundle") != expected:
            raise ValueError("Packaged UI differs from the tested Lynx bundle")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ipa", type=Path)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--version", default="", help="Expected iOS release version")
    args = parser.parse_args()
    verify(args.ipa, args.bundle, args.version)
