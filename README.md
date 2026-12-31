# Grok Imagine MCP Server (SuperGrok OAuth + Video Primary)

MCP server for AI Agents to directly operate **Grok Imagine video production tools** using your **SuperGrok subscription**.

## New: Built-in OAuth Login

1. Call the `start_oauth_login` tool → it returns an `auth_url`.
2. Open the URL in your browser and sign in with your SuperGrok account.
3. After login, call `complete_oauth_login` with the authorization `code` or the full callback URL.
4. Tokens are saved locally. Subsequent calls use your subscription.

Also available: `auth_status` to check current auth mode.

## Primary Tool

- **generate_video**: Text-to-video / image-to-video. Uses `POST /videos/generations` + polling `GET /videos/{id}`. Returns the final video URL.

## Secondary

- `generate_image`

## Setup

```bash
git clone https://github.com/q00p358q00p/grok-imagine-mcp.git
cd grok-imagine-mcp
npm install
npm run build
```

Configure in your MCP client pointing to `dist/index.js`. No API key needed once OAuth is complete.

## Notes

- If OAuth returns 403, your SuperGrok tier may not include the API surface for video; check entitlement or fall back to API key.
- Video generation is asynchronous; polling is handled by default.
