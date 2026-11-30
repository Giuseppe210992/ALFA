import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { IcalSource } from "./ical.js";
import { createServer } from "./server.js";
import { diagnose } from "./diag.js";

// La cache dei calendari vive finché l'istanza resta attiva (best effort).
const source = new IcalSource();

const MAX_BODY = 100_000;

const jsonError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

export default {
  async fetch(req: Request, env: Record<string, string | undefined>): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === "/health") return new Response("ok");
    if (pathname === "/diag")
      return new Response(JSON.stringify(await diagnose(env as NodeJS.ProcessEnv), null, 2), {
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    if (pathname !== "/mcp") return new Response(null, { status: 404 });
    if (req.method !== "POST") return jsonError(405, "Usa POST su /mcp.", { allow: "POST" });
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return jsonError(413, "Richiesta troppo grande.");

    const server = createServer({ source, env: env as NodeJS.ProcessEnv });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return transport.handleRequest(req);
  },
};
