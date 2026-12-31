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

dotenv.config();

const XAI_API_KEY = process.env.XAI_API_KEY;
const XAI_BASE_URL = process.env.XAI_BASE_URL || "https://api.x.ai/v1";
const DEFAULT_IMAGE_MODEL = process.env.DEFAULT_IMAGE_MODEL || "grok-imagine-image";

if (!XAI_API_KEY) {
  console.error("Error: XAI_API_KEY environment variable is required.");
  process.exit(1);
}

// Schemas
const GenerateImageSchema = z.object({
  prompt: z.string().describe("Detailed text prompt describing the image to generate."),
  model: z.string().optional().describe("Model name, e.g. grok-imagine-image or grok-imagine-image-2.0. Defaults to configured default."),
  n: z.number().int().min(1).max(10).optional().describe("Number of images to generate (1-10). Default 1."),
  aspect_ratio: z.string().optional().describe("Aspect ratio, e.g. '1:1', '16:9', '9:16', '3:2', '2:3'."),
  resolution: z.enum(["1k", "2k"]).optional().describe("Resolution: 1k or 2k. Default 1k."),
  quality: z.enum(["low", "medium", "auto"]).optional().describe("Quality level. Default auto."),
});

const EditImageSchema = z.object({
  prompt: z.string().describe("Description of the edit or composition to apply."),
  image: z.string().describe("Source image as public URL or base64 data URI (data:image/...;base64,...)."),
  reference_images: z.array(z.string()).optional().describe("Additional reference images (URLs or base64), up to 4 more for multi-image editing."),
  model: z.string().optional(),
  n: z.number().int().min(1).max(10).optional(),
  aspect_ratio: z.string().optional(),
  resolution: z.enum(["1k", "2k"]).optional(),
});

const GenerateVideoSchema = z.object({
  prompt: z.string().describe("Text prompt describing the video motion, style, and content."),
  image: z.string().optional().describe("Optional starting image (URL or base64) for image-to-video."),
  duration: z.number().int().min(1).max(15).optional().describe("Duration in seconds. Default 6."),
  aspect_ratio: z.string().optional(),
  model: z.string().optional().describe("Video model if specific one is needed."),
});

// Tool definitions
const TOOLS: Tool[] = [
  {
    name: "generate_image",
    description: "Generate one or more images using Grok Imagine (latest) from a detailed text prompt. Supports aspect ratio, resolution, quality, and batch generation. Returns temporary image URLs.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Detailed text prompt describing the image to generate." },
        model: { type: "string", description: "Model name (optional). Defaults to grok-imagine-image." },
        n: { type: "number", description: "Number of images (1-10, default 1)." },
        aspect_ratio: { type: "string", description: "Aspect ratio e.g. 1:1, 16:9, 9:16." },
        resolution: { type: "string", enum: ["1k", "2k"], description: "Resolution." },
        quality: { type: "string", enum: ["low", "medium", "auto"], description: "Quality." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "edit_image",
    description: "Edit or compose images using Grok Imagine. Provide a source image (URL or base64) and a prompt describing the change. Supports multi-reference editing.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Description of the desired edit." },
        image: { type: "string", description: "Source image URL or base64 data URI." },
        reference_images: { type: "array", items: { type: "string" }, description: "Optional additional reference images." },
        model: { type: "string" },
        n: { type: "number" },
        aspect_ratio: { type: "string" },
        resolution: { type: "string", enum: ["1k", "2k"] },
      },
      required: ["prompt", "image"],
    },
  },
  {
    name: "generate_video",
    description: "Generate a short video using Grok Imagine. Supports text-to-video or image-to-video. The tool polls until the video is ready and returns the URL.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt describing the video." },
        image: { type: "string", description: "Optional starting image URL or base64." },
        duration: { type: "number", description: "Duration in seconds (1-15)." },
        aspect_ratio: { type: "string" },
        model: { type: "string" },
      },
      required: ["prompt"],
    },
  },
];

async function xaiRequest(endpoint: string, body: any, method: string = "POST") {
  const url = `${XAI_BASE_URL}${endpoint}`;
  const res = await fetch(url, {
    method,
    headers: {
      "Authorization": `Bearer ${XAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: method !== "GET" ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`xAI API error ${res.status}: ${errText}`);
  }

  return res.json();
}

async function pollVideo(requestId: string, maxAttempts = 60, intervalMs = 5000): Promise<any> {
  for (let i = 0; i < maxAttempts; i++) {
    // Note: Actual video status endpoint may differ (e.g. /videos/{id}). Adjust based on latest xAI docs if needed.
    const result = await xaiRequest(`/images/${requestId}`, null, "GET");
    if (result.status === "completed" || result.data) {
      return result;
    }
    if (result.status === "failed") {
      throw new Error(`Video generation failed: ${JSON.stringify(result)}`);
    }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw new Error("Video generation timed out after polling.");
}

const server = new Server(
  {
    name: "grok-imagine-mcp",
    version: "1.0.0",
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
    if (name === "generate_image") {
      const parsed = GenerateImageSchema.parse(args);
      const body: any = {
        model: parsed.model || DEFAULT_IMAGE_MODEL,
        prompt: parsed.prompt,
        n: parsed.n || 1,
      };
      if (parsed.aspect_ratio) body.aspect_ratio = parsed.aspect_ratio;
      if (parsed.resolution) body.resolution = parsed.resolution;
      if (parsed.quality) body.quality = parsed.quality;

      const result = await xaiRequest("/images/generations", body);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: true,
              images: result.data?.map((d: any) => ({ url: d.url, revised_prompt: d.revised_prompt })) || [],
              usage: result.usage,
            }, null, 2),
          },
        ],
      };
    }

    if (name === "edit_image") {
      const parsed = EditImageSchema.parse(args);
      const images = [parsed.image, ...(parsed.reference_images || [])].slice(0, 5);
      const body: any = {
        model: parsed.model || DEFAULT_IMAGE_MODEL,
        prompt: parsed.prompt,
        image: images,
        n: parsed.n || 1,
      };

      const result = await xaiRequest("/images/edits", body);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: true,
              images: result.data?.map((d: any) => ({ url: d.url })) || [],
            }, null, 2),
          },
        ],
      };
    }

    if (name === "generate_video") {
      const parsed = GenerateVideoSchema.parse(args);
      const body: any = {
        model: parsed.model || "grok-imagine-video",
        prompt: parsed.prompt,
        duration: parsed.duration || 6,
      };
      if (parsed.image) body.image = parsed.image;
      if (parsed.aspect_ratio) body.aspect_ratio = parsed.aspect_ratio;

      const start = await xaiRequest("/images/generations", body);
      const requestId = start.id || start.request_id;
      if (!requestId) {
        throw new Error("No request ID returned for video generation.");
      }

      const final = await pollVideo(requestId);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              success: true,
              video: final.data?.[0] || final,
              request_id: requestId,
            }, null, 2),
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
          text: JSON.stringify({
            success: false,
            error: error.message || String(error),
          }, null, 2),
        },
      ],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Grok Imagine MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
