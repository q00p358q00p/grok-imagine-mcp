#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

dotenv.config();

const XAI_BASE_URL = process.env.XAI_BASE_URL || "https://api.x.ai/v1";
const DEFAULT_VIDEO_MODEL = process.env.DEFAULT_VIDEO_MODEL || "grok-imagine-video";
const DEFAULT_IMAGE_MODEL = process.env.DEFAULT_IMAGE_MODEL || "grok-imagine-image";

// Token resolution: prefer SuperGrok OAuth token, fall back to API key
function getAccessToken(): string {
  // 1. Try SuperGrok OAuth token locations (compatible with grok-oauth-mcp and similar)
  const possiblePaths = [
    path.join(os.homedir(), ".config", "grok-oauth-mcp", "tokens.json"),
    path.join(os.homedir(), ".grok", "auth.json"),
    path.join(os.homedir(), ".config", "grok-oauth-proxy", "auth.json"),
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      try {
        const data = JSON.parse(fs.readFileSync(p, "utf-8"));
        if (data.access_token || data.accessToken) {
          return data.access_token || data.accessToken;
        }
      } catch {}
    }
  }

  // 2. Fallback to XAI_API_KEY (pay-per-use)
  if (process.env.XAI_API_KEY) {
    return process.env.XAI_API_KEY;
  }

  throw new Error(
    "No authentication found. Please either:\n" +
    "1. Complete SuperGrok OAuth (recommended \u2013 uses your subscription) and place tokens at ~/.config/grok-oauth-mcp/tokens.json, or\n" +
    "2. Set XAI_API_KEY environment variable for API credit billing."
  );
}

let ACCESS_TOKEN: string;
try {
  ACCESS_TOKEN = getAccessToken();
} catch (e: any) {
  console.error(e.message);
  process.exit(1);
}

// Schemas \u2013 Video is primary
const GenerateVideoSchema = z.object({
  prompt: z.string().describe("Detailed text prompt for the video (motion, style, camera, mood)."),
  image: z.string().optional().describe("Optional starting image URL or base64 data URI for image-to-video."),
  duration: z.number().int().min(1).max(15).optional().describe("Duration in seconds (1-15). Default 6."),
  aspect_ratio: z.string().optional().describe("Aspect ratio e.g. 16:9, 9:16, 1:1."),
  model: z.string().optional().describe("Video model, e.g. grok-imagine-video or grok-imagine-video-1.5."),
  poll: z.boolean().optional().describe("If true (default), poll until video is ready and return the final URL."),
});

const GenerateImageSchema = z.object({
  prompt: z.string().describe("Detailed text prompt for the image."),
  model: z.string().optional(),
  n: z.number().int().min(1).max(10).optional(),
  aspect_ratio: z.string().optional(),
  resolution: z.enum(["1k", "2k"]).optional(),
});

const ChatSchema = z.object({
  message: z.string().describe("Message to send to Grok (optional chat feature)."),
  model: z.string().optional().describe("Chat model, e.g. grok-4 or grok-3."),
});

// Tool definitions \u2013 video primary
const TOOLS: Tool[] = [
  {
    name: "generate_video",
    description: "Generate a video with Grok Imagine using your SuperGrok subscription (or API key fallback). Supports text-to-video and image-to-video. Automatically polls until ready and returns the video URL. Primary tool for this MCP.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Detailed prompt for the video." },
        image: { type: "string", description: "Optional starting image (URL or base64)." },
        duration: { type: "number", description: "Duration in seconds (1-15)." },
        aspect_ratio: { type: "string", description: "Aspect ratio." },
        model: { type: "string", description: "Video model." },
        poll: { type: "boolean", description: "Poll until complete (default true)." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "generate_image",
    description: "Generate images with Grok Imagine (secondary tool). Uses same auth (SuperGrok OAuth preferred).",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        model: { type: "string" },
        n: { type: "number" },
        aspect_ratio: { type: "string" },
        resolution: { type: "string", enum: ["1k", "2k"] },
      },
      required: ["prompt"],
    },
  },
  {
    name: "chat",
    description: "Optional: Send a chat message to Grok (uses SuperGrok subscription when available).",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "The message to send." },
        model: { type: "string" },
      },
      required: ["message"],
    },
  },
];

async function xaiRequest(endpoint: string, body: any = null, method: string = "POST") {
  const url = `${XAI_BASE_URL}${endpoint}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${ACCESS_TOKEN}`,
    "Content-Type": "application/json",
  };

  const res = await fetch(url, {
    method,
    headers,
    body: method !== "GET" && body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`xAI API error ${res.status}: ${errText}`);
  }

  return res.json();
}

async function pollVideo(requestId: string, maxAttempts = 90, intervalMs = 4000): Promise<any> {
  for (let i = 0; i < maxAttempts; i++) {
    const result = await xaiRequest(`/videos/${requestId}`, null, "GET");
    const status = result.status || result.state;
    if (status === "completed" || status === "succeeded" || result.video_url || result.url || result.data) {
      return result;
    }
    if (status === "failed" || status === "error") {
      throw new Error(`Video generation failed: ${JSON.stringify(result)}`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("Video generation timed out after polling.");
}

const server = new Server(
  {
    name: "grok-imagine-mcp",
    version: "1.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "generate_video") {
      const parsed = GenerateVideoSchema.parse(args);
      const body: any = {
        model: parsed.model || DEFAULT_VIDEO_MODEL,
        prompt: parsed.prompt,
        duration: parsed.duration || 6,
      };
      if (parsed.image) body.image = parsed.image;
      if (parsed.aspect_ratio) body.aspect_ratio = parsed.aspect_ratio;

      // Correct endpoint for video
      const start = await xaiRequest("/videos/generations", body);
      const requestId = start.request_id || start.id;
      if (!requestId) {
        throw new Error("No request_id returned for video generation.");
      }

      if (parsed.poll !== false) {
        const final = await pollVideo(requestId);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  success: true,
                  request_id: requestId,
                  video: final.video_url || final.url || final.data?.[0]?.url || final,
                  status: "completed",
                  auth_mode: ACCESS_TOKEN.startsWith("xai-") ? "api_key" : "supergrok_oauth",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ success: true, request_id: requestId, status: "started" }, null, 2),
          },
        ],
      };
    }

    if (name === "generate_image") {
      const parsed = GenerateImageSchema.parse(args);
      const body: any = {
        model: parsed.model || DEFAULT_IMAGE_MODEL,
        prompt: parsed.prompt,
        n: parsed.n || 1,
      };
      if (parsed.aspect_ratio) body.aspect_ratio = parsed.aspect_ratio;
      if (parsed.resolution) body.resolution = parsed.resolution;

      const result = await xaiRequest("/images/generations", body);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                success: true,
                images: result.data?.map((d: any) => ({ url: d.url })) || [],
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (name === "chat") {
      const parsed = ChatSchema.parse(args);
      const body = {
        model: parsed.model || "grok-4",
        messages: [{ role: "user", content: parsed.message }],
      };
      const result = await xaiRequest("/chat/completions", body);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                success: true,
                reply: result.choices?.[0]?.message?.content || result,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error: any) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              success: false,
              error: error.message || String(error),
            },
            null,
            2
          ),
        },
      ],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Grok Imagine MCP (SuperGrok OAuth preferred, video-primary) running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
