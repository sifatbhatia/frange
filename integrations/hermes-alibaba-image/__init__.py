"""Alibaba Token Plan text-to-image using Hermes' existing credential pool."""
from __future__ import annotations

import json

ENDPOINT = 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
MODELS = ('qwen-image-3.0-pro', 'qwen-image-2.0-pro', 'qwen-image-2.0', 'wan2.7-image', 'wan2.7-image-pro')
SCHEMA = {
    'name': 'alibaba_image_generate',
    'description': 'Generate an image with Alibaba Token Plan. Use when Alibaba, Qwen Image or Wan is requested. Returns a local image for MEDIA: delivery; never substitutes another provider.',
    'parameters': {'type': 'object', 'properties': {
        'prompt': {'type': 'string', 'description': 'Image description.'},
        'model': {'type': 'string', 'enum': list(MODELS), 'description': 'Alibaba image model. Defaults to qwen-image-3.0-pro.'},
    }, 'required': ['prompt']},
}


def available():
    try:
        import httpx  # noqa: F401
        from hermes_cli.auth import resolve_api_key_provider_credentials
        return bool(resolve_api_key_provider_credentials('alibaba-token-plan').get('api_key'))
    except Exception:
        return False


def generate(args, **_kwargs):
    prompt = str(args.get('prompt') or '').strip()
    model = str(args.get('model') or MODELS[0])
    if not prompt or model not in MODELS:
        return json.dumps({'success': False, 'error': 'Provide a prompt and a supported Alibaba image model.'})
    try:
        import httpx
        from agent.image_gen_provider import save_url_image
        from hermes_cli.auth import resolve_api_key_provider_credentials
        key = resolve_api_key_provider_credentials('alibaba-token-plan').get('api_key')
        if not key:
            return json.dumps({'success': False, 'error': 'Alibaba Token Plan is not signed in.'})
        response = httpx.post(ENDPOINT, headers={'Authorization': f'Bearer {key}'}, json={
            'model': model,
            'input': {'messages': [{'role': 'user', 'content': [{'text': prompt}]}]},
        }, timeout=180)
        if not response.is_success:
            try: code = str(response.json().get('code', 'provider_error'))
            except Exception: code = 'provider_error'
            return json.dumps({'success': False, 'provider': 'alibaba-token-plan', 'error': f'Alibaba returned HTTP {response.status_code}: {code}'})
        image_url = response.json()['output']['choices'][0]['message']['content'][0]['image']
        image = save_url_image(image_url, prefix='alibaba-token-plan')
        return json.dumps({'success': True, 'provider': 'alibaba-token-plan', 'model': model, 'image': str(image), 'delivery': f'MEDIA:{image}'})
    except Exception as exc:
        # Do not include a provider URL, signed download URL or credential in tool errors.
        return json.dumps({'success': False, 'provider': 'alibaba-token-plan', 'error': f'Alibaba image generation failed: {type(exc).__name__}'})


def register(ctx):
    ctx.register_tool('alibaba_image_generate', 'image_gen', SCHEMA, generate, check_fn=available, description=SCHEMA['description'])
