# Embedding server with the bge-m3 model baked in, so the container needs no download at start.
# Build from the repository root:  docker build -t ta5500-rag-embedder embedder
#
# Both the llama.cpp build and the model file are pinned: the index (bundle/) was embedded with them,
# and query vectors must come from the same model and engine. Change either deliberately and rerun
# `python -m rag.evaluate`.
#
# Offline build (HuggingFace blocked): put bge-m3-f16.gguf next to this Dockerfile and replace the ADD
# line with `COPY --chmod=644 bge-m3-f16.gguf /models/bge-m3-f16.gguf`.

FROM ghcr.io/ggml-org/llama.cpp:server@sha256:8ee4ec7ce58a921313d07390c6699af13aa5ec083f3cdf67e5f4155767047373

# CompendiumLabs/bge-m3-gguf, revision 1864f47f, F16 (about 1.1 GB); the checksum is the file's sha256
ADD --chmod=644 \
    --checksum=sha256:08e9d9f201d26c70c605e6ebbd30c06e686adf948c10faf27e1b333a945fb4f3 \
    https://huggingface.co/CompendiumLabs/bge-m3-gguf/resolve/1864f47f9824dace6802faf1ff83c5558ba8207b/bge-m3-f16.gguf \
    /models/bge-m3-f16.gguf

# llama-server reads LLAMA_ARG_* settings from the environment, e.g. LLAMA_ARG_THREADS, LLAMA_ARG_PORT.
# -b / -ub 2048: chunks of about 530 tokens are rejected with the default batch size.
ENV LLAMA_ARG_MODEL=/models/bge-m3-f16.gguf \
    LLAMA_ARG_EMBEDDINGS=1 \
    LLAMA_ARG_BATCH=2048 \
    LLAMA_ARG_UBATCH=2048 \
    LLAMA_ARG_HOST=0.0.0.0 \
    LLAMA_ARG_PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=30 \
  CMD curl -f "http://localhost:${LLAMA_ARG_PORT}/health" || exit 1
