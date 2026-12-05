FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY service/requirements.txt service/requirements.txt
RUN pip install --no-cache-dir -r service/requirements.txt

COPY models.yml .
COPY rag rag
COPY service service
# the index (chunks, nodes, embeddings) is part of the image; mount another bundle over /data to replace it
COPY bundle /data

RUN useradd --system --uid 10001 --no-create-home app
USER app

# Runtime settings (all optional except where the compose file sets them):
#   RAG_DATA_DIR              index bundle folder (default /data, the bundle copied in above)
#   RAG_EMBED_BASE_URL        OpenAI-compatible embedding server, e.g. http://embedder:8080/v1
#   RAG_API_KEY               when set, /v1 calls need an X-API-Key header
#   RAG_CORS_ORIGINS          comma-separated browser origins
#   RAG_EMBED_TIMEOUT_S, RAG_EMBED_RETRY_DELAY_S, RAG_EMBED_MAX_CONCURRENT   override models.yml `server`
#   PORT, WEB_CONCURRENCY     listen port and uvicorn worker count
ENV RAG_DATA_DIR=/data \
    PORT=8000 \
    WEB_CONCURRENCY=1
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/health', timeout=4)"
CMD ["sh", "-c", "exec uvicorn service.app:app --host 0.0.0.0 --port \"$PORT\" --workers \"$WEB_CONCURRENCY\" --proxy-headers --forwarded-allow-ips='*'"]
