import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const authorization = req.headers.get("Authorization");
    if (!url || !anonKey || !serviceKey || !authorization) {
      return new Response(JSON.stringify({ error: "Authentication is required" }), { status: 401, headers: corsHeaders });
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    const user = authData?.user;
    if (authError || !user) return new Response(JSON.stringify({ error: "Your session is invalid or expired" }), { status: 401, headers: corsHeaders });

    const { data: adminRow } = await userClient.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
    const isAdmin = !!adminRow;
    const body = await req.json();
    const bookId = String(body?.bookId || "");
    const mode = body?.mode === "download" ? "download" : "read";
    if (!/^[0-9a-f-]{36}$/i.test(bookId)) return new Response(JSON.stringify({ error: "Invalid book" }), { status: 400, headers: corsHeaders });

    const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: book, error: bookError } = await service.from("library_books")
      .select("id,title,file_path,format,status,allow_download")
      .eq("id", bookId).maybeSingle();
    if (bookError || !book || (book.status !== "published" && !isAdmin)) {
      return new Response(JSON.stringify({ error: "This book is not available" }), { status: 404, headers: corsHeaders });
    }
    if (mode === "download" && !isAdmin && !book.allow_download) {
      return new Response(JSON.stringify({ error: "Downloads are disabled for this book" }), { status: 403, headers: corsHeaders });
    }

    const { data: signed, error: signError } = await service.storage.from("library-files")
      .createSignedUrl(book.file_path, 3600, mode === "download" ? { download: true } : {});
    if (signError || !signed?.signedUrl) throw signError || new Error("Could not create a secure book link");

    if (mode === "download") {
      const { error: logError } = await service.from("library_download_events").insert({ reader_id: user.id, book_id: book.id });
      if (logError) console.error("Library download log failed", logError.message);
    }
    return new Response(JSON.stringify({ url: signed.signedUrl, expiresIn: 3600, format: book.format, title: book.title }), { status: 200, headers: corsHeaders });
  } catch (error) {
    console.error("Library file request failed", error);
    return new Response(JSON.stringify({ error: "Unable to open this book right now" }), { status: 500, headers: corsHeaders });
  }
});
