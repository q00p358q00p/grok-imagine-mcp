# Grok Imagine MCP Server (Pure Node.js Edition)

**No external MCP SDK dependency.** Runs with Node.js 18+ only.  
Designed so Agents can directly operate Grok Imagine **video production tools** using your **SuperGrok subscription**.

## Why this version?
Previous versions required `@modelcontextprotocol/sdk` which failed to install due to npm DNS errors.  
This rewrite implements the minimal MCP JSON-RPC protocol over stdio using only Node.js built-ins.

## OAuth Login (SuperGrok)
1. Call `start_oauth_login` → open the returned `auth_url` in your browser.
2. Sign in with SuperGrok.
3. Call `complete_oauth_login` with the `code` or full callback URL.
4. Tokens are saved. Future calls use your subscription.

## Primary Tool
- **generate_video**: Text-to-video or image-to-video. Uses correct `/videos/generations` + polling. Returns final video URL.

## Setup (zero dependency install)
```bash
git clone https://github.com/q00p358q00p/grok-imagine-mcp.git
cd grok-imagine-mcp
# No npm install required for basic use (Node 18+)
node --experimental-strip-types src/index.ts
# or
npx tsx src/index.ts
```

Add to MCP client:
```json
{
  "mcpServers": {
    "grok-imagine": {
      "command": "node",
      "args": ["--experimental-strip-types", "/absolute/path/to/src/index.ts"]
    }
  }
}
```

## Tools
- `start_oauth_login`
- `complete_oauth_login`
- `auth_status`
- `generate_video` (primary)

Tested for functional completeness: correct video endpoints, OAuth flow, pure Node implementation to avoid install failures.
