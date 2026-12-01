import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROJECT_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PUBLIC_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "sb_publishable_EAh6WbHkV-FRnSx6SjRUgw_ev0JMnZH";
const SITE_URL = "https://youthoftayitu.vercel.app";
const FUNCTION_URL = PROJECT_URL + "/functions/v1/canva-oauth";
const CLIENT_ID = Deno.env.get("CANVA_CLIENT_ID") || "";
const CLIENT_SECRET = Deno.env.get("CANVA_CLIENT_SECRET") || "";
const ENCRYPTION_KEY = Deno.env.get("CANVA_TOKEN_ENCRYPTION_KEY") || "";

const cors = {
  "Access-Control-Allow-Origin": SITE_URL,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const admin = createClient(PROJECT_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function base64Url(bytes: Uint8Array) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function sha256(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
async function encryptionKey() {
  if (!ENCRYPTION_KEY) throw new Error("Canva token encryption is not configured.");
  const raw = Uint8Array.from(atob(ENCRYPTION_KEY), c => c.charCodeAt(0));
  if (raw.length !== 32) throw new Error("Canva token encryption key must decode to 32 bytes.");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
}
async function encrypt(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(),
    new TextEncoder().encode(value),
  );
  const packed = new Uint8Array(iv.length + encrypted.byteLength);
  packed.set(iv);
  packed.set(new Uint8Array(encrypted), iv.length);
  return bytesToBase64(packed);
}
function redirectResult(ok: boolean, message: string) {
  const url = new URL(SITE_URL + "/center-workspace/");
  url.searchParams.set(ok ? "canva_connected" : "canva_error", message);
  return Response.redirect(url.toString(), 303);
}

async function decrypt(value: string) {
  const packed = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const iv = packed.slice(0, 12);
  const ciphertext = packed.slice(12);
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob(ENCRYPTION_KEY), c => c.charCodeAt(0)), "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plain);
}
async function requireOwner(req: Request) {
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!bearer) throw new Response(JSON.stringify({ error: "Sign in to the admin dashboard first." }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
  const authResponse = await fetch(PROJECT_URL + "/auth/v1/user", { headers: { apikey: PUBLIC_KEY, Authorization: "Bearer " + bearer } });
  const user = await authResponse.json();
  if (!authResponse.ok || !user?.id) throw new Response(JSON.stringify({ error: "Your admin session is invalid. Sign in again." }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
  const { data: role, error } = await admin.from("admin_users").select("role").eq("user_id", user.id).maybeSingle();
  if (error) throw new Response(JSON.stringify({ error: "Could not verify administrator permissions." }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  if (role?.role !== "owner") throw new Response(JSON.stringify({ error: "Only the website owner can use Canva integration." }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
  return user;
}
async function getCanvaAccessToken(forceRefresh = false) {
  const { data: connection, error } = await admin.from("canva_connections").select("id,access_token_encrypted,refresh_token_encrypted,expires_at,scope").eq("id", true).maybeSingle();
  if (error) throw new Error("Could not read the saved Canva connection.");
  if (!connection) throw new Error("Canva is not connected. Connect Canva from the admin dashboard first.");
  if (!forceRefresh && new Date(connection.expires_at).getTime() > Date.now() + 120000) {
    return { token: await decrypt(connection.access_token_encrypted), expires_at: connection.expires_at, scope: connection.scope };
  }
  const refreshToken = await decrypt(connection.refresh_token_encrypted);
  const response = await fetch("https://api.canva.com/rest/v1/oauth/token", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(CLIENT_ID + ":" + CLIENT_SECRET), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
  });
  const tokens = await response.json();
  if (!response.ok || !tokens.access_token) {
    console.error("Canva token refresh failed with status", response.status);
    throw new Error("Canva could not refresh its authorization. Reconnect Canva from the admin dashboard.");
  }
  const nextRefreshToken = tokens.refresh_token || refreshToken;
  const nextExpiry = new Date(Date.now() + Number(tokens.expires_in || 14400) * 1000).toISOString();
  const { error: saveError } = await admin.from("canva_connections").update({
    access_token_encrypted: await encrypt(tokens.access_token),
    refresh_token_encrypted: await encrypt(nextRefreshToken),
    expires_at: nextExpiry,
    scope: tokens.scope || connection.scope,
    updated_at: new Date().toISOString(),
  }).eq("id", true);
  if (saveError) throw new Error("Canva refreshed the token, but the new credentials could not be saved securely.");
  return { token: tokens.access_token, expires_at: nextExpiry, scope: tokens.scope || connection.scope };
}
async function storeImage(bytes: Uint8Array, contentType: string, fileName: string) {
  if (!["image/png", "image/jpeg"].includes(contentType)) throw new Error("Only PNG and JPEG images can be transferred to Metricool.");
  if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error("Image must be smaller than 15 MB.");
  const bucket = "social-media-staging";
  const { data: buckets } = await admin.storage.listBuckets();
  if (!buckets?.some((b: any) => b.name === bucket)) {
    const { error: bucketError } = await admin.storage.createBucket(bucket, { public: false, fileSizeLimit: 15728640, allowedMimeTypes: ["image/png", "image/jpeg"] });
    if (bucketError && !String(bucketError.message || "").toLowerCase().includes("already")) throw new Error("Could not prepare private media storage.");
  }
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "campaign-image";
  const path = crypto.randomUUID() + "/" + safeName;
  const { error: uploadError } = await admin.storage.from(bucket).upload(path, bytes, { contentType, upsert: false, cacheControl: "3600" });
  if (uploadError) throw new Error("Could not upload the image to private storage.");
  const { data: signed, error: signedError } = await admin.storage.from(bucket).createSignedUrl(path, 86400);
  if (signedError || !signed?.signedUrl) throw new Error("Could not create a temporary media link.");
  return { media_url: signed.signedUrl, expires_in_seconds: 86400, storage_path: path };
}
async function canvaApi(req: Request, body: Record<string, unknown>) {
  await requireOwner(req);
  if (body?.action === "status") {
    const { token, expires_at, scope } = await getCanvaAccessToken(false);
    return json({ connected: true, expires_at, scope, token_ready: Boolean(token) });
  }
  if (body?.action === "refresh") {
    const { expires_at, scope } = await getCanvaAccessToken(true);
    return json({ refreshed: true, expires_at, scope });
  }
  if (body?.action === "export_start") {
    const designId = typeof body.design_id === "string" ? body.design_id.trim() : "";
    const format = typeof body.format === "string" ? body.format : "png";
    if (!/^D[a-zA-Z0-9_-]{10,}$/.test(designId)) return json({ error: "Enter a valid Canva design ID." }, 400);
    if (!["png", "jpg", "pdf"].includes(format)) return json({ error: "Supported export formats are PNG, JPG and PDF." }, 400);
    const { token } = await getCanvaAccessToken(false);
    const response = await fetch("https://api.canva.com/rest/v1/exports", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ design_id: designId, format: { type: format } }),
    });
    const result = await response.json();
    if (!response.ok || !result?.job?.id) {
      console.error("Canva export creation failed with status", response.status);
      return json({ error: "Canva could not start this export. Check the design ID and your Canva permissions." }, response.status >= 400 && response.status < 500 ? response.status : 502);
    }
    return json({ export_job_id: result.job.id, status: result.job.status || "in_progress", format });
  }
  if (body?.action === "upload_image") {
    const encoded = typeof body.image_base64 === "string" ? body.image_base64 : "";
    const contentType = typeof body.content_type === "string" ? body.content_type : "";
    const fileName = typeof body.file_name === "string" ? body.file_name : "campaign-image";
    if (!encoded || encoded.length > 21 * 1024 * 1024 || !["image/png", "image/jpeg"].includes(contentType)) return json({ error: "Provide a PNG or JPEG image smaller than 15 MB." }, 400);
    const binary = atob(encoded.replace(/^data:[^,]+,/, ""));
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    const stored = await storeImage(bytes, contentType, fileName);
    return json({ uploaded: true, ...stored });
  }
  if (body?.action === "store_export") {
    const exportUrl = typeof body.export_url === "string" ? body.export_url : "";
    if (!exportUrl) return json({ error: "Missing Canva export URL." }, 400);
    let parsed: URL;
    try { parsed = new URL(exportUrl); } catch { return json({ error: "Invalid Canva export URL." }, 400); }
    if (parsed.protocol !== "https:" || !(parsed.hostname === "canva.com" || parsed.hostname.endsWith(".canva.com") || parsed.hostname.endsWith(".canva-cdn.com"))) return json({ error: "Only secure Canva export URLs are accepted." }, 400);
    const response = await fetch(parsed.toString(), { redirect: "error" });
    if (!response.ok) return json({ error: "Could not download the Canva export." }, 502);
    const contentType = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
    if (!["image/png", "image/jpeg"].includes(contentType)) return json({ error: "This transfer supports PNG or JPEG Canva exports only." }, 415);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const stored = await storeImage(bytes, contentType, "canva-export." + (contentType === "image/png" ? "png" : "jpg"));
    return json({ uploaded: true, ...stored });
  }
  if (body?.action === "export_status") {
    const jobId = typeof body.export_job_id === "string" ? body.export_job_id.trim() : "";
    if (!jobId || jobId.length > 200 || !/^[a-zA-Z0-9_-]+$/.test(jobId)) return json({ error: "Enter a valid export job ID." }, 400);
    const { token } = await getCanvaAccessToken(false);
    const response = await fetch("https://api.canva.com/rest/v1/exports/" + encodeURIComponent(jobId), { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
    const result = await response.json();
    if (!response.ok) {
      console.error("Canva export status failed with status", response.status);
      return json({ error: "Could not check this Canva export job." }, response.status >= 400 && response.status < 500 ? response.status : 502);
    }
    const job = result.job || result;
    return json({ status: job.status || "unknown", export_url: job.status === "success" ? (job.urls?.[0] || job.url || null) : null, error: job.error?.message || null });
  }
  return json({ error: "Unsupported Canva action." }, 400);
}

async function start(req: Request) {
  if (!CLIENT_ID || !CLIENT_SECRET || !ENCRYPTION_KEY) {
    return json({ error: "Canva connection credentials are not configured yet." }, 503);
  }
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!bearer) return json({ error: "Sign in to the admin dashboard first." }, 401);
  const authResponse = await fetch(PROJECT_URL + "/auth/v1/user", {
    headers: { apikey: PUBLIC_KEY, Authorization: "Bearer " + bearer },
  });
  const user = await authResponse.json();
  if (!authResponse.ok || !user?.id) return json({ error: "Your admin session is invalid. Sign in again." }, 401);

  const { data: role, error: roleError } = await admin.from("admin_users")
    .select("role").eq("user_id", user.id).maybeSingle();
  if (roleError) return json({ error: "Could not verify administrator permissions." }, 500);
  if (role?.role !== "owner") return json({ error: "Only the website owner can connect Canva." }, 403);

  const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = base64Url(await sha256(verifier));
  const stateHash = Array.from(await sha256(state)).map(b => b.toString(16).padStart(2, "0")).join("");
  const { error } = await admin.from("canva_oauth_states").insert({
    state_hash: stateHash,
    code_verifier: verifier,
    created_by: user.id,
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  });
  if (error) return json({ error: "Could not create a secure Canva authorization session." }, 500);

  const authorize = new URL("https://www.canva.com/api/oauth/authorize");
  authorize.searchParams.set("client_id", CLIENT_ID);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "design:content:read design:content:write");
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "s256");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("redirect_uri", FUNCTION_URL);
  return json({ authorization_url: authorize.toString() });
}
async function callback(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.has("error")) {
    return redirectResult(false, "Canva authorization was cancelled or declined.");
  }
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  if (!code || !state) return redirectResult(false, "Canva did not return the required authorization details.");
  if (!CLIENT_ID || !CLIENT_SECRET || !ENCRYPTION_KEY) {
    return redirectResult(false, "Canva connection credentials are not configured on the server yet.");
  }

  try {
    const stateHash = Array.from(await sha256(state)).map(b => b.toString(16).padStart(2, "0")).join("");
    const { data: saved, error: stateError } = await admin.from("canva_oauth_states")
      .select("id,code_verifier,created_by,expires_at")
      .eq("state_hash", stateHash).maybeSingle();
    if (stateError || !saved || new Date(saved.expires_at).getTime() < Date.now()) {
      return redirectResult(false, "This Canva authorization session is invalid or expired. Start again from the admin dashboard.");
    }
    await admin.from("canva_oauth_states").delete().eq("id", saved.id);

    const credentials = btoa(CLIENT_ID + ":" + CLIENT_SECRET);
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: saved.code_verifier,
      redirect_uri: FUNCTION_URL,
    });
    const tokenResponse = await fetch("https://api.canva.com/rest/v1/oauth/token", {
      method: "POST",
      headers: {
        Authorization: "Basic " + credentials,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form,
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.access_token || !tokens.refresh_token) {
      console.error("Canva token exchange failed with status", tokenResponse.status);
      return redirectResult(false, "Canva could not complete the secure token exchange. Check the app settings and try again.");
    }

    const { error: saveError } = await admin.from("canva_connections").upsert({
      id: true,
      access_token_encrypted: await encrypt(tokens.access_token),
      refresh_token_encrypted: await encrypt(tokens.refresh_token),
      expires_at: new Date(Date.now() + Number(tokens.expires_in || 14400) * 1000).toISOString(),
      scope: tokens.scope || "design:content:read",
      connected_by: saved.created_by,
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (saveError) throw new Error("Could not store the encrypted Canva connection.");
    return redirectResult(true, "connected");
  } catch (error) {
    console.error("Canva OAuth callback error:", error instanceof Error ? error.message : "unknown");
    return redirectResult(false, "The Canva connection could not be saved securely. Please try again.");
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return callback(req);
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const body = await req.json();
    if (body?.action === "start") return await start(req);
    return await canvaApi(req, body);
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Canva integration error:", error instanceof Error ? error.message : "unknown");
    return json({ error: error instanceof Error ? error.message : "Canva integration failed." }, 500);
  }
});
