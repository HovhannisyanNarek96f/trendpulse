import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Starts the real stdio server as a child process (exactly as an MCP client would) and calls each tool.
// Usage: npm run mcp:smoke
async function main() {
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "--env-file-if-exists=.env", "scripts/mcp.ts"],
        env: { ...process.env } as Record<string, string>,
        stderr: "inherit",
    });
    const client = new Client({ name: "smoke", version: "1.0.0" });
    await client.connect(transport);

    const { tools } = await client.listTools();
    console.log("tools:", tools.map(t => t.name).join(", "));

    const show = (label: string, res: unknown) => {
        const r = res as { isError?: boolean; structuredContent?: { trends?: Array<{ id: number; title: string; similarity?: number }> } };
        console.log(`\n${label}${r.isError ? " (error)" : ""}`);
        for (const t of r.structuredContent?.trends ?? []) {
            console.log(`  #${t.id}${t.similarity !== undefined ? ` ${t.similarity.toFixed(2)}` : ""}  ${t.title.slice(0, 90)}`);
        }
    };

    const keyword = await client.callTool({ name: "search_trends", arguments: { query: "security", limit: 3 } });
    show('search_trends "security" (keyword)', keyword);
    const semantic = await client.callTool({ name: "search_trends", arguments: { query: "data breach at a company", mode: "semantic", limit: 3 } });
    show('search_trends "data breach at a company" (semantic)', semantic);

    const firstId = (keyword as { structuredContent?: { trends?: Array<{ id: number }> } }).structuredContent?.trends?.[0]?.id;
    if (firstId) show(`similar_trends ${firstId}`, await client.callTool({ name: "similar_trends", arguments: { id: firstId, limit: 3 } }));
    show("get_trend 999999", await client.callTool({ name: "get_trend", arguments: { id: 999999 } }));

    await client.close();
}

main().catch(error => {
    console.error("[mcp:smoke] failed:", error);
    process.exit(1);
});
