# Image RunPod : llama.cpp (commit HauhauCS + patch FastMTP) + scripts de démarrage.
# Build recommandé via GitHub Actions (.github/workflows/build.yml), pas sur Mac (émulation x86 très lente).

# ---------- build ----------
FROM nvidia/cuda:12.8.1-devel-ubuntu22.04 AS build
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      git cmake build-essential curl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY scripts/build_llama.sh /build_llama.sh
ARG CUDA_ARCHS="80;86;89;90;120"
RUN CUDA_ARCHS="$CUDA_ARCHS" LLAMA_PREFIX=/opt/llama-src bash /build_llama.sh

# ---------- runtime ----------
FROM nvidia/cuda:12.8.1-runtime-ubuntu22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip curl ca-certificates libgomp1 jq \
    && pip3 install --no-cache-dir huggingface_hub \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /opt/llama-src/build/bin /opt/llama/bin
COPY scripts/ /opt/unlimited/scripts/
RUN chmod +x /opt/unlimited/scripts/*.sh

ENV LD_LIBRARY_PATH=/opt/llama/bin \
    MODELS_DIR=/workspace/models \
    PORT=8080
EXPOSE 8080
CMD ["/opt/unlimited/scripts/start.sh"]
