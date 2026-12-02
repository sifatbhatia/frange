"""Give every Hermes profile (bot) the capabilities of the default profile.

Skills are already shared (each bot lists the default skills folder in skills.external_dirs). This adds the rest:
  * MCP servers the bot is missing
  * providers (and their models) the bot is missing
  * discover_models: true on every provider, default profile included
  * the API keys those providers need (config key_env names + every provider key Hermes registers), copied from the
    default profile's .env (--copy-keys)

Additive only: nothing a bot already has is replaced or removed. Every file is backed up first (*.bak-<time>).
Values are never printed. Dry run unless --apply.

  hermes-agent\\venv\\Scripts\\python.exe scripts\\share-default-capabilities.py            # plan
  hermes-agent\\venv\\Scripts\\python.exe scripts\\share-default-capabilities.py --apply --copy-keys
"""
import argparse, copy, os, re, shutil, sys, time
from ruamel.yaml import YAML

yaml = YAML()
yaml.preserve_quotes = True
yaml.width = 4096

ap = argparse.ArgumentParser()
ap.add_argument("--apply", action="store_true")
ap.add_argument("--copy-keys", action="store_true")
ap.add_argument("--home", default=os.path.expandvars(r"%LOCALAPPDATA%\hermes"))
args = ap.parse_args()
stamp = time.strftime("%Y%m%d-%H%M%S")


def load(path):
    with open(path, encoding="utf-8") as f:
        return yaml.load(f) or {}


def save(path, data):
    shutil.copy2(path, f"{path}.bak-{stamp}")
    with open(path, "w", encoding="utf-8") as f:
        yaml.dump(data, f)


def key_names(cfg):
    names = set()
    entries = list((cfg.get("providers") or {}).values()) + [p for p in (cfg.get("custom_providers") or []) if isinstance(p, dict)]
    for p in entries:
        for field in ("key_env", "api_key_env"):
            if isinstance(p, dict) and p.get(field):
                names.add(str(p[field]))
    return names


def env_lines(path):
    out = {}
    if os.path.exists(path):
        for line in open(path, encoding="utf-8", errors="ignore"):
            m = re.match(r"\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=", line)
            if m:
                out[m.group(1)] = line.rstrip("\r\n")
    return out


home = args.home
default_cfg = load(os.path.join(home, "config.yaml"))
default_env = env_lines(os.path.join(home, ".env"))
default_providers = dict(default_cfg.get("providers") or {})
default_custom = [p for p in (default_cfg.get("custom_providers") or []) if isinstance(p, dict) and p.get("name")]
default_mcp = dict(default_cfg.get("mcp_servers") or {})
wanted_keys = key_names(default_cfg)


def hermes_provider_keys():
    """Every credential name Hermes itself registers for a model provider (NVIDIA_API_KEY, GOOGLE_API_KEY, ...).

    Built-in providers have no entry in config.yaml; they read these from the profile's own .env, so a bot
    without them only sees each provider's tiny offline fallback list."""
    sys.path.insert(0, os.path.join(home, "hermes-agent"))
    try:
        from hermes_cli.config import OPTIONAL_ENV_VARS
    except Exception as exc:  # run from the hermes-agent folder with its venv python
        print("could not read Hermes's provider key list:", exc)
        return set()
    return {name for name, info in OPTIONAL_ENV_VARS.items() if isinstance(info, dict) and info.get("category") == "provider"}


wanted_keys |= hermes_provider_keys()


def enable_discovery(cfg):
    n = 0
    for p in list((cfg.get("providers") or {}).values()) + [p for p in (cfg.get("custom_providers") or []) if isinstance(p, dict)]:
        if isinstance(p, dict) and p.get("discover_models") is not True:
            p["discover_models"] = True
            n += 1
    return n


def profile_dirs():
    root = os.path.join(home, "profiles")
    for name in sorted(os.listdir(root)):
        d = os.path.join(root, name)
        if name.startswith(".") or not os.path.exists(os.path.join(d, "config.yaml")):
            continue
        yield name, d


print(("APPLYING" if args.apply else "DRY RUN") + f"  (backups: *.bak-{stamp})\n")

# default profile: only turn discovery on
n = enable_discovery(default_cfg)
print(f"default       discovery switched on for {n} provider(s)")
if args.apply and n:
    save(os.path.join(home, "config.yaml"), default_cfg)

for name, d in profile_dirs():
    cfg_path = os.path.join(d, "config.yaml")
    cfg = load(cfg_path)
    added_mcp, added_prov = [], []

    mcp = cfg.get("mcp_servers")
    if mcp is None:
        cfg["mcp_servers"] = mcp = {}
    for server, spec in default_mcp.items():
        if server not in mcp:
            mcp[server] = copy.deepcopy(spec)
            added_mcp.append(server)

    have = set((cfg.get("providers") or {}).keys()) | {p.get("name") for p in (cfg.get("custom_providers") or []) if isinstance(p, dict)}
    for pname, spec in default_providers.items():
        if pname not in have:
            if cfg.get("providers") is None:
                cfg["providers"] = {}
            cfg["providers"][pname] = copy.deepcopy(spec)
            added_prov.append(pname)
    for spec in default_custom:
        if spec["name"] not in have:
            if cfg.get("custom_providers") is None:
                cfg["custom_providers"] = []
            cfg["custom_providers"].append(copy.deepcopy(spec))
            added_prov.append(spec["name"])

    disc = enable_discovery(cfg)

    env_path = os.path.join(d, ".env")
    have_env = env_lines(env_path)
    missing_keys = sorted(k for k in wanted_keys if k not in have_env and k in default_env)
    copied = missing_keys if args.copy_keys else []

    print(f"{name:12}  +mcp {added_mcp}  +providers {added_prov}  discovery on for {disc}  "
          f"keys {'copying ' + str(len(copied)) if copied else 'missing ' + str(len(missing_keys))}")

    if args.apply:
        if added_mcp or added_prov or disc:
            save(cfg_path, cfg)
        if copied:
            if os.path.exists(env_path):
                shutil.copy2(env_path, f"{env_path}.bak-{stamp}")
            with open(env_path, "a", encoding="utf-8") as f:
                prefix = "" if not os.path.exists(env_path) or open(env_path, encoding="utf-8", errors="ignore").read().endswith("\n") else "\n"
                f.write(prefix + "\n".join(default_env[k] for k in copied) + "\n")

if not args.apply:
    print("\nNothing was changed. Re-run with --apply (and --copy-keys to also copy the API keys).")
