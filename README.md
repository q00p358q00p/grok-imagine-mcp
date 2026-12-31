# Grok Imagine MCP Server

MCP (Model Context Protocol) server that enables AI Agents (Claude Desktop, Claude Code, Cursor, Grok Bots, Windsurf, etc.) to directly operate **Grok Imagine (latest)** for:

- Image generation (text-to-image)
- Image editing (with reference images)
- Video generation (text-to-video / image-to-video)

Powered by the official xAI API. High-quality, production-ready implementation with proper error handling, schema validation, and support for the latest Grok Imagine models.

## Features

- **generate_image**: Create images from text prompts. Supports aspect ratio, resolution (1k/2k), quality, multiple images (n=1-10).
- **edit_image**: Edit existing images with natural language. Supports up to 5 reference images (URL or base64).
- **generate_video**: Generate videos from text or from a starting image. Handles async polling automatically.
- Robust error handling and clear tool descriptions so agents use it correctly.
- Configurable via environment variables.
- Compatible with any MCP client.

## Prerequisites

- Node.js 18+
- xAI API key (from [console.x.ai](https://console.x.ai)) – note that SuperGrok subscription is separate from API credits.

## Installation

### From npm (recommended once published)

```bash
npx -y grok-imagine-mcp
```

### From source (this repo)

```bash
git clone https://github.com/q00p358q00p/grok-imagine-mcp.git
cd grok-imagine-mcp
npm install
npm run build
```

## Configuration for Agents

### Claude Desktop / Claude Code

Add to your Claude config (`~/Library/Application Support/Claude/claude_desktop_config.json` or equivalent):

```json
{
  "mcpServers": {
    "grok-imagine": {
      "command": "node",
      "args": ["/absolute/path/to/grok-imagine-mcp/dist/index.js"],
      "env": {
        "XAI_API_KEY": "your_xai_api_key_here"
      }
    }
  }
}
```

Or with npx:

```json
{
  "mcpServers": {
    "grok-imagine": {
      "command": "npx",
      "args": ["-y", "grok-imagine-mcp"],
      "env": {
        "XAI_API_KEY": "your_xai_api_key_here"
      }
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json` or user settings:

```json
{
  "mcpServers": {
    "grok-imagine": {
      "command": "npx",
      "args": ["-y", "grok-imagine-mcp"],
      "env": {
        "XAI_API_KEY": "your_xai_api_key_here"
      }
    }
  }
}
```

### Grok Bots / Other Agents

Any agent that supports MCP (stdio transport) can connect to this server the same way. For remote, you can wrap it with SSE if needed.

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `XAI_API_KEY` | Yes | - | Your xAI API key |
| `XAI_BASE_URL` | No | `https://api.x.ai/v1` | API base URL |
| `DEFAULT_IMAGE_MODEL` | No | `grok-imagine-image` | Default model for image generation |

Copy `.env.example` to `.env` for local development.

## Tools

### generate_image

Generate one or more images from a text prompt.

**Parameters:**
- `prompt` (string, required): Detailed description of the image.
- `model` (string, optional): e.g. `grok-imagine-image`, `grok-imagine-image-2.0`
- `n` (number, optional): Number of images (1-10, default 1)
- `aspect_ratio` (string, optional): e.g. "1:1", "16:9", "9:16", "3:2", "2:3"
- `resolution` (string, optional): "1k" or "2k"
- `quality` (string, optional): "low", "medium", "auto"

**Returns:** URLs of generated images (temporary, download promptly) and metadata.

### edit_image

Edit an image (or combine multiple) with a text prompt.

**Parameters:**
- `prompt` (string, required): Description of the desired edit.
- `image` (string, required): URL or base64 data URI of the source image.
- `reference_images` (array of strings, optional): Additional reference images (up to 4 more).
- Other params similar to generate_image.

### generate_video

Generate a short video.

**Parameters:**
- `prompt` (string, required)
- `image` (string, optional): Starting frame image URL or base64
- `duration` (number, optional): Seconds (1-15 typically)
- `aspect_ratio` etc.

Handles the asynchronous nature by polling until complete and returns the video URL.

## Development

```bash
npm install
npm run dev   # runs with tsx
# or
npm run build && npm start
```

## License

MIT

## Notes for Agents

When using this MCP:
- Always provide rich, detailed prompts for best results with Grok Imagine.
- Image URLs returned are temporary – instruct the user to download if needed, or use base64 if available.
- For video, generation can take 30s–2min; the tool handles polling.
- Check your xAI API credit balance.

Built for maximum agent interoperability and production quality.
