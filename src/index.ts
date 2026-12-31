#!/usr/bin/env node
/**
 * Grok Imagine MCP Server - Pure Node.js (no external SDK dependency)
 * SuperGrok OAuth + Video primary
 * Compatible with any MCP client via stdio JSON-RPC
 */
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import * as crypto from "crypto";
import * as readline from "readline";

const XAI_BASE_URL = process.env.XAI_BASE_URL || "https://api.x.ai/v1";
const AUTH_ISSUER = "https://auth.x.ai";
const CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
const SCOPE = "openid profile email offline_access grok-cli:access api:access";
const REDIRECT_URI = "http://127.0.0.1:56121/callback";
const TOKEN_DIR = path.join(os.homedir(), ".config", "grok-oauth-mcp");
const TOKEN_PATH = path.join(TOKEN_DIR, "tokens.json");
const DEFAULT_VIDEO_MODEL = process.env.DEFAULT_VIDEO_MODEL || "grok-imagine-video";

if (!fs.existsSync(TOKEN_DIR)) {
  fs.mkdirSync(TOKEN_DIR, { recursive: true, mode: 0o700 });
}

function generateCodeVerifier() { return crypto.randomBytes(48).toString("base64url"); }
function generateCodeChallenge(v: string) { return crypto.createHash("sha256").update(v).digest("base64url"); }
function generateState() { return crypto.randomBytes(16).toString("hex"); }

function loadTokens(): any {
  if (fs.existsSync(TOKEN_PATH)) {
    try { return JSON.parse(fs.readFileSync(TOKEN_PATH, "utf-8")); } catch {}
  }
  return null;
}
function saveTokens(t: any) {
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(t, null, 2), { mode: 0o600 });
}
function getAccessToken(): string | null {
  const t = loadTokens();
  return t?.access_token || t?.accessToken || process.env.XAI_API_KEY || null;
}

let pendingOAuth: { verifier: string; state: string } | null = null;

async function xaiRequest(endpoint: string, body: any = null, method = "POST") {
  const token = getAccessToken();
  if (!token) throw new Error("Not authenticated. Use start_oauth_login first.");
  const url = endpoint.startsWith("http") ? endpoint : `${XAI_BASE_URL}${endpoint}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: method !== "GET" && body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json();
}

async function pollVideo(requestId: string) {
  for (let i = 0; i < 90; i++) {
    const r = await xaiRequest(`/videos/${requestId}`, null, "GET");
    const status = r.status || r.state;
    if (status === "completed" || status === "succeeded" || r.video_url || r.url || r.data) return r;
    if (status === "failed" || status === "error") throw new Error(JSON.stringify(r));
    await new Promise(r => setTimeout(r, 4000));
  }
  throw new Error("Polling timeout");
}

const TOOLS = [
  {
    name: "start_oauth_login",
    description: "Start SuperGrok OAuth. Returns auth_url to open in browser. Then call complete_oauth_login.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "complete_oauth_login",
    description: "Complete OAuth with the code or full callback_url. Saves tokens for SuperGrok subscription use.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string" },
        callback_url: { type: "string" },
      },
    },
  },
  {
    name: "auth_status",
    description: "Check if SuperGrok OAuth or API key is active.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "generate_video",
    description: "Generate video with Grok Imagine (text-to-video or image-to-video). Primary tool. Polls until ready.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        image: { type: "string" },
        duration: { type: "number" },
        aspect_ratio: { type: "string" },
        model: { type: "string" },
        poll: { type: "boolean" },
      },
      required: ["prompt"],
    },
  },
];

async function handleTool(name: string, args: any) {
  if (name === "start_oauth_login") {
    const verifier = generateCodeVerifier();
    const challenge = generateCodeChallenge(verifier);
    const state = generateState();
    pendingOAuth = { verifier, state };
    const url = new URL(`${AUTH_ISSUER}/oauth2/authorize`);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", CLIENT_ID);
    url.searchParams.set("redirect_uri", REDIRECT_URI);
    url.searchParams.set("scope", SCOPE);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("state", state);
    return {
      auth_url: url.toString(),
      instructions: "Open this URL in browser, log in with SuperGrok, then call complete_oauth_login with the code or full callback URL.",
    };
  }
  if (name === "complete_oauth_login") {
    let code = args?.code;
    if (!code && args?.callback_url) {
      try { code = new URL(args.callback_url).searchParams.get("code"); } catch {}
    }
    if (!code) throw new Error("Provide code or callback_url");
    if (!pendingOAuth) throw new Error("Call start_oauth_login first");
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      code_verifier: pendingOAuth.verifier,
    });
    const res = await fetch(`${AUTH_ISSUER}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    if (!res.ok) throw new Error(await res.text());
    const tokens = await res.json();
    saveTokens({ access_token: tokens.access_token, refresh_token: tokens.refresh_token, expires_in: tokens.expires_in, obtained_at: Date.now() });
    pendingOAuth = null;
    return { success: true, message: "OAuth complete. SuperGrok subscription is now active." };
  }
  if (name === "auth_status") {
    const t = loadTokens();
    const has = !!(t?.access_token || process.env.XAI_API_KEY);
    return { authenticated: has, mode: t?.access_token ? "supergrok_oauth" : process.env.XAI_API_KEY ? "api_key" : "none" };
  }
  if (name === "generate_video") {
    const body: any = { model: args.model || DEFAULT_VIDEO_MODEL, prompt: args.prompt, duration: args.duration || 6 };
    if (args.image) body.image = args.image;
    if (args.aspect_ratio) body.aspect_ratio = args.aspect_ratio;
    const start = await xaiRequest("/videos/generations", body);
    const rid = start.request_id || start.id;
    if (!rid) throw new Error("No request_id");
    if (args.poll !== false) {
      const final = await pollVideo(rid);
      return { success: true, request_id: rid, video: final.video_url || final.url || final.data?.[0]?.url || final };
    }
    return { success: true, request_id: rid, status: "started" };
  }
  throw new Error("Unknown tool");
}

// Minimal MCP JSON-RPC over stdio
const rl = readline.createInterface({ input: process.stdin, terminal: false });

function send(msg: any) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req: any;
  try { req = JSON.parse(line); } catch { return; }

  if (req.method === "initialize") {
    send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "grok-imagine-mcp", version: "1.3.0" } } });
    return;
  }
  if (req.method === "tools/list") {
    send({ jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } });
    return;
  }
  if (req.method === "tools/call") {
    try {
      const result = await handleTool(req.params.name, req.params.arguments || {});
      send({ jsonrpc: "2.0", id: req.id, result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] } });
    } catch (e: any) {
      send({ jsonrpc: "2.0", id: req.id, error: { code: -32000, message: e.message || String(e) } });
    }
    return;
  }
  if (req.id) send({ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "Method not found" } });
});

console.error("Grok Imagine MCP (pure Node.js, SuperGrok OAuth + video) ready on stdio");
