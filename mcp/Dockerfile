# ta5500-rag MCP server over Streamable HTTP (POST /mcp, GET /health), for the assistant's MCP hub.
# Build from the repository root:  docker build -f mcp/Dockerfile -t ta5500-rag-mcp mcp
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.mjs ./

USER node

# RAG_BASE_URL     the ta5500-rag service, e.g. http://service:8000
# RAG_API_KEY      sent as X-API-Key when set (same value as the service's RAG_API_KEY)
# RAG_TIMEOUT_MS   per request to the service (default 15000)
# MCP_HOST, MCP_PORT   listen address (default 0.0.0.0:3000)
ENV MCP_TRANSPORT=http \
    MCP_PORT=3000 \
    RAG_BASE_URL=http://service:8000
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${MCP_PORT}/health" >/dev/null || exit 1
CMD ["node", "server.mjs"]
