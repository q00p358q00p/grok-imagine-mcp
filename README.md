# Grok Imagine MCP Server (SuperGrok Subscription Priority)

MCP server that lets AI Agents (Claude, Grok Bots, Cursor, etc.) **directly operate Grok Imagine video production tools** using your **SuperGrok subscription** (no separate API credits required when OAuth token is present).

Video generation is the primary tool. Image generation and optional chat are included as secondary features.

## Authentication (SuperGrok first)

1. **Preferred: SuperGrok OAuth**  
   Place a valid access token in one of these locations (compatible with grok-oauth-mcp and similar tools):
   - `~/.config/grok-oauth-mcp/tokens.json` (access_token or accessToken field)
   - `~/.grok/auth.json`
   - `~/.config/grok-oauth-proxy/auth.json`

2. **Fallback: XAI_API_KEY** (pay-per-use credits)

The server automatically prefers the OAuth token when available so that usage is charged against your SuperGrok subscription.

## Primary Tool: generate_video

Uses the correct video endpoint `POST /v1/videos/generations` and polls `GET /v1/videos/{request_id}` until complete.

**Parameters:**
- `prompt` (required)
- `image` (optional, for image-to-video)
- `duration` (1-15, default 6)
- `aspect_ratio`
- `model` (default `grok-imagine-video`)
- `poll` (default true)

Returns the final video URL when polling is enabled.

## Other Tools

- `generate_image` – secondary image generation
- `chat` – optional chat with Grok

## Setup

```bash
git clone https://github.com/q00p358q00p/grok-imagine-mcp.git
cd grok-imagine-mcp
npm install
npm run build
```

Add to your MCP client (Claude Desktop, Cursor, etc.):

```json
{
  "mcpServers": {
    "grok-imagine": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js"]
    }
  }
}
```

No `XAI_API_KEY` is required if a SuperGrok OAuth token file exists.

## Notes

- Video generation is asynchronous; the tool handles polling by default.
- Temporary URLs are returned – download promptly if needed.
- If you see 403 errors with OAuth, your SuperGrok tier may not include the requested API surface; fall back to an API key or check entitlement.

Built for agents to operate Grok Imagine video tools directly with your subscription.
