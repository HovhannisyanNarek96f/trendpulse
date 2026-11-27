import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { connect } from "../src/db/client";
import { createEmbedder } from "../src/embeddings";
import { createMcpServer } from "../src/mcp/server";

// stdio MCP server. stdout carries the protocol, so every log goes to stderr.
// Claude Code:  claude mcp add trendpulse -- npm run --silent --prefix /path/to/trendpulse mcp
async function main() {
    const { db, close } = connect();
    const server = createMcpServer({ db, embedder: createEmbedder(process.env) });

    const shutdown = async () => {
        await server.close();
        await close();
        process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    await server.connect(new StdioServerTransport());
    console.error("[mcp] trendpulse server ready on stdio");
}

main().catch(error => {
    console.error("[mcp] fatal:", error);
    process.exit(1);
});
