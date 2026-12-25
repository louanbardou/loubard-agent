#!/usr/bin/env python3
"""Télécharge des fichiers du repo HF dans MODELS_DIR (reprise auto, no-op si déjà là)."""
import os
import sys

from huggingface_hub import hf_hub_download

repo = os.environ.get("HF_REPO", "HauhauCS/Qwen3.8-27B-Uncensored-HauhauCS-Aggressive-MTP-GGUF")
dest = os.environ.get("MODELS_DIR", "/workspace/models")
token = os.environ.get("HF_TOKEN") or None

os.makedirs(dest, exist_ok=True)
for name in sys.argv[1:]:
    print(f"[download] {name}", flush=True)
    path = hf_hub_download(repo_id=repo, filename=name, local_dir=dest, token=token)
    print(f"[download] OK {path} ({os.path.getsize(path) / 1e9:.2f} Go)", flush=True)
