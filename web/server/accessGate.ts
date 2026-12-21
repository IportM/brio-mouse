import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

const lifetime = 12 * 60 * 60_000;
const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MouseBrainStudio - Sign in</title><style>
*{box-sizing:border-box}body{margin:0;background:#101515;color:#edf2f2;font:14px system-ui;min-height:100vh;display:grid;place-items:center;padding:24px}main{width:100%;max-width:360px}h1{font-size:24px}label{display:block;margin:24px 0 8px}input,button{width:100%;border:1px solid #48545a;border-radius:4px;padding:12px;font:inherit}input{background:#171d1f;color:#fff}button{margin-top:16px;background:#28505c;color:#fff;font-weight:600;cursor:pointer}input:focus-visible,button:focus-visible{outline:2px solid #58bad0;outline-offset:3px}p{color:#adbabc;line-height:1.5}
</style><main><h1>MouseBrainStudio</h1><p>Private testing access</p><!-- feedback --><form method="post" action="/auth/login"><label for="password">Access password</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="512" autofocus><button type="submit">Sign in</button></form></main></html>`;

export function createAccessGate(password: string | undefined, secure = false) {
  if (password === undefined) return null;
  if (password.length < 16 || password.length > 512) throw new Error("GAMEBRAIN_ACCESS_PASSWORD must contain 16 to 512 characters.");
  const cookieName = secure ? "__Host-gamebrain-access" : "gamebrain-access";
  const secureAttribute = secure ? "; Secure" : "";
  const salt = randomBytes(32), expected = scryptSync(password, salt, 32);
  const sessions = new Map<string, number>();
  // The listener is loopback-only. Do not trust caller-supplied proxy/IP headers.
  let windowStart = Date.now(), attempts = 0, pending = 0;
  const tokenFor = (req: IncomingMessage) => {
    const matches = (req.headers.cookie ?? "").split(";").map((v) => v.trim()).filter((v) => v.startsWith(`${cookieName}=`));
    return matches.length === 1 ? matches[0].slice(cookieName.length + 1) : "";
  };
  return async (req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> => {
    const now = Date.now();
    for (const [token, expiry] of sessions) if (expiry <= now) sessions.delete(token);
    const token = tokenFor(req), authenticated = (sessions.get(token) ?? 0) > now;
    const reply = (status: number, text: string) => {
      res.statusCode = status; res.setHeader("Content-Type", "text/plain; charset=utf-8"); res.end(text);
    };
    const incorrect = () => {
      res.statusCode = 401; res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(page.replace("<!-- feedback -->", '<p role="alert">Incorrect password. Try again.</p>'));
    };
    const redirect = (location: string) => { res.statusCode = 303; res.setHeader("Location", location); res.end(); };
    if (path === "/auth/logout" && req.method === "POST") {
      sessions.delete(token);
      res.setHeader("Set-Cookie", `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureAttribute}`);
      redirect("/auth/login"); return true;
    }
    if (path === "/auth/login") {
      if (req.method === "GET" || req.method === "HEAD") {
        res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(req.method === "HEAD" ? undefined : page); return true;
      }
      if (req.method !== "POST") { reply(405, "Method not allowed."); return true; }
      if (now - windowStart >= 15 * 60_000) { windowStart = now; attempts = 0; }
      if (attempts >= 10 || pending >= 2 || sessions.size >= 1024) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil((windowStart + 15 * 60_000 - now) / 1000))));
        reply(429, "Too many sign-in attempts. Try again later."); return true;
      }
      attempts++; pending++;
      try {
        if (req.headers["content-type"] !== "application/x-www-form-urlencoded") { reply(415, "Unsupported form."); return true; }
        const body = await new Promise<string>((done, fail) => {
          let bytes = 0; const chunks: Buffer[] = [];
          const timer = setTimeout(() => { fail(new Error("Form timeout")); req.destroy(); }, 10_000);
          req.on("data", (chunk: Buffer) => { bytes += chunk.length; if (bytes > 4096) { fail(new Error("Form too large")); req.destroy(); } else chunks.push(chunk); });
          req.once("end", () => { clearTimeout(timer); done(Buffer.concat(chunks).toString("utf8")); });
          req.once("error", (error) => { clearTimeout(timer); fail(error); });
          req.once("close", () => clearTimeout(timer));
        });
        const fields = new URLSearchParams(body), values = fields.getAll("password");
        const candidate = values.length === 1 ? values[0] : "";
        if (!candidate || candidate.length > 512) { incorrect(); return true; }
        const actual = await new Promise<Buffer>((done, fail) => scrypt(candidate, salt, 32, (error, key) => error ? fail(error) : done(key)));
        if (!timingSafeEqual(expected, actual)) { incorrect(); return true; }
        sessions.delete(token);
        const fresh = randomBytes(32).toString("hex"); sessions.set(fresh, Date.now() + lifetime);
        res.setHeader("Set-Cookie", `${cookieName}=${fresh}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${lifetime / 1000}${secureAttribute}`);
        redirect("/");
      } catch { if (!res.destroyed && !res.headersSent) reply(400, "Sign-in request failed."); }
      finally { pending--; }
      return true;
    }
    if (authenticated) return false;
    if (path === "/" || path === "/index.html") redirect("/auth/login");
    else reply(401, "Sign in to MouseBrainStudio first.");
    return true;
  };
}
