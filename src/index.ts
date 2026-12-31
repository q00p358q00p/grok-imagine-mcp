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
import * as crypto from "crypto";

dotenv.config();

const XAI_BASE_URL = process.env.XAI_BASE_URL || "https://api.x.ai/v1";
const AUTH_ISSUER = "https://auth.x.ai";
const CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
const SCOPE = "openid profile email offline_access grok-cli:access api:access";
const REDIRECT_URI = "http://127.0.0.1:56121/callback";
const TOKEN_DIR = path.join(os.homedir(), ".config", "grok-oauth-mcp");
const TOKEN_PATH = path.join(TOKEN_DIR, "tokens.json");

const DEFAULT_VIDEO_MODEL = process.env.DEFAULT_VIDEO_MODEL || "grok-imagine-video";
const DEFAULT_IMAGE_MODEL = process.env.DEFAULT_IMAGE_MODEL || "grok-imagine-image";

// Ensure token directory exists
if (!fs.existsSync(TOKEN_DIR)) {
  fs.mkdirSync(TOKEN_DIR, { recursive: true, mode: 0o700 });
}

// PKCE helpers
function generateCodeVerifier(): string {
  return crypto.randomBytes(48).toString("base64url");
}

function generateCodeChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

function generateState(): string {
  return crypto.randomBytes(16).toString("hex");
}

// Token management
function loadTokens(): any | null {
  if (fs.existsSync(TOKEN_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(TOKEN_PATH, "utf-8"));
    } catch {}
  }
  // Fallbacks
  const fallbacks = [
    path.join(os.homedir(), ".grok", "auth.json"),
    path.join(os.homedir(), ".config", "grok-oauth-proxy", "auth.json"),
  ];
  for (const p of fallbacks) {
    if (fs.existsSync(p)) {
      try {
        const data = JSON.parse(fs.readFileSync(p, "utf-8"));
        if (data.access_token || data.accessToken) return data;
      } catch {}
    }
  }
  return null;
}

function saveTokens(tokens: any) {
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

function getAccessToken(): string | null {
  const tokens = loadTokens();
  if (tokens?.access_token || tokens?.accessToken) {
    return tokens.access_token || tokens.accessToken;
  }
  return process.env.XAI_API_KEY || null;
}

// Schemas
const GenerateVideoSchema = z.object({
  prompt: z.string().describe("Detailed text prompt for the video."),
  image: z.string().optional().describe("Optional starting image URL or base64 for image-to-video."),
  duration: z.number().int().min(1).max(15).optional().describe("Duration in seconds. Default 6."),
  aspect_ratio: z.string().optional(),
  model: z.string().optional(),
  poll: z.boolean().optional().describe("Poll until complete. Default true."),
});

const StartOAuthSchema = z.object({});

const CompleteOAuthSchema = z.object({
  code: z.string().optional().describe("Authorization code from the callback."),
  callback_url: z.string().optional().describe("Full callback URL containing the code (alternative to code)."),
});

const AuthStatusSchema = z.object({});

// Tools
const TOOLS: Tool[] = [
  {
    name: "start_oauth_login",
    description: "Start SuperGrok OAuth login. Returns an auth_url to open in your browser. After login, use complete_oauth_login with the code or callback URL. This uses your SuperGrok subscription.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "complete_oauth_login",
    description: "Complete the OAuth flow by exchanging the authorization code for tokens. Saves tokens locally so subsequent calls use your SuperGrok subscription.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "The code from the OAuth callback." },
        callback_url: { type: "string", description: "Alternatively, paste the full callback URL." },
      },
      required: [],
    },
  },
  {
    name: "auth_status",
    description: "Check current authentication status (SuperGrok OAuth or API key).",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "generate_video",
    description: "Generate a video with Grok Imagine. Primary tool. Uses SuperGrok subscription when OAuth is active. Supports text-to-video and image-to-video. Polls until ready.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt for the video." },
        image: { type: "string", description: "Optional starting image." },
        duration: { type: "number" },
        aspect_ratio: { type: "string" },
        model: { type: "string" },
        poll: { type: "boolean" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "generate_image",
    description: "Generate images (secondary). Uses same auth.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        model: { type: "string" },
        n: { type: "number" },
        aspect_ratio: { type: "string" },
      },
      required: ["prompt"],
    },
  },
];

// Pending PKCE state (in-memory for the process)
let pendingOAuth: { verifier: string; state: string } | null = null;

async function xaiRequest(endpoint: string, body: any = null, method: string = "POST", isAuth = false) {
  const token = getAccessToken();
  if (!token && !isAuth) throw new Error("Not authenticated. Run start_oauth_login first.");

  const url = isAuth ? endpoint : `${XAI_BASE_URL}${endpoint}`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token && !isAuth) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, {
    method,
    headers,
    body: method !== "GET" && body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`API error ${res.status}: ${errText}`);
  }
  return res.json();
}

async function pollVideo(requestId: string): Promise<any> {
  for (let i = 0; i < 90; i++) {
    const result = await xaiRequest(`/videos/${requestId}`, null, "GET");
    const status = result.status || result.state;
    if (status === "completed" || status === "succeeded" || result.video_url || result.url || result.data) {
      return result;
    }
    if (status === "failed" || status === "error") {
      throw new Error(`Video failed: ${JSON.stringify(result)}`);
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error("Video polling timed out.");
}

const server = new Server(
  { name: "grok-imagine-mcp", version: "1.2.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "start_oauth_login") {
      const verifier = generateCodeVerifier();
      const challenge = generateCodeChallenge(verifier);
      const state = generateState();
      pendingOAuth = { verifier, state };

      const authUrl = new URL(`${AUTH_ISSUER}/oauth2/authorize`);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", CLIENT_ID);
      authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
      authUrl.searchParams.set("scope", SCOPE);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", state);

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: true,
            auth_url: authUrl.toString(),
            instructions: "Open the auth_url in your browser, log in with your SuperGrok account, then copy the full callback URL (or the code parameter) and call complete_oauth_login.",
            note: "If the browser does not redirect automatically, look for a code on the page and use that.",
          }, null, 2),
        }],
      };
    }

    if (name === "complete_oauth_login") {
      const parsed = CompleteOAuthSchema.parse(args || {});
      let code = parsed.code;
      if (!code && parsed.callback_url) {
        try {
          const u = new URL(parsed.callback_url);
          code = u.searchParams.get("code") || undefined;
        } catch {}
      }
      if (!code) throw new Error("Provide either 'code' or 'callback_url'.");
      if (!pendingOAuth) throw new Error("No pending OAuth. Call start_oauth_login first.");

      const form = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID,
        code_verifier: pendingOAuth.verifier,
      });

      const tokenRes = await fetch(`${AUTH_ISSUER}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
      });

      if (!tokenRes.ok) {
        const err = await tokenRes.text();
        throw new Error(`Token exchange failed: ${err}`);
      }

      const tokens = await tokenRes.json();
      saveTokens({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_in: tokens.expires_in,
        obtained_at: Date.now(),
      });
      pendingOAuth = null;

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: true,
            message: "OAuth complete. Tokens saved. Your SuperGrok subscription will now be used.",
            has_refresh: !!tokens.refresh_token,
          }, null, 2),
        }],
      };
    }

    if (name === "auth_status") {
      const tokens = loadTokens();
      const hasOAuth = !!(tokens?.access_token || tokens?.accessToken);
      const hasApiKey = !!process.env.XAI_API_KEY;
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            authenticated: hasOAuth || hasApiKey,
            mode: hasOAuth ? "supergrok_oauth" : hasApiKey ? "api_key" : "none",
            token_path: hasOAuth ? TOKEN_PATH : null,
          }, null, 2),
        }],
      };
    }

    if (name === "generate_video") {
      const parsed = GenerateVideoSchema.parse(args);
      const body: any = {
        model: parsed.model || DEFAULT_VIDEO_MODEL,
        prompt: parsed.prompt,
        duration: parsed.duration || 6,
      };
      if (parsed.image) body.image = parsed.image;
      if (parsed.aspect_ratio) body.aspect_ratio = parsed.aspect_ratio;

      const start = await xaiRequest("/videos/generations", body);
      const requestId = start.request_id || start.id;
      if (!requestId) throw new Error("No request_id returned.");

      if (parsed.poll !== false) {
        const final = await pollVideo(requestId);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              success: true,
              request_id: requestId,
              video: final.video_url || final.url || final.data?.[0]?.url || final,
              status: "completed",
            }, null, 2),
          }],
        };
      }
      return {
        content: [{
          type: "text",
          text: JSON.stringify({ success: true, request_id: requestId, status: "started" }, null, 2),
        }],
      };
    }

    if (name === "generate_image") {
      const body: any = {
        model: args?.model || DEFAULT_IMAGE_MODEL,
        prompt: args?.prompt,
        n: args?.n || 1,
      };
      if (args?.aspect_ratio) body.aspect_ratio = args.aspect_ratio;
      const result = await xaiRequest("/images/generations", body);
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: true,
            images: result.data?.map((d: any) => ({ url: d.url })) || [],
          }, null, 2),
        }],
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error: any) {
    return {
      content: [{
        type: "text",
        text: JSON.stringify({ success: false, error: error.message || String(error) }, null, 2),
      }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Grok Imagine MCP v1.2 (with OAuth login) running on stdio");
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
