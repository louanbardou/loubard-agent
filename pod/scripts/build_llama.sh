#!/usr/bin/env bash
# Compile llama.cpp (CUDA) au commit épinglé par HauhauCS, avec le patch FastMTP.
# Utilisé 1) dans le Dockerfile, 2) en secours directement sur un pod (build sur le volume).
set -euo pipefail

PREFIX="${LLAMA_PREFIX:-/workspace/llama.cpp}"
COMMIT="${LLAMA_COMMIT:-4df29be4f4c3673f428170fda944a5b19f743bb8}"
CUDA_ARCHS="${CUDA_ARCHS:-80;86;89;90;120}"   # A100 ; A6000/A40 ; L40S/L40/RTX 6000 Ada ; H100 ; RTX PRO 6000. B200/B300 (100/103) : ajoute-les si besoin
PATCH_URL="https://huggingface.co/HauhauCS/Qwen3.8-27B-Uncensored-HauhauCS-Aggressive-MTP-GGUF/resolve/main/HauhauCS-FastMTP-llama.cpp.patch"

log() { echo "[build_llama] $*"; }

if ! command -v cmake >/dev/null || ! command -v git >/dev/null || ! command -v curl >/dev/null; then
  log "installation des dépendances (apt)"
  apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    git cmake build-essential curl ca-certificates
fi

mkdir -p "$PREFIX"
cd "$PREFIX"
if [ ! -d .git ]; then
  git init -q
  git remote add origin https://github.com/ggerganov/llama.cpp
fi
log "checkout $COMMIT"
git fetch --depth 1 origin "$COMMIT"
git checkout -q -f FETCH_HEAD

curl -fL -o /tmp/fastmtp.patch "$PATCH_URL"
if git apply --reverse --check /tmp/fastmtp.patch 2>/dev/null; then
  log "patch FastMTP déjà appliqué"
else
  git apply --check /tmp/fastmtp.patch
  git apply /tmp/fastmtp.patch
  log "patch FastMTP appliqué"
fi

# Dans une image -devel sans GPU, libcuda n'existe pas : on lie contre les stubs.
# --allow-shlib-undefined : les symboles du pilote (cuMemCreate…) sont résolus à l'exécution par libcuda.so.1 du pod (même réglage que le Dockerfile officiel de llama.cpp).
export LIBRARY_PATH="/usr/local/cuda/lib64/stubs:${LIBRARY_PATH:-}"

cmake -S . -B build \
  -DGGML_CUDA=ON \
  -DGGML_NATIVE=OFF \
  -DLLAMA_BUILD_UI=OFF \
  -DLLAMA_USE_PREBUILT_UI=OFF \
  -DCMAKE_CUDA_ARCHITECTURES="$CUDA_ARCHS" \
  -DCMAKE_EXE_LINKER_FLAGS=-Wl,--allow-shlib-undefined \
  -DCMAKE_BUILD_TYPE=Release
# Étape UI d'abord (rapide) : si elle casse, on le sait en minutes et pas après 1 h de nvcc.
cmake --build build --config Release --target llama-ui-assets
cmake --build build --config Release -j"$(nproc)" --target llama-server

ls -la build/bin/llama-server
log "OK -> $PREFIX/build/bin/llama-server"
