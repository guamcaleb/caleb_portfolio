/* Cloudflare Pages Function: POST /api/book
   The booking form posts here instead of straight to the email service.
   Every submission is checked before anything is forwarded to your inbox.

   Optional settings, in Cloudflare Pages > Settings > Environment variables:
     FORM_FORWARD_URL    The FormSubmit address to forward to. Use your private alias
                         (https://formsubmit.co/ajax/<random string>) so it is never in the code.
                         Defaults to the plain email address below.
     TURNSTILE_SECRET    Cloudflare Turnstile secret key. When set, a valid Turnstile token is required.
     ALLOWED_ORIGINS     Extra allowed origins, comma separated (for example a preview URL).
*/

const DEFAULT_FORWARD = "https://formsubmit.co/ajax/caleb@unifiedguam.com";
const ORIGINS = ["https://caleb-barretto.com", "https://www.caleb-barretto.com"];
const MIN_SECONDS = 8;          // a person cannot answer four questions and a form faster than this
const MAX_BODY = 20000;         // bytes
const AREAS = ["Brand message", "Customer journey", "Operations", "Numbers"];
const GOALS = ["Reduce churn", "Improve acquisitions"];
const MEMBERS = ["Not open yet", "Under 50", "50 to 100", "100 to 200", "200 to 400", "Over 400"];
const SQFT = ["", "Under 1,500 sq ft", "1,500 to 3,000 sq ft", "3,000 to 5,000 sq ft", "5,000 to 8,000 sq ft", "8,000 to 12,000 sq ft", "Over 12,000 sq ft", "Not sure"];
const ADS = ["", "Both Meta and Google", "Meta (Facebook and Instagram)", "Google", "Neither right now"];

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}
function clean(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}
function hasLink(v) { return /(https?:\/\/|www\.|\.[a-z]{2,}\/)/i.test(v); }

export async function onRequestPost({ request, env }) {
  // 1. Only our own pages may post here
  const allowed = ORIGINS.concat(String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean));
  const origin = request.headers.get("Origin") || "";
  if (!allowed.includes(origin)) return json({ success: false, error: "origin" }, 403);

  // 2. Must be JSON and a sane size
  if (!/application\/json/i.test(request.headers.get("Content-Type") || "")) return json({ success: false, error: "type" }, 415);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ success: false, error: "size" }, 413);
  let b;
  try { b = JSON.parse(raw); } catch (e) { return json({ success: false, error: "json" }, 400); }
  if (!b || typeof b !== "object" || Array.isArray(b)) return json({ success: false, error: "json" }, 400);

  // 3. Honeypot: bots fill hidden fields. Pretend it worked and drop it.
  if (clean(b.hp, 50)) return json({ success: true });

  // 4. Too fast to be a person
  const elapsed = Number(b.elapsed);
  if (!isFinite(elapsed) || elapsed < MIN_SECONDS * 1000) return json({ success: false, error: "fast" }, 400);

  // 5. Cloudflare Turnstile, when configured
  if (env.TURNSTILE_SECRET) {
    const token = clean(b.turnstile, 2100);
    if (!token) return json({ success: false, error: "captcha" }, 403);
    const form = new FormData();
    form.append("secret", env.TURNSTILE_SECRET);
    form.append("response", token);
    const ip = request.headers.get("CF-Connecting-IP");
    if (ip) form.append("remoteip", ip);
    let ok = false;
    try {
      const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
      const j = await r.json();
      ok = !!j.success;
    } catch (e) { ok = false; }
    if (!ok) return json({ success: false, error: "captcha" }, 403);
  }

  // 6. Strict validation. Only known fields get through, with known values.
  const name = clean(b.name, 100);
  const email = clean(b.email, 254);
  const phone = clean(b.phone, 30);
  const location = clean(b.location, 120);
  const software = clean(b.software, 300);
  const members = clean(b.members, 30);
  const sqft = clean(b.facility_sqft, 40);
  const price = clean(b.popular_membership_price, 40).replace(/[<>]/g, "");
  const start = AREAS.includes(b.start_here) ? b.start_here : "";
  const ads = clean(b.ads, 60);
  const goal = clean(b.goal, 40);
  const sentence = clean(b.brand_sentence, 240);
  const audit = ["brand", "journey", "ops", "metrics"].map(k => [k, clean(b["audit_" + k], 220)]);

  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ success: false, error: "invalid" }, 400);
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15 || !/^[0-9+()\-.\s]+$/.test(phone)) return json({ success: false, error: "invalid" }, 400);
  if (location.length < 2 || !MEMBERS.includes(members) || !GOALS.includes(goal)) return json({ success: false, error: "invalid" }, 400);
  if (!SQFT.includes(sqft) || !ADS.includes(ads)) return json({ success: false, error: "invalid" }, 400);
  // links in free text are the signature of spam
  if ([name, location, sentence, software, price].concat(audit.map(a => a[1])).some(hasLink)) return json({ success: false, error: "invalid" }, 400);

  // 7. Build the email ourselves. Nothing from the browser is passed through as a control field.
  const lines = [
    "Gym owner inquiry from caleb-barretto.com/book", "",
    "Name: " + name,
    "Email: " + email,
    "Contact number: " + phone,
    "Business location: " + location,
    "Software they use: " + (software || "Not answered"),
    "Members: " + members,
    "Facility size: " + (sqft || "Not answered"),
    "Most popular membership (per month): " + (price || "Not answered"),
    "Runs Meta or Google ads: " + (ads || "Not answered"),
    "Immediate goal: " + goal, "",
    "Audit"
  ];
  audit.forEach(a => lines.push("- " + a[0] + ": " + (a[1] || "Not answered")));
  if (start) lines.push("Told to start with: " + start);
  if (sentence) lines.push("", "Their message in one sentence: " + sentence);

  const subject = "Gym inquiry: " + name + " (" + location + ")";
  const out = {
    _subject: subject, _template: "table", _captcha: "false", _replyto: email,
    name: name, email: email, phone: phone, location: location, goal: goal, members: members,
    message: lines.join("\n")
  };

  // 8. Forward to the inbox
  try {
    const r = await fetch(env.FORM_FORWARD_URL || DEFAULT_FORWARD, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "Accept": "application/json",
        // the email service expects to see which website a form lives on
        "Origin": origin, "Referer": origin + "/book.html"
      },
      body: JSON.stringify(out)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false || j.success === "false") return json({ success: false, error: "forward" }, 502);
  } catch (e) {
    return json({ success: false, error: "forward" }, 502);
  }
  return json({ success: true });
}

export async function onRequest() {
  return new Response("Method not allowed", { status: 405, headers: { "Allow": "POST" } });
}
