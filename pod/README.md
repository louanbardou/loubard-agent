# The GPU pod

llama.cpp with an OpenAI-compatible API on a RunPod GPU, started and stopped from the app's sidebar or from the command line.

1. **Image.** In your fork, copy `pod/github-workflow.yml` to `.github/workflows/pod-image.yml`, run the `build-image` Action, make the package public, and set `IMAGE=ghcr.io/<you>/agent-llama:latest`.
2. **Configuration.** `cp .env.example .env`, then set `RUNPOD_API_KEY`, `IMAGE` and `LLAMA_API_KEY` (`openssl rand -hex 24`; the pod's URL is public).
3. **Check without paying.** `deploy/deploy_pod.sh --dry-run`
4. **Start / stop.** `deploy/deploy_pod.sh`, `deploy/status.sh`, `deploy/stop_pod.sh remove`

Running a pod costs money. `IDLE_MINUTES` and `MAX_HOURS` shut it down.

## Model
By default `Qwen3.8-27B-Uncensored-HauhauCS-Aggressive` (GGUF, with a FastMTP draft model and vision), a community model downloaded from Hugging Face; its repository also provides the llama.cpp patch applied at build time. To change it, set `HF_REPO` and `MODEL_PREFIX` in `.env`; file names are expected to be `<prefix>-<QUANT>.gguf`. A model without the FastMTP and vision files needs `FASTMTP=0 VISION=0`.

`profiles.json` defines the choices shown in the sidebar (quantisation, context, GPU types). GPU memory: about 64 KiB of cache per context token, on top of the weights (31.5 GB in Q8).
