"""Real Token Plan request through the plugin. Failure cases: no credential, provider rejects
the request, malformed or unsafe download, wrong image bytes, missing output or wrong tool identity.
Set HERMES_HOME and PYTHONPATH to the installed Hermes runtime before running."""
import importlib.util
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('frange_alibaba_image', root / 'integrations/hermes-alibaba-image/__init__.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
result = json.loads(module.generate({'prompt': 'A small blue ceramic star on a plain light background.'}))
image = Path(result.get('image', ''))
ok = result.get('success') is True and result.get('provider') == 'alibaba-token-plan' and image.is_file() and image.stat().st_size > 1000
artifact = root / 'artifacts/alibaba-plugin-e2e.json'
artifact.parent.mkdir(parents=True, exist_ok=True)
artifact.write_text(json.dumps({'pass': ok, 'result': result}, indent=2), encoding='utf-8')
print(json.dumps({'pass': ok, 'artifact': str(artifact), 'error': result.get('error')}))
if not ok: raise SystemExit(1)
