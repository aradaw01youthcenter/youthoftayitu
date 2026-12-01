import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || ""; } catch { return ""; } })();
const PUBLIC_KEY = Deno.env.get("SUPABASE_ANON_KEY") ||
  (() => { try { return JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}").default || ""; } catch { return ""; } })();
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
const WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") || "";
const SITE_URL = "https://youthoftayitu.vercel.app";
const FUNCTION_URL = PROJECT_URL + "/functions/v1/youth-telegram-bot";
const FACEBOOK_FUNCTION_URL = PROJECT_URL + "/functions/v1/facebook-oauth";

const admin = createClient(PROJECT_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});

function corsHeaders(origin: string | null) {
  const allowed = origin === SITE_URL ||
    origin === "http://localhost:3000" ||
    (!!origin && /^https:\/\/youthoftayitu-[a-z0-9-]+-childernoftayitu\.vercel\.app$/.test(origin));
  return {
    "Access-Control-Allow-Origin": allowed && origin ? origin : SITE_URL,
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });

function safeEqual(a: string, b: string) {
  const aa = new TextEncoder().encode(a), bb = new TextEncoder().encode(b);
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}
function html(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]!));
}
async function sha256(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
}
function makeCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function requireAdmin(req: Request) {
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!bearer || !PUBLIC_KEY) throw new Error("Sign in to the website dashboard first.");
  const response = await fetch(PROJECT_URL + "/auth/v1/user", {
    headers: { apikey: PUBLIC_KEY, Authorization: "Bearer " + bearer },
  });
  const user = await response.json().catch(() => ({}));
  if (!response.ok || !user?.id) throw new Error("Your dashboard session is invalid. Please sign in again.");
  const { data: role, error } = await admin.from("admin_users")
    .select("role,email").eq("user_id", user.id).maybeSingle();
  if (error || !role) throw new Error("Your administrator access could not be verified.");
  return { user, role: role.role, email: role.email || user.email || "" };
}
async function telegram(method: string, payload: Record<string, unknown>) {
  if (!BOT_TOKEN) throw new Error("Telegram bot token is not configured yet.");
  const response = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error("Telegram API request failed: " + String(result.description || response.status));
  return result.result;
}
async function createLinkCode(req: Request, origin: string | null) {
  const caller = await requireAdmin(req);
  const code = makeCode();
  const codeHash = await sha256(code);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await admin.from("telegram_link_codes").update({ used_at: new Date().toISOString() })
    .eq("supabase_user_id", caller.user.id).is("used_at", null);
  const { error } = await admin.from("telegram_link_codes").insert({
    code_hash: codeHash,
    supabase_user_id: caller.user.id,
    created_by: caller.user.id,
    expires_at: expiresAt,
  });
  if (error) return json({ error: "Could not create a Telegram pairing code." }, 500, origin);
  return json({
    ok: true,
    code,
    expires_at: expiresAt,
    instruction: "Open the Youth of Tayitu Telegram bot and send /link " + code,
  }, 200, origin);
}
async function ownerAction(req: Request, action: string, origin: string | null) {
  const caller = await requireAdmin(req);
  if (caller.role !== "owner") return json({ error: "Only the website owner can configure the Telegram bot." }, 403, origin);
  if (!BOT_TOKEN || !WEBHOOK_SECRET) return json({
    error: "Add TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET in Supabase Edge Function Secrets first.",
  }, 400, origin);
  if (action === "configure_webhook") {
    const result = await telegram("setWebhook", {
      url: FUNCTION_URL,
      secret_token: WEBHOOK_SECRET,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: false,
    });
    return json({ ok: true, result, webhook_url: FUNCTION_URL }, 200, origin);
  }
  if (action === "bot_status") {
    const [me, webhook] = await Promise.all([
      telegram("getMe", {}),
      telegram("getWebhookInfo", {}),
    ]);
    return json({
      ok: true,
      bot: { username: me.username, first_name: me.first_name, id: me.id },
      webhook: {
        url: webhook.url,
        pending_update_count: webhook.pending_update_count,
        last_error_message: webhook.last_error_message || null,
        last_error_date: webhook.last_error_date || null,
      },
    }, 200, origin);
  }
  return json({ error: "Unsupported owner action." }, 400, origin);
}
async function send(chatId: string | number, text: string, replyMarkup?: unknown) {
  await telegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}
async function facebookPosts(chatId: string) {
  if (!SERVICE_KEY || !PUBLIC_KEY) throw new Error("Facebook feed connection is not configured for Telegram.");
  const response = await fetch(FACEBOOK_FUNCTION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "apikey": SERVICE_KEY, "x-youth-internal-secret": SERVICE_KEY },
    body: JSON.stringify({ action: "telegram_feed" }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.error) {
    const reason = String(result.error || "Facebook could not return the Page feed.");
    if (/no facebook page is connected/i.test(reason)) {
      await send(chatId, "The Youth of Tayitu Facebook Page is not connected yet. Please connect it from the website admin dashboard.");
      return;
    }
    throw new Error(reason);
  }
  const posts = Array.isArray(result.posts) ? result.posts.slice(0, 5) : [];
  if (!posts.length) {
    await send(chatId, "<b>Latest Facebook posts</b>\n\nNo recent public posts were returned by Facebook.");
    return;
  }

  // Send the feed in one message for speed. Telegram's HTML parser does not
  // support <small>; use only supported tags so post delivery cannot fail.
  const sections = posts.map((post: Record<string, unknown>, index: number) => {
    const message = String(post.message || "").trim();
    const date = post.created_time
      ? new Date(String(post.created_time)).toLocaleString("en-GB", { timeZone: "Africa/Addis_Ababa" })
      : "Date unavailable";
    const link = typeof post.permalink_url === "string" && /^https:\/\/(www\.)?facebook\.com\//i.test(post.permalink_url)
      ? post.permalink_url : "";
    return "<b>" + (index + 1) + ".</b> " + (message ? html(message.slice(0, 620)) : "<i>Photo update from the Facebook Page</i>") +
      "\n<i>" + html(date) + "</i>" +
      (link ? "\n<a href=\"" + html(link) + "\">View original Facebook post</a>" : "");
  });
  let feed = "<b>Latest Facebook posts — " + html(result.page_name || "Youth of Tayitu") + "</b>\n\n";
  for (const section of sections) {
    const candidate = feed + section + "\n\n";
    if (candidate.length > 3900) break;
    feed = candidate;
  }
  await send(chatId, feed.trim());
}


async function importFacebookDraft(chatId: string, indexText: string) {
  const index = Number(indexText);
  if (!Number.isInteger(index) || index < 1 || index > 5) {
    await send(chatId, "Choose a post number from 1 to 5. First send /facebook, then /importfb 1 (or another number).");
    return;
  }
  const response = await fetch(FACEBOOK_FUNCTION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "apikey": SERVICE_KEY, "x-youth-internal-secret": SERVICE_KEY },
    body: JSON.stringify({ action: "telegram_import", index }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.error) throw new Error(String(result.error || "Could not create the Facebook draft."));
  if (result.already_imported) {
    const post = result.post || {};
    const status = String(post.status || "unknown").toLowerCase();
    const statusLabel = status === "published" ? "Published" : status === "draft" ? "Draft — not published" : status;
    const lines = [
      "ℹ️ <b>This Facebook post is already in your website posts.</b>",
      "",
      "<b>" + html(post.title || "Facebook post") + "</b>",
      "Website status: <b>" + html(statusLabel) + "</b>",
      post.created_at ? "Added: " + html(new Date(post.created_at).toLocaleDateString("en-GB", { timeZone: "Africa/Addis_Ababa" })) : "",
      "",
      "Find this exact title under <b>Existing Posts</b> in the admin dashboard:",
      result.review_url || SITE_URL + "/center-workspace/",
      post.social_url ? "Original Facebook post: " + post.social_url : "",
    ].filter(Boolean);
    await send(chatId, lines.join("\n"));
    return;
  }
  const imageCount = Number(result.image_count) || 0;
  const imageNote = imageCount
    ? "\nPhotos copied to the website: <b>" + imageCount + "</b>"
    : "\nNo photos were copied; you can add images from the dashboard.";
  const warningNote = Array.isArray(result.image_warnings) && result.image_warnings.length
    ? "\nSome photos could not be copied (" + result.image_warnings.length + "). Please review the draft."
    : "";
  await send(chatId,
    "✅ <b>Facebook post saved as a website draft.</b>\n\n" +
    "<b>" + html(result.post?.title || "Facebook post") + "</b>\n" +
    "Category: Social Media Content\nStatus: Draft — not published" + imageNote + warningNote + "\n\n" +
    "Review and edit it in the website dashboard: " + SITE_URL + "/center-workspace/\n" +
    "It will remain unpublished until an administrator publishes it."
  );
}

async function linkedAdmin(telegramUserId: string, chatId: string) {
  const { data: link } = await admin.from("telegram_bot_links").select("*")
    .eq("telegram_user_id", telegramUserId).eq("chat_id", chatId).maybeSingle();
  if (!link) return null;
  const { data: currentRole } = await admin.from("admin_users").select("role,email")
    .eq("user_id", link.supabase_user_id).maybeSingle();
  if (!currentRole || currentRole.role !== link.admin_role) {
    await admin.from("telegram_bot_links").delete().eq("telegram_user_id", telegramUserId);
    return null;
  }
  await admin.from("telegram_bot_links").update({ last_seen_at: new Date().toISOString() })
    .eq("telegram_user_id", telegramUserId);
  return { ...link, admin_role: currentRole.role, admin_email: currentRole.email };
}
async function handleLink(chatId: string, from: Record<string, unknown>, rawCode: string) {
  const telegramUserId = String(from.id || "");
  const codeHash = await sha256(rawCode.trim());
  const { data: code } = await admin.from("telegram_link_codes").select("*")
    .eq("code_hash", codeHash).is("used_at", null)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (!code) {
    await send(chatId, "That pairing code is invalid, expired, or already used. Generate a new code from the website dashboard.");
    return;
  }
  const { data: role } = await admin.from("admin_users").select("role,email")
    .eq("user_id", code.supabase_user_id).maybeSingle();
  if (!role || !["owner", "admin"].includes(role.role)) {
    await send(chatId, "This website account no longer has administrator access.");
    return;
  }
  const { data: claimed, error: claimError } = await admin.from("telegram_link_codes")
    .update({ used_at: new Date().toISOString() }).eq("id", code.id).is("used_at", null).select("id").maybeSingle();
  if (claimError || !claimed) {
    await send(chatId, "That pairing code has already been used. Generate a new one.");
    return;
  }
  const { data: existing } = await admin.from("telegram_bot_links").select("supabase_user_id")
    .eq("telegram_user_id", telegramUserId).maybeSingle();
  if (existing && existing.supabase_user_id !== code.supabase_user_id) {
    await send(chatId, "This Telegram account is already linked to a different administrator. Ask the website owner to review the link.");
    return;
  }
  await admin.from("telegram_bot_links").delete().eq("supabase_user_id", code.supabase_user_id);
  const { error } = await admin.from("telegram_bot_links").insert({
    telegram_user_id: telegramUserId,
    chat_id: chatId,
    telegram_username: String(from.username || ""),
    telegram_first_name: String(from.first_name || ""),
    supabase_user_id: code.supabase_user_id,
    admin_email: role.email || "",
    admin_role: role.role,
    linked_at: new Date().toISOString(),
    last_seen_at: new Date().toISOString(),
  });
  if (error) {
    await send(chatId, "I couldn't finish linking this Telegram account. Generate a fresh code and try again.");
    return;
  }
  await admin.from("admin_activity_logs").insert({
    actor_user_id: code.supabase_user_id,
    actor_email: role.email || "",
    action: "Linked Telegram administrator account",
    target_type: "telegram",
    target_label: String(from.username || from.first_name || telegramUserId),
    details: { telegram_user_id: telegramUserId },
  });
  await send(chatId, "✅ <b>Administrator account linked.</b>\nUse /admin to open your secure admin menu. Your permissions are checked again whenever you use an admin command.");
}
async function publicPosts(chatId: string, category = "") {
  const { data, error } = await admin.from("posts")
    .select("title,slug,excerpt,category,published_at")
    .eq("status", "published")
    .ilike("category", category ? `%${category}%` : "%")
    .order("published_at", { ascending: false }).limit(5);
  if (error) throw error;
  if (!data?.length) {
    await send(chatId, "There are no published posts available right now. Visit " + SITE_URL + "/posts/ for updates.");
    return;
  }
  const lines = data.map((p: any, i: number) =>
    (i + 1) + ". <b>" + html(p.title) + "</b>" +
    (p.category ? "\n" + html(p.category) : "") +
    (p.excerpt ? "\n" + html(String(p.excerpt).slice(0, 180)) : "") +
    "\n<a href=\"" + SITE_URL + "/posts/" + encodeURIComponent(p.slug) + "\">Read more</a>"
  );
  await send(chatId, "<b>Latest Youth of Tayitu updates</b>\n\n" + lines.join("\n\n"));
}
async function adminOverview(chatId: string) {
  const [published, drafts, books, sessions, downloads] = await Promise.all([
    admin.from("posts").select("id", { count: "exact", head: true }).eq("status", "published"),
    admin.from("posts").select("id", { count: "exact", head: true }).eq("status", "draft"),
    admin.from("library_books").select("id", { count: "exact", head: true }).eq("status", "published"),
    admin.from("library_reading_sessions").select("id", { count: "exact", head: true }),
    admin.from("library_download_events").select("id", { count: "exact", head: true }),
  ]);
  await send(chatId,
    "<b>Youth of Tayitu · Admin overview</b>\n\n" +
    "Published posts: <b>" + (published.count ?? "—") + "</b>\n" +
    "Draft posts: <b>" + (drafts.count ?? "—") + "</b>\n" +
    "Published library books: <b>" + (books.count ?? "—") + "</b>\n" +
    "Library reading sessions: <b>" + (sessions.count ?? "—") + "</b>\n" +
    "Library downloads: <b>" + (downloads.count ?? "—") + "</b>\n\n" +
    "Open the full control center: " + SITE_URL + "/center-workspace/"
  );
}
async function adminRecent(chatId: string) {
  const { data, error } = await admin.from("posts")
    .select("title,slug,status,updated_at").order("updated_at", { ascending: false }).limit(5);
  if (error) throw error;
  const text = (data || []).map((p: any, i: number) =>
    (i + 1) + ". <b>" + html(p.title) + "</b> — " + html(p.status) +
    "\n<a href=\"" + SITE_URL + "/posts/" + encodeURIComponent(p.slug) + "\">Open post</a>"
  ).join("\n\n");
  await send(chatId, "<b>Recently updated posts</b>\n\n" + (text || "No posts found."));
}
async function publicCategories(chatId: string) {
  const { data, error } = await admin.from("posts").select("category")
    .eq("status", "published").not("category", "is", null).limit(200);
  if (error) throw error;
  const categories = [...new Set((data || []).map((row: any) => String(row.category || "").trim()).filter(Boolean))].sort();
  await send(chatId, "<b>Published post categories</b>\n\n" +
    (categories.length ? categories.map((name: string) => "• " + html(name)).join("\n") :
      "No published categories yet.") +
    "\n\nFilter posts with /posts CATEGORY");
}
async function adminDrafts(chatId: string) {
  const { data, error } = await admin.from("posts").select("title,category,updated_at")
    .eq("status", "draft").order("updated_at", { ascending: false }).limit(8);
  if (error) throw error;
  const rows = (data || []).map((p: any, i: number) =>
    (i + 1) + ". <b>" + html(p.title) + "</b>" +
    (p.category ? " · " + html(p.category) : "") +
    "\nUpdated: " + html(p.updated_at ? new Date(p.updated_at).toLocaleDateString() : "—")
  );
  await send(chatId, "<b>Draft posts</b>\n\n" + (rows.join("\n\n") || "There are no draft posts.") +
    "\n\nReview and edit drafts in the website dashboard: " + SITE_URL + "/center-workspace/");
}

async function requestCampaignImage(chatId: string, telegramUserId: string, link: Record<string, any>, campaignIdOrLatest: string) {
  if (link.admin_role !== "owner") {
    await send(chatId, "Only the linked website owner can upload campaign images.");
    return;
  }
  let query = admin.from("campaign_workflows").select("id,name,status").limit(1);
  if (campaignIdOrLatest && campaignIdOrLatest.toLowerCase() !== "latest") {
    if (!/^[0-9a-f-]{36}$/i.test(campaignIdOrLatest)) {
      await send(chatId, "Use /campaignimage latest or /campaignimage CAMPAIGN_ID.");
      return;
    }
    query = query.eq("id", campaignIdOrLatest);
  } else {
    query = query.in("status", ["approved", "metricool_draft", "design_ready", "awaiting_chatgpt_approval"])
      .order("updated_at", { ascending: false });
  }
  const { data: campaign, error } = await query.maybeSingle();
  if (error) throw error;
  if (!campaign) {
    await send(chatId, "I couldn't find that campaign. Use /campaigns to check campaign records.");
    return;
  }
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const { error: pendingError } = await admin.from("telegram_campaign_image_uploads").upsert({
    telegram_user_id: telegramUserId,
    chat_id: chatId,
    campaign_id: campaign.id,
    requested_by: link.supabase_user_id,
    created_at: new Date().toISOString(),
    expires_at: expiresAt,
  }, { onConflict: "telegram_user_id" });
  if (pendingError) throw pendingError;
  await send(chatId,
    "🖼 <b>Image upload ready</b>\n\nCampaign: <b>" + html(campaign.name || "Campaign") + "</b>\n" +
    "Send the finished campaign image as a photo or image document in the next 15 minutes.\n" +
    "Accepted formats: JPEG or PNG. Maximum size: 10 MB.\n\n" +
    "The image will be attached to this campaign; it will not publish anything."
  );
}
async function receiveCampaignImage(message: Record<string, any>, link: Record<string, any>) {
  const chatId = String(message.chat?.id || "");
  const telegramUserId = String(message.from?.id || "");
  if (!chatId || !telegramUserId || link.admin_role !== "owner") return false;
  const { data: pending, error } = await admin.from("telegram_campaign_image_uploads")
    .select("campaign_id,chat_id,requested_by,expires_at")
    .eq("telegram_user_id", telegramUserId).maybeSingle();
  if (error) throw error;
  if (!pending || pending.chat_id !== chatId || pending.requested_by !== link.supabase_user_id) return false;
  if (new Date(pending.expires_at).getTime() < Date.now()) {
    await admin.from("telegram_campaign_image_uploads").delete().eq("telegram_user_id", telegramUserId);
    await send(chatId, "That image upload request expired. Start again with /campaignimage latest.");
    return true;
  }
  const photos = Array.isArray(message.photo) ? message.photo : [];
  const document = message.document && /^image\/(jpeg|png)$/i.test(String(message.document.mime_type || ""));
  const selected = photos.length ? photos[photos.length - 1] : document ? message.document : null;
  if (!selected) {
    await send(chatId, "Please send a JPEG or PNG image. The upload request is still active.");
    return true;
  }
  if (Number(selected.file_size || 0) > 10 * 1024 * 1024) {
    await send(chatId, "That image is larger than 10 MB. Please send a smaller JPEG or PNG.");
    return true;
  }
  const fileInfo = await telegram("getFile", { file_id: selected.file_id });
  const filePath = String(fileInfo.file_path || "");
  if (!filePath || !/\.(jpg|jpeg|png)$/i.test(filePath)) throw new Error("Telegram returned an unsupported image file.");
  const mimeType = /\.png$/i.test(filePath) ? "image/png" : "image/jpeg";
  const extension = mimeType === "image/png" ? "png" : "jpg";
  const download = await fetch("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + filePath);
  if (!download.ok) throw new Error("Could not download the image from Telegram.");
  const bytes = new Uint8Array(await download.arrayBuffer());
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("Image must be smaller than 10 MB.");
  const objectPath = "campaigns/" + pending.campaign_id + "/" + crypto.randomUUID() + "." + extension;
  const { error: uploadError } = await admin.storage.from("post-images").upload(objectPath, bytes, {
    contentType: mimeType, upsert: false, cacheControl: "3600",
  });
  if (uploadError) throw uploadError;
  const { data: publicData } = admin.storage.from("post-images").getPublicUrl(objectPath);
  const publicUrl = publicData.publicUrl;
  const { data: updated, error: updateError } = await admin.from("campaign_workflows")
    .update({ media_url: publicUrl, updated_at: new Date().toISOString() })
    .eq("id", pending.campaign_id).select("id,name,status").maybeSingle();
  if (updateError || !updated) throw updateError || new Error("Campaign was not found after image upload.");
  await admin.from("telegram_campaign_image_uploads").delete().eq("telegram_user_id", telegramUserId);
  await send(chatId,
    "✅ <b>Campaign image uploaded successfully.</b>\n\n<b>" + html(updated.name || "Campaign") + "</b>\n" +
    "The image is saved and attached to this campaign. Status: <b>" + html(updated.status) + "</b>.\n" +
    "Nothing has been published. You can review the campaign with /campaigns."
  );
  return true;
}
async function campaignApprovals(chatId: string, link: Record<string, any>) {
  if (link.admin_role !== "owner") {
    await send(chatId, "Campaign approvals are available to the website owner only.");
    return;
  }
  const { data, error } = await admin.from("campaign_workflows")
    .select("id,name,objective,platform,language,status,content,canva_design_url,media_url,created_at")
    .in("status", ["design_ready", "awaiting_chatgpt_approval"])
    .order("updated_at", { ascending: false }).limit(8);
  if (error) throw error;
  if (!data?.length) {
    await send(chatId, "✅ <b>No campaigns are waiting for your approval.</b>\nNew designs will appear here when they are ready.");
    return;
  }
  for (const campaign of data) {
    const content = campaign.content && typeof campaign.content === "object" ? campaign.content : {};
    const caption = String(content.caption || content.text || "").trim();
    const hashtags = String(content.hashtags || "").trim();
    const designUrl = typeof campaign.canva_design_url === "string" &&
      /^https:\/\/(www\.)?canva\.(com|link)\//i.test(campaign.canva_design_url)
      ? campaign.canva_design_url : "";
    const mediaUrl = typeof campaign.media_url === "string" && /^https:\/\//i.test(campaign.media_url)
      ? campaign.media_url : "";
    if (mediaUrl) {
      await telegram("sendPhoto", {
        chat_id: chatId,
        photo: mediaUrl,
        caption: "🎨 " + html(campaign.name || "Campaign preview"),
        parse_mode: "HTML",
      }).catch((error) => console.warn("Telegram campaign preview image could not be sent:", error));
    }
    const lines = [
      "🎨 <b>" + html(campaign.name || "Untitled campaign") + "</b>",
      "Status: " + html(campaign.status),
      "Platform: " + html(campaign.platform || "Facebook"),
      campaign.language ? "Language: " + html(campaign.language) : "",
      campaign.objective ? "\n<b>Objective</b>\n" + html(campaign.objective) : "",
      caption ? "\n<b>Caption</b>\n" + html(caption.slice(0, 2100)) : "\n<i>Caption not added yet.</i>",
      hashtags ? "\n" + html(hashtags.slice(0, 350)) : "",
      designUrl ? "\n\n<a href=\"" + html(designUrl) + "\">Open editable Canva design</a>" : "\n\n<i>Canva design link not available.</i>",
    ].filter(Boolean);
    await send(chatId, lines.join("\n"), {
      inline_keyboard: [
        [{ text: "🖼 Upload image", callback_data: "campaign:image:" + campaign.id }],
        [
          { text: "✅ Approve", callback_data: "campaign:approve:" + campaign.id },
          { text: "❌ Reject", callback_data: "campaign:reject:" + campaign.id },
        ],
      ],
    });
  }
}
async function processCampaignDecision(query: Record<string, any>) {
  const callbackId = String(query.id || "");
  const data = String(query.data || "");
  const match = data.match(/^campaign:(approve|reject|image):([0-9a-f-]{36})$/i);
  const chatId = String(query.message?.chat?.id || "");
  const telegramUserId = String(query.from?.id || "");
  if (!callbackId) return;
  if (!match || !chatId || query.message?.chat?.type !== "private") {
    await telegram("answerCallbackQuery", { callback_query_id: callbackId, text: "Invalid approval action.", show_alert: true });
    return;
  }
  const link = await linkedAdmin(telegramUserId, chatId);
  if (!link || link.admin_role !== "owner") {
    await telegram("answerCallbackQuery", { callback_query_id: callbackId, text: "Only the linked website owner can decide campaign approvals.", show_alert: true });
    return;
  }
  const decision = match[1].toLowerCase();
  const campaignId = match[2];
  if (decision === "image") {
    await telegram("answerCallbackQuery", { callback_query_id: callbackId, text: "Send the campaign image in this chat." });
    await requestCampaignImage(chatId, telegramUserId, link, campaignId);
    return;
  }
  const nextStatus = decision === "approve" ? "approved" : "rejected";
  const now = new Date().toISOString();
  const { data: updated, error } = await admin.from("campaign_workflows")
    .update({
      status: nextStatus,
      telegram_decision: decision,
      telegram_decision_at: now,
      telegram_decision_by: link.supabase_user_id,
      updated_at: now,
    })
    .eq("id", campaignId)
    .in("status", ["design_ready", "awaiting_chatgpt_approval"])
    .select("id,name")
    .maybeSingle();
  if (error) throw error;
  if (!updated) {
    await telegram("answerCallbackQuery", { callback_query_id: callbackId, text: "This campaign was already decided or is no longer awaiting approval.", show_alert: true });
    return;
  }
  await telegram("answerCallbackQuery", {
    callback_query_id: callbackId,
    text: decision === "approve" ? "Campaign approved in Telegram." : "Campaign rejected.",
  });
  const messageId = query.message?.message_id;
  if (messageId) {
    await telegram("editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    }).catch(() => null);
  }
  const label = decision === "approve"
    ? "✅ <b>Approved in Telegram.</b> This records your decision. Metricool scheduling is a separate next step."
    : "❌ <b>Campaign rejected.</b> It will not be sent for publishing.";
  await send(chatId, label + "\n\n<b>" + html(updated.name || "Campaign") + "</b>");
}

async function adminCampaigns(chatId: string) {
  const { data, error } = await admin.from("campaign_workflows")
    .select("name,status,platform,scheduled_at,published_at,updated_at")
    .order("updated_at", { ascending: false }).limit(8);
  if (error) throw error;
  const rows = (data || []).map((c: any, i: number) =>
    (i + 1) + ". <b>" + html(c.name || "Untitled campaign") + "</b>" +
    "\nStatus: " + html(c.status || "—") + " · Platform: " + html(c.platform || "—") +
    (c.scheduled_at ? "\nScheduled: " + html(new Date(c.scheduled_at).toLocaleString()) : "") +
    (c.published_at ? "\nPublished: " + html(new Date(c.published_at).toLocaleString()) : "")
  );
  await send(chatId, "<b>Recent content campaigns</b>\n\n" + (rows.join("\n\n") || "No campaign records found.") +
    "\n\nCampaign workspace: " + SITE_URL + "/center-workspace/");
}
async function adminReaders(chatId: string) {
  const [sessions, downloads] = await Promise.all([
    admin.from("library_reading_sessions").select("reader_id,active_seconds,started_at"),
    admin.from("library_download_events").select("id", { count: "exact", head: true }),
  ]);
  if (sessions.error) throw sessions.error;
  if (downloads.error) throw downloads.error;
  const rows = sessions.data || [];
  const readers = new Set(rows.map((r: any) => r.reader_id).filter(Boolean)).size;
  const seconds = rows.reduce((sum: number, r: any) => sum + (Number(r.active_seconds) || 0), 0);
  await send(chatId, "<b>Library engagement</b>\n\n" +
    "Reading sessions: <b>" + rows.length + "</b>\n" +
    "Distinct reader accounts: <b>" + readers + "</b>\n" +
    "Recorded active reading: <b>" + Math.round(seconds / 60) + " minutes</b>\n" +
    "Downloads: <b>" + (downloads.count ?? "—") + "</b>\n\n" +
    "These are aggregate usage figures; no reader names or private reading details are sent to Telegram.\n" +
    SITE_URL + "/library/admin/");
}
async function adminActivity(chatId: string) {
  const { data, error } = await admin.from("admin_activity_logs")
    .select("actor_email,action,target_type,target_label,created_at")
    .order("created_at", { ascending: false }).limit(8);
  if (error) throw error;
  const rows = (data || []).map((a: any, i: number) =>
    (i + 1) + ". <b>" + html(a.action) + "</b>" +
    "\nBy: " + html(a.actor_email || "Administrator") +
    (a.target_label ? "\nItem: " + html(a.target_label) : "") +
    "\n" + html(a.created_at ? new Date(a.created_at).toLocaleString() : "—")
  );
  await send(chatId, "<b>Recent administrator activity</b>\n\n" + (rows.join("\n\n") || "No activity recorded."));
}
async function processMessage(message: Record<string, any>) {
  const chat = message.chat || {};
  if (chat.type !== "private") return;
  const chatId = String(chat.id || "");
  const from = message.from || {};
  const telegramUserId = String(from.id || "");
  const text = String(message.text || "").trim();
  if (!chatId || !telegramUserId) return;
  const link = await linkedAdmin(telegramUserId, chatId);
  if (message.photo || message.document) {
    if (link && await receiveCampaignImage(message, link)) return;
    return;
  }
  if (!text) return;
  const command = text.split(/\s+/)[0].split("@")[0].toLowerCase();
  const args = text.split(/\s+/).slice(1);

  if (command === "/link") {
    if (!args[0]) {
      await send(chatId, "Send the one-time code from your signed-in website dashboard like this:\n/link YOUR_CODE");
      return;
    }
    await handleLink(chatId, from, args[0]);
    return;
  }
  if (command === "/start" || command === "/help") {
    await send(chatId,
      "👋 <b>Welcome to Youth of Tayitu!</b>\n\n" +
      "ወጣቶችን በእውቀት፣ በክህሎትና በእድል እናበረታታለን።\n\n" +
      "<b>Public services</b>\n/posts — latest website posts\n/facebook — latest Facebook Page posts\n/library — online library\n/services — youth services\n/contact — contact the center\n\n" +
      "<b>Administrators</b>\n/link CODE — securely connect your approved admin account\n/admin — admin tools (after linking)",
      { inline_keyboard: [[
        { text: "Website", url: SITE_URL },
        { text: "Online Library", url: SITE_URL + "/library/" },
      ], [{ text: "Latest Posts", url: SITE_URL + "/posts/" }]] }
    );
    return;
  }
  if (command === "/posts") { await publicPosts(chatId, args.join(" ")); return; }
  if (command === "/facebook") { await facebookPosts(chatId); return; }
  if (command === "/categories") { await publicCategories(chatId); return; }
  if (command === "/library") {
    await send(chatId, "📚 <b>Youth of Tayitu Online Library</b>\nBrowse and read available books. Guest reading is supported on the website, so visitors can start without providing an email or phone number.\n\n" + SITE_URL + "/library/");
    return;
  }
  if (command === "/services") {
    await send(chatId, "Explore Youth of Tayitu youth development services, opportunities and center information:\n" + SITE_URL + "/");
    return;
  }
  if (command === "/contact") {
    await send(chatId, "📍 <b>Youth of Tayitu</b>\nArada Woreda 1 Youth Center, Tewodros Square, Addis Ababa, Ethiopia\nEmail: <a href=\"mailto:aradaw01youthcenter@gmail.com\">aradaw01youthcenter@gmail.com</a>\nWebsite: " + SITE_URL);
    return;
  }

  if (command === "/campaignimage") {
    if (!link) {
      await send(chatId, "This command is for linked administrators.");
      return;
    }
    await requestCampaignImage(chatId, telegramUserId, link, args[0] || "latest");
    return;
  }
  if (["/admin", "/overview", "/recent", "/libraryadmin", "/drafts", "/campaigns", "/readers", "/activity", "/importfb", "/approvals"].includes(command)) {
    if (!link) {
      await send(chatId, "This command is for approved administrators. Sign in to the website dashboard and link your Telegram account using a one-time code.");
      return;
    }
    if (command === "/importfb") { await importFacebookDraft(chatId, args[0] || ""); return; }
    if (command === "/approvals") { await campaignApprovals(chatId, link); return; }
    if (command === "/overview") { await adminOverview(chatId); return; }
    if (command === "/recent") { await adminRecent(chatId); return; }
    if (command === "/drafts") { await adminDrafts(chatId); return; }
    if (command === "/campaigns") { await adminCampaigns(chatId); return; }
    if (command === "/readers") { await adminReaders(chatId); return; }
    if (command === "/activity") { if (link.admin_role !== "owner") { await send(chatId, "This report is available to the website owner only."); return; } await adminActivity(chatId); return; }
    if (command === "/libraryadmin") {
      await send(chatId, "Open the Library Admin workspace: " + SITE_URL + "/library/admin/");
      return;
    }
    await send(chatId,
      "🔐 <b>Administrator menu</b>\n\n/overview — website and library summary\n/recent — recently updated posts\n/drafts — draft post queue\n/campaigns — recent campaign status\n/approvals — review campaign designs and decide here\n/campaignimage latest — attach an image to the latest campaign\n/readers — aggregate library engagement\n/activity — owner-only admin activity\n/importfb 1 — save a recent Facebook post as an unpublished draft\n/libraryadmin — open Library Admin\n\nFull website control center: " + SITE_URL + "/center-workspace/"
    );
    return;
  }
  await send(chatId, "I didn't recognize that command. Send /help to see the available services.");
}
async function handleWebhook(req: Request) {
  if (!WEBHOOK_SECRET || !safeEqual(req.headers.get("x-telegram-bot-api-secret-token") || "", WEBHOOK_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const update = await req.json().catch(() => null);
  if (!update || !Number.isSafeInteger(update.update_id)) return new Response("Bad Request", { status: 400 });
  const updateId = update.update_id;
  const { error: insertError } = await admin.from("telegram_bot_updates").insert({
    update_id: updateId, status: "processing", attempts: 1,
  });
  if (insertError && insertError.code !== "23505") return new Response("Could not record update", { status: 500 });
  if (insertError?.code === "23505") {
    const { data: prior } = await admin.from("telegram_bot_updates").select("status,attempts")
      .eq("update_id", updateId).maybeSingle();
    if (prior?.status === "done" || prior?.status === "processing") return new Response("ok");
    await admin.from("telegram_bot_updates").update({
      status: "processing", attempts: (prior?.attempts || 1) + 1,
    }).eq("update_id", updateId);
  }
  try {
    if (update.message) await processMessage(update.message);
    if (update.callback_query) await processCampaignDecision(update.callback_query);
    await admin.from("telegram_bot_updates").update({
      status: "done", processed_at: new Date().toISOString(),
    }).eq("update_id", updateId);
    return new Response("ok");
  } catch (error) {
    console.error("Telegram update processing failed:", error);
    await admin.from("telegram_bot_updates").update({ status: "failed" }).eq("update_id", updateId);
    return new Response("Temporary processing failure", { status: 500 });
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (!PROJECT_URL || !SERVICE_KEY) return json({ error: "Telegram bot backend is not configured." }, 500, origin);
  try {
    const body = await req.clone().json().catch(() => ({}));
    if (body?.action === "create_link_code") return await createLinkCode(req, origin);
    if (body?.action === "configure_webhook" || body?.action === "bot_status") {
      return await ownerAction(req, String(body.action), origin);
    }
    return await handleWebhook(req);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Telegram bot request failed.";
    const status = /sign in|session|administrator access/i.test(message) ? 401 : 500;
    return json({ error: message }, status, origin);
  }
});
