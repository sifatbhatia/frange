"""Verify the installed target's resources and code-signature structure in the final Lynx IPA."""
import argparse
import plistlib
import re
import struct
from pathlib import Path
from zipfile import ZipFile

LC_CODE_SIGNATURE = 0x1D


def _macho_has_code_signature(data: bytes) -> bool:
    if len(data) < 32:
        return False
    magic = struct.unpack_from(">I", data, 0)[0]
    if magic in (0xCAFEBABE, 0xCAFEBABF):
        # Universal/fat binary: verify every slice carries LC_CODE_SIGNATURE.
        nfat = struct.unpack_from(">I", data, 4)[0]
        if nfat == 0:
            return False
        step = 20 if magic == 0xCAFEBABE else 32
        for i in range(nfat):
            if magic == 0xCAFEBABE:
                _, _, offset, size, _ = struct.unpack_from(">IIIII", data, 8 + i * step)
            else:
                _, _, offset, size, _, _ = struct.unpack_from(">IIQQII", data, 8 + i * step)
            if not _macho_has_code_signature(data[offset : offset + size]):
                return False
        return True

    if magic == 0xCFFAEDFE:  # 64-bit little-endian Mach-O (arm64)
        endian, header_size = "<", 32
    elif magic == 0xFEEDFACF:  # 64-bit big-endian Mach-O
        endian, header_size = ">", 32
    elif magic == 0xCEFAEDFE:  # 32-bit little-endian Mach-O
        endian, header_size = "<", 28
    elif magic == 0xFEEDFACE:  # 32-bit big-endian Mach-O
        endian, header_size = ">", 28
    else:
        return False

    ncmds = struct.unpack_from(endian + "I", data, 16)[0]
    offset = header_size
    for _ in range(ncmds):
        if offset + 8 > len(data):
            return False
        cmd, cmdsize = struct.unpack_from(endian + "II", data, offset)
        if cmd == LC_CODE_SIGNATURE:
            return True
        if cmdsize < 8:
            return False
        offset += cmdsize
    return False


def verify(ipa: Path, bundle: Path, version: str = "") -> None:
    with ZipFile(ipa) as archive:
        bad = archive.testzip()
        if bad is not None:
            raise ValueError(f"Corrupted ZIP entry in IPA: {bad}")
        for entry in archive.infolist():
            if entry.filename.startswith("__MACOSX/"):
                raise ValueError(f"Unexpected macOS resource fork entry in IPA: {entry.filename}")
            if entry.flag_bits & 0x0008:
                raise ValueError(
                    f"IPA entry {entry.filename} uses streaming ZIP data descriptors (package with zip, not ditto)"
                )

        names = set(archive.namelist())
        targets = [n for n in names if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", n)]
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
        if root + "Assets.car" not in names or not archive.read(root + "Assets.car"):
            raise ValueError("Missing compiled asset catalog in the packaged app")

        # On-device signers (KravaSigner/zsign/ESign/Feather) reject raw unsigned Mach-O
        # bundles lacking LC_CODE_SIGNATURE and _CodeSignature/CodeResources as "corrupted".
        if root + "_CodeSignature/CodeResources" not in names or not archive.read(root + "_CodeSignature/CodeResources"):
            raise ValueError("Missing _CodeSignature/CodeResources in packaged iOS app")
        exe_name = info.get("CFBundleExecutable")
        if not exe_name or root + exe_name not in names:
            raise ValueError("Missing main executable in packaged iOS app")
        if not _macho_has_code_signature(archive.read(root + exe_name)):
            raise ValueError(f"Main executable {exe_name} lacks LC_CODE_SIGNATURE (must be ad-hoc signed)")

        fw_plists = sorted(n for n in names if re.fullmatch(re.escape(root) + r"Frameworks/[^/]+\.framework/Info\.plist", n))
        for fw_plist in fw_plists:
            fw_root = fw_plist.removesuffix("Info.plist")
            fw_info = plistlib.loads(archive.read(fw_plist))
            fw_exe = fw_info.get("CFBundleExecutable")
            if fw_root + "_CodeSignature/CodeResources" not in names:
                raise ValueError(f"Missing _CodeSignature/CodeResources in {fw_root}")
            if not fw_exe or fw_root + fw_exe not in names:
                raise ValueError(f"Missing executable in {fw_root}")
            if not _macho_has_code_signature(archive.read(fw_root + fw_exe)):
                raise ValueError(f"Embedded framework {fw_root}{fw_exe} lacks LC_CODE_SIGNATURE")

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
