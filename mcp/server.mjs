#!/usr/bin/env node
// MCP wrapper over the ta5500-rag HTTP service (Tel Aviv master plan תא/5500).
// Env: RAG_BASE_URL (default http://localhost:8000), RAG_API_KEY (optional, sent as X-API-Key),
// RAG_TIMEOUT_MS (default 15000), MCP_TRANSPORT ("stdio", the default, or "http"),
// MCP_HOST / MCP_PORT (http mode; default 0.0.0.0:3000; serves POST /mcp and GET /health).
import { createServer as createHttpServer } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const BASE = (process.env.RAG_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
const KEY = process.env.RAG_API_KEY || "";
const TIMEOUT_MS = Number(process.env.RAG_TIMEOUT_MS) || 15000;

async function call(path, { method = "GET", body, query } = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query || {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(KEY ? { "X-API-Key": KEY } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    const hint = res.status === 503 ? " (embedding server is down)" : "";
    throw new Error(`ta5500-rag ${method} ${path} -> HTTP ${res.status}${hint}: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text);
}

const ok = (text) => ({ content: [{ type: "text", text }] });
const fail = (e) => ({
  isError: true,
  content: [{ type: "text", text: `שגיאה בגישה לשירות ה-RAG (${BASE}): ${e instanceof Error ? e.message : e}` }],
});

function buildServer() {
  const server = new McpServer({ name: "ta5500-rag", version: "0.1.0" });

  server.registerTool(
    "search_plan",
    {
      title: "חיפוש בתוכנית המתאר תא/5500",
      description:
        "Tel Aviv master plan (תוכנית המתאר תא/5500) text search. Use for ANY question about planning provisions, building rights, zoning, land use, " +
        "planning areas (אזורי תכנון, e.g. 703) and special provisions in table 5.4 (טבלה 5.4), building regulations and plan clauses — " +
        "this is a document source, NOT map layers, so never use the map or data-exploration agent for these questions. " +
        "Returns Hebrew plan text with citations (clause and page numbers). Answer only from the returned text and cite the clause and the page number shown for each passage. " +
        "If the result lists more elements of the user's selected area that were not included, answer first, then offer the user those elements; fetch them on request by passing the listed heading in headings or the chunk id to get_plan_chunk. " +
        "At least one of question or a filter is required.",
      inputSchema: {
        question: z.string().optional().describe("Question in Hebrew."),
        areas: z.array(z.string()).optional().describe('Planning-area codes, e.g. "703" or sub-area "101ה".'),
        zone_types: z.array(z.string()).optional().describe('Zone-type ids like "3.3.5", category ids like "3.3", or zone names.'),
        entities: z.array(z.string()).optional().describe('Rows of table 5.4: street/special-space code like "ר-83", or a label.'),
        entity_area_scope: z.array(z.string()).min(1).optional().describe("Planning areas intersected by the selected polygon. Set by the client application, not the model; restricts entity rows to those areas."),
        headings: z.array(z.string()).optional().describe('Chapters/sections by number ("4.3"), clause id ("4.7.1(ג)") or full title; see get_plan_contents.'),
        focus_notes: z
          .array(z.object({
            text: z.string(),
            layer: z.string().optional(),
            code: z.string().optional(),
            priority: z.number().int().min(1).max(3).optional(),
            weight: z.number().min(0).max(1).optional(),
          }))
          .optional()
          .describe("Set by the client application from the user's map selection; do not fill in."),
      },
    },
    async ({ question, areas, zone_types, entities, headings, focus_notes, entity_area_scope }) => {
      const hasFilter = [areas, zone_types, entities, headings].some((v) => v?.length);
      if (!question?.trim() && !hasFilter) {
        return { isError: true, content: [{ type: "text", text: "יש לציין שאלה או לפחות מסנן אחד (areas, zone_types, entities, headings)." }] };
      }
      try {
        const r = await call("/v1/search", {
          method: "POST",
          body: { question, areas, zone_types, entities, headings, focus_notes, entity_area_scope, context: true },
        });
        const head = `רמת התאמה: ${r.band_label ?? r.band}`;
        const missingHeadings = r.location?.headings_not_found ?? [];
        const warning = missingHeadings.length ? `כותרות שלא נמצאו בתכנית: ${missingHeadings.join(", ")}\n\n` : "";
        // nb_changed 2026-11-16: the numbered text above does not name the chunk ids, so a client cannot tell which chunks of the
        // plan PDF were returned. Append one compact, machine-readable line with the ranked hits (array order = rank):
        // id = chunk_id, p = page_start, s = score. The map app (PDF viewer window) parses it to highlight the chunks.
        const hitsMarker = Array.isArray(r.hits) && r.hits.length
          ? `\n\n<!--ta5500-hits:${JSON.stringify(r.hits.map((h) => ({ id: h.chunk_id, p: h.page_start, s: Number(h.score?.toFixed?.(3) ?? h.score) })))}-->`
          : "";
        return {
          ...ok(`${head}\n\n${warning}${r.context ?? JSON.stringify(r.hits, null, 2)}${hitsMarker}`),
          structuredContent: r,
        };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_plan_contents",
    {
      title: "תוכן עניינים של תא/5500",
      description: "Table of contents of the plan (structure only, no plan text). Use it to learn the plan's wording and ids for the `headings` filter of search_plan.",
      inputSchema: {
        node: z.string().optional().describe('Subtree by number ("4") or full title. Omit for the whole tree.'),
        depth: z.number().int().min(1).max(6).optional().describe("Limit the levels returned."),
      },
    },
    async ({ node, depth }) => {
      try {
        return ok(JSON.stringify(await call("/v1/contents", { query: { node, depth } }), null, 2));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_plan_locations",
    {
      title: "אזורי תכנון וסוגי אזורים",
      description: "List planning areas, sub-areas, table 5.4 rows and zone types accepted by search_plan filters. Pass q to narrow every list to names containing a phrase.",
      inputSchema: { q: z.string().optional().describe("Phrase to resolve a street/area/zone name before filtering.") },
    },
    async ({ q }) => {
      try {
        return ok(JSON.stringify(await call("/v1/locations", { query: { q } }), null, 2));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_plan_chunk",
    {
      title: "קטע בודד מהתוכנית",
      description:
        "Fetch the full text of a chunk that a search result left out for size. Use the chunk_id printed in parentheses after " +
        "its citation in the 'omitted' line of the search_plan result; chunks shown in the numbered results are already complete.",
      inputSchema: { id: z.string().describe("chunk_id from the 'omitted' line of a search_plan result.") },
    },
    async ({ id }) => {
      try {
        return ok(JSON.stringify(await call("/v1/chunk", { query: { id } }), null, 2));
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(new Error("request body too large")); req.destroy(); return; }
      parts.push(c);
    });
    req.on("end", () => {
      try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString("utf8")) : undefined); }
      catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

// Stateless Streamable HTTP: a fresh server and transport per request, so any replica can answer any call.
async function serveHttp() {
  const host = process.env.MCP_HOST || "0.0.0.0";
  const port = Number(process.env.MCP_PORT) || 3000;
  const http = createHttpServer(async (req, res) => {
    const path = (req.url || "/").split("?")[0];
    if (req.method === "GET" && path === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", rag: BASE }));
      return;
    }
    if (path !== "/mcp") { res.writeHead(404).end(); return; }
    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json", Allow: "POST" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
      return;
    }
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    try {
      const body = await readJson(req);
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (!res.headersSent) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: String(e?.message || e) }, id: null }));
      }
    }
  });
  http.listen(port, host, () => console.error(`ta5500-rag MCP listening on http://${host}:${port}/mcp (RAG: ${BASE})`));
  const stop = () => http.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if ((process.env.MCP_TRANSPORT || "stdio").toLowerCase() === "http") {
  await serveHttp();
} else {
  await buildServer().connect(new StdioServerTransport());
}
