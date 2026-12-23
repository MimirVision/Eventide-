import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, request } from "node:http";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";
import { lookup } from "node:dns";
import { request as request$1 } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
// server/gateway.ts
var APPLE = "https://caldav.icloud.com";
var METHODS = /* @__PURE__ */ new Set([
	"PROPFIND",
	"REPORT",
	"GET",
	"PUT",
	"DELETE"
]);
var YEAR = 3456e4;
var MAX_BODY = 2e6;
var MAX_FEED = 12e6;
/** How long one question to the calendar server may take, and all of them together. The app itself waits 40 seconds: it should hear why, not give up first. */
var TIMEOUT = 25e3;
var WHOLE = 34e3;
var Problem = class extends Error {
	status;
	code;
	constructor(status, code, message) {
		super(message);
		this.status = status;
		this.code = code;
	}
};
var json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
	status,
	headers: {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
		...headers
	}
});
var enc = new TextEncoder();
var AAD = enc.encode("eventide-session-1");
var b64 = (b) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function keyOf(env) {
	const secret = env.SESSION_SECRET ?? "";
	if (secret.length < 24) throw new Problem(500, "setup", "The server has no SESSION_SECRET, or it is shorter than 24 characters.");
	return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc.encode(secret)), "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(s, env) {
	const iv = crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(12));
	const ct = new Uint8Array(await crypto.subtle.encrypt({
		name: "AES-GCM",
		iv,
		additionalData: AAD
	}, await keyOf(env), enc.encode(JSON.stringify(s))));
	const all = new Uint8Array(12 + ct.length);
	all.set(iv);
	all.set(ct, 12);
	return b64(all);
}
async function unseal(token, env) {
	const key = await keyOf(env);
	try {
		const all = unb64(token);
		const pt = await crypto.subtle.decrypt({
			name: "AES-GCM",
			iv: all.slice(0, 12),
			additionalData: AAD
		}, key, all.slice(12));
		const s = JSON.parse(new TextDecoder().decode(pt));
		return Date.now() - s.t < YEAR * 1e3 ? s : null;
	} catch {
		return null;
	}
}
/** The __Host- prefix makes the browser refuse the cookie from any other site or over http. */
var cookieName = (secure) => secure ? "__Host-eventide" : "eventide";
var cookie = (secure, value, age) => `${cookieName(secure)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? "; Secure" : ""}`;
function readCookie(req, name) {
	for (const part of (req.headers.get("cookie") ?? "").split(";")) {
		const i = part.indexOf("=");
		if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
	}
	return "";
}
/** Where a request may go: Apple's own machines, or servers the owner of this installation listed. */
function allowed(u, env) {
	if (u.protocol === "https:" && u.port === "" && /(^|\.)icloud\.com(\.cn)?$/.test(u.hostname)) return true;
	return servers(env).includes(u.origin);
}
var servers = (env) => (env.CALDAV_SERVERS ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin);
var basic = (u, p) => "Basic " + btoa(Array.from(enc.encode(`${u}:${p}`), (x) => String.fromCharCode(x)).join(""));
var timed = (e) => e?.name === "TimeoutError";
function silent(at, late) {
	const who = /(^|\.)icloud\.com(\.cn)?$/.test(at.hostname) ? "Apple's calendar server" : "The calendar server";
	return new Problem(504, "upstream", late ? `${who} did not answer in time. Try again in a minute.` : `Your server could not reach ${who.replace(/^The/, "the")}. Try again in a minute.`);
}
/** Follows redirects by hand, so the password is never sent anywhere unexpected. `until` is when the app stops waiting. */
async function dav(url, auth, ask, env, until = Date.now() + WHOLE) {
	let at = url;
	let again = ask.method !== "PUT" && ask.method !== "DELETE";
	for (let hop = 0; hop < 5; hop++) {
		if (!allowed(at, env)) throw new Problem(502, "upstream", "The calendar server pointed somewhere unexpected.");
		const left = Math.min(TIMEOUT, until - Date.now());
		if (left <= 0) throw silent(at, true);
		let res;
		try {
			res = await fetch(at, {
				method: ask.method,
				headers: {
					"user-agent": "Eventide/1.0",
					accept: "*/*",
					...ask.headers,
					authorization: auth
				},
				body: ask.body,
				redirect: "manual",
				signal: AbortSignal.timeout(left)
			});
		} catch (e) {
			if (timed(e) || !again) throw silent(at, timed(e));
			again = false;
			hop--;
			continue;
		}
		if (res.status < 300 || res.status >= 400 || res.status === 304) return {
			res,
			url: at
		};
		const to = res.headers.get("location");
		await res.body?.cancel();
		if (!to || !URL.canParse(to, at)) throw new Problem(502, "upstream", "The calendar server pointed somewhere unexpected.");
		at = new URL(to, at);
	}
	throw new Problem(502, "upstream", "The calendar server kept redirecting.");
}
var XML = {
	"content-type": "application/xml; charset=utf-8",
	depth: "0"
};
var plain = (s) => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-f]+);/gi, (_, e) => ({
	lt: "<",
	gt: ">",
	quot: "\"",
	apos: "'",
	amp: "&"
})[e.toLowerCase()] ?? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
/** The address inside one property. Workers have no XML parser, and this is all that is needed here. */
function hrefIn(xml, prop) {
	const m = new RegExp(`<(?:[\\w.-]+:)?${prop}(?:\\s[^>]*)?>\\s*<(?:[\\w.-]+:)?href(?:\\s[^>]*)?>\\s*([^<]+?)\\s*</`, "i").exec(xml);
	return m ? plain(m[1]) : null;
}
async function ask(url, auth, prop, body, env, until) {
	const r = await dav(url, auth, {
		method: "PROPFIND",
		headers: XML,
		body
	}, env, until);
	if (r.res.status === 401) throw new Problem(401, "denied", "denied");
	if (r.res.status === 403) throw new Problem(403, "refused", "The calendar server refused this account.");
	if (r.res.status === 429 || r.res.status >= 500) throw new Problem(503, "busy", "The calendar server is busy. Wait a minute and try again.");
	const text = await r.res.text().catch((e) => {
		throw silent(r.url, timed(e));
	});
	return {
		href: r.res.status < 300 ? hrefIn(text, prop) : null,
		url: r.url,
		status: r.res.status
	};
}
/** Who is this, and on which of Apple's machines are the calendars? */
async function discover(start, auth, env) {
	const who = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:current-user-principal/></d:prop></d:propfind>";
	const where = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\"><d:prop><c:calendar-home-set/></d:prop></d:propfind>";
	const until = Date.now() + WHOLE;
	let me = await ask(start, auth, "current-user-principal", who, env, until);
	if (!me.href) me = await ask(new URL("/.well-known/caldav", start), auth, "current-user-principal", who, env, until);
	if (!me.href) throw new Problem(502, "upstream", `No calendar account was found at that address (${me.status}).`);
	const home = await ask(new URL(me.href, me.url), auth, "calendar-home-set", where, env, until);
	if (!home.href) throw new Problem(502, "upstream", `This account has no calendars that apps may read (${home.status}).`);
	const h = new URL(home.href, home.url);
	if (!allowed(h, env)) throw new Problem(502, "upstream", "The calendar server pointed somewhere unexpected.");
	return {
		o: h.origin,
		h: h.pathname.endsWith("/") ? h.pathname : `${h.pathname}/`
	};
}
/** Only this app's own pages may use the server: other sites cannot send this header without permission. */
function fromApp(req) {
	const site = req.headers.get("sec-fetch-site");
	const origin = req.headers.get("origin");
	const same = !origin || URL.canParse(origin) && new URL(origin).host === new URL(req.url).host;
	if (req.headers.get("x-eventide") !== "1" || site && site !== "same-origin" || !same) throw new Problem(403, "origin", "That request did not come from the app.");
}
async function limited(req, max) {
	if (Number(req.headers.get("content-length") ?? 0) > max) throw new Problem(413, "large", "That is too large to send.");
	const text = await req.text();
	if (text.length > max) throw new Problem(413, "large", "That is too large to send.");
	return text;
}
async function fields(req) {
	try {
		const v = JSON.parse(await limited(req, 2e4));
		if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter((e) => typeof e[1] === "string"));
	} catch (e) {
		if (e instanceof Problem) throw e;
	}
	throw new Problem(400, "form", "That request could not be read.");
}
/** The accounts this installation is for. None: whoever has one. */
var listed = (env) => (env.ALLOWED_USERS ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
async function login(req, env, secure) {
	await keyOf(env);
	const f = await fields(req);
	const user = (f.user ?? "").trim();
	let password = (f.password ?? "").trim();
	if (!user || !password || user.length > 200 || password.length > 200 || /[\r\n:]/.test(user)) throw new Problem(400, "form", "Fill in both the email address and the password.");
	const only = listed(env);
	if (only.length && !only.includes(user.toLowerCase())) throw new Problem(403, "user", "This installation only accepts the accounts its owner listed.");
	const start = f.server && f.server !== APPLE ? URL.canParse(f.server) ? new URL(f.server) : null : new URL(`${APPLE}/`);
	if (!start || !allowed(start, env)) throw new Problem(400, "server", "That calendar server is not allowed here.");
	const apple = /icloud\.com/.test(start.hostname);
	if (apple && /^[a-z]{16}$/i.test(password.replace(/[\s-]/g, ""))) password = password.replace(/[\s-]/g, "").toLowerCase().replace(/(.{4})(?=.)/g, "$1-");
	let found;
	try {
		found = await discover(start, basic(user, password), env);
	} catch (e) {
		if (e instanceof Problem && e.code === "denied") throw new Problem(401, "denied", !apple ? "The name or password was not accepted." : /^([a-z]{4}-){3}[a-z]{4}$/.test(password) ? "Apple did not accept that. Check the email address, or make a new app-specific password." : "Apple did not accept that. It has to be an app-specific password, which looks like xxxx-xxxx-xxxx-xxxx.");
		throw e;
	}
	const s = {
		u: user,
		p: password,
		...found,
		t: Date.now()
	};
	return json(200, {
		user,
		home: s.h
	}, { "set-cookie": cookie(secure, await seal(s, env), YEAR) });
}
async function passDav(req, s, env, secure) {
	const method = (req.headers.get("x-dav-method") ?? "").toUpperCase();
	if (!METHODS.has(method)) throw new Problem(405, "method", "That is not something this server passes on.");
	const path = req.headers.get("x-dav-path") ?? "";
	const inside = (p) => p.startsWith(s.h) && !/%5c|\\/i.test(p) && !p.replace(/%2f/gi, "/").replace(/%2e/gi, ".").split("/").some((x) => x === "." || x === "..");
	const u = URL.canParse(path, s.o) ? new URL(path, s.o) : null;
	if (!path.startsWith("/") || !u || u.origin !== s.o || !inside(u.pathname) || u.search || u.pathname === s.h && method !== "PROPFIND") throw new Problem(403, "path", "That address is outside your calendars.");
	if (method === "DELETE" && u.pathname.endsWith("/")) throw new Problem(403, "path", "Whole calendars cannot be deleted from here.");
	if (method === "GET" && u.pathname.endsWith("/")) throw new Problem(403, "path", "Only single events can be read this way.");
	const headers = {};
	for (const h of [
		"depth",
		"if-match",
		"if-none-match",
		"content-type"
	]) {
		const v = req.headers.get(h);
		if (v) headers[h] = v;
	}
	if (headers["content-type"] && !/^(application\/xml|text\/calendar)\b/i.test(headers["content-type"])) headers["content-type"] = method === "PUT" ? "text/calendar; charset=utf-8" : "application/xml; charset=utf-8";
	const body = method === "DELETE" || method === "GET" ? void 0 : await limited(req, MAX_BODY);
	const { res, url } = await dav(u, basic(s.u, s.p), {
		method,
		headers,
		body
	}, env);
	if (res.status === 401) {
		await res.body?.cancel();
		throw new Problem(401, "signin", "The calendar server no longer accepts this password.");
	}
	const out = new Headers({
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
		"content-type": res.headers.get("content-type") ?? "text/plain"
	});
	for (const h of [
		"etag",
		"location",
		"retry-after"
	]) {
		const v = res.headers.get(h);
		if (v) out.set(h, v);
	}
	const version = res.headers.get("etag");
	if (version) out.set("x-dav-etag", version);
	if (url.origin !== s.o && allowed(url, env)) out.append("set-cookie", cookie(secure, await seal({
		...s,
		o: url.origin,
		t: Date.now()
	}, env), YEAR));
	return new Response(res.status === 204 || res.status === 304 ? null : res.body, {
		status: res.status,
		headers: out
	});
}
/** Reads a public calendar link. Only for people who are signed in, and never inside the local network. */
async function feed(req, env) {
	const f = await fields(req);
	const raw = (f.url ?? "").trim().replace(/^webcals?:\/\//i, "https://");
	let at = URL.canParse(raw) ? new URL(raw) : null;
	if (!at || !publicHost(at)) throw new Problem(400, "link", "That is not a link this server can open. It should start with https:// or webcal://.");
	const headers = {
		"user-agent": "Eventide/1.0",
		accept: "text/calendar, text/plain;q=0.8, */*;q=0.5"
	};
	if (f.etag) headers["if-none-match"] = f.etag.replace(/[\r\n]/g, "");
	const get = env.fetchPublic ?? ((url, h) => fetch(url, {
		headers: h,
		redirect: "manual",
		signal: AbortSignal.timeout(TIMEOUT)
	}));
	for (let hop = 0; hop < 6; hop++) {
		let res;
		try {
			res = await get(at.href, headers);
		} catch {
			throw new Problem(502, "link", "That link did not answer.");
		}
		const to = res.status > 300 && res.status < 400 && res.status !== 304 ? res.headers.get("location") : null;
		if (to) {
			await res.body?.cancel();
			const next = URL.canParse(to, at) ? new URL(to, at) : null;
			if (!next || !publicHost(next)) throw new Problem(400, "link", "That link leads somewhere this server will not go.");
			at = next;
			continue;
		}
		if (res.status === 304) return new Response(null, {
			status: 304,
			headers: { "cache-control": "no-store" }
		});
		if (!res.ok) throw new Problem(502, "link", `That link answered with an error (${res.status}).`);
		const file = await capped(res, MAX_FEED);
		if (!/BEGIN:VCALENDAR/i.test(new TextDecoder().decode(file.subarray(0, 4e3)))) throw new Problem(415, "link", "There is no calendar at that link. If it is a web page, look for its .ics or \"subscribe\" link.");
		const written = /charset="?([\w-]{2,20})/i.exec(res.headers.get("content-type") ?? "")?.[1];
		const h = {
			"content-type": `text/calendar${written ? `; charset=${written}` : ""}`,
			"cache-control": "no-store",
			"x-content-type-options": "nosniff"
		};
		const tag = res.headers.get("etag");
		if (tag) h["x-feed-etag"] = tag;
		return new Response(file, { headers: h });
	}
	throw new Problem(502, "link", "That link kept redirecting.");
}
async function capped(res, max) {
	const reader = res.body?.getReader();
	const parts = [];
	let n = 0;
	while (reader) {
		const { done, value } = await reader.read();
		if (done) break;
		n += value.length;
		if (n > max) {
			await reader.cancel();
			throw new Problem(413, "link", "That calendar is too large.");
		}
		parts.push(value);
	}
	const out = new Uint8Array(n);
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}
/** Names that can only mean something inside a private network, and every numeric address, are refused. */
function publicHost(u) {
	if (u.protocol !== "https:" && u.protocol !== "http:" || u.username || u.password) return false;
	const h = u.hostname.toLowerCase().replace(/\.$/, "");
	if (h.startsWith("[") || /^[\d.]+$/.test(h) || !h.includes(".")) return false;
	return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid|example|onion)$/.test(h);
}
async function gateway(req, env) {
	const url = new URL(req.url);
	const secure = url.protocol === "https:";
	try {
		fromApp(req);
		const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
		if (!secure && !local && env.ALLOW_HTTP !== "1") throw new Problem(403, "insecure", "Open the app over https. Over plain http the password could be read on the network.");
		const route = `${req.method} ${url.pathname}`;
		if (route === "POST /api/login") return await login(req, env, secure);
		if (route === "POST /api/logout") return json(200, {}, { "set-cookie": cookie(secure, "", 0) });
		const token = readCookie(req, cookieName(secure));
		const s = token ? await unseal(token, env) : null;
		if (route === "GET /api/me") {
			if (!s) await keyOf(env);
			const open = !local && !listed(env).length;
			if (!s) return json(200, {
				user: null,
				servers: servers(env),
				open
			});
			const renew = Date.now() - s.t > 2592e6 ? { "set-cookie": cookie(secure, await seal({
				...s,
				t: Date.now()
			}, env), YEAR) } : {};
			return json(200, {
				user: s.u,
				home: s.h,
				server: servers(env).includes(s.o) ? s.o : void 0,
				servers: servers(env),
				open
			}, renew);
		}
		if (!s) throw new Problem(401, "signin", "Sign in again to keep syncing.");
		if (route === "POST /api/dav") return await passDav(req, s, env, secure);
		if (route === "POST /api/feed") return await feed(req, env);
		throw new Problem(404, "none", "There is nothing at this address.");
	} catch (e) {
		if (e instanceof Problem) return json(e.status, {
			error: e.code,
			message: e.message
		});
		return json(500, {
			error: "server",
			message: "Something went wrong on the server."
		});
	}
}
// server/headers.ts
/** Sent with every page. The app may talk to its own server to Open-Meteo for the weather, to Photon for addresses, and to nothing else. */
var SECURITY = {
	"content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com https://photon.komoot.io; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
	"referrer-policy": "no-referrer",
	"x-content-type-options": "nosniff",
	"x-frame-options": "DENY",
	"permissions-policy": "camera=(), microphone=(), payment=(), usb=(), geolocation=(self)",
	"strict-transport-security": "max-age=31536000"
};
// server/public.ts
/** Opens public calendar links from a computer at home, without ever reaching into the home itself. */
/** Addresses inside a home or office, and other places a public calendar cannot be. */
function isPrivate(ip) {
	const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i.exec(ip);
	if (v4) {
		const [a, b, c] = v4.slice(1).map(Number);
		return a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b < 128 || a === 169 && b === 254 || a === 172 && b >= 16 && b < 32 || a === 192 && b === 168 || a === 192 && b === 0 && (c === 0 || c === 2) || a === 198 && (b === 18 || b === 19 || b === 51) || a === 203 && b === 0 && c === 113;
	}
	return !/^[23][0-9a-f]{3}:/i.test(ip) || /^2001:(db8|0*):/i.test(ip) || /^2002:/i.test(ip);
}
/** The address is checked at the moment of connecting, so a name cannot change its meaning in between. */
function fetchPublic(url, headers) {
	const u = new URL(url);
	return new Promise((ok, no) => {
		const req = (u.protocol === "https:" ? request$1 : request)(u, {
			headers,
			timeout: 25e3,
			lookup: (name, opts, cb) => lookup(name, {
				...opts,
				all: true
			}, (err, list) => {
				if (err) return cb(err, "", 0);
				const found = list;
				const good = found.filter((x) => !isPrivate(x.address));
				if (!good.length || good.length !== found.length) return cb(/* @__PURE__ */ new Error("private address"), "", 0);
				if (opts.all) cb(null, good);
				else cb(null, good[0].address, good[0].family);
			})
		}, (res) => {
			const h = new Headers();
			for (const [k, v] of Object.entries(res.headers)) if (v !== void 0) h.set(k, Array.isArray(v) ? v.join(", ") : v);
			const empty = res.statusCode === 204 || res.statusCode === 304;
			ok(new Response(empty ? null : Readable.toWeb(res), {
				status: res.statusCode ?? 502,
				headers: h
			}));
		});
		if (isIP(u.hostname)) req.destroy(/* @__PURE__ */ new Error("numeric address"));
		req.on("timeout", () => req.destroy(/* @__PURE__ */ new Error("timeout")));
		req.on("error", no);
		req.end();
	});
}
// server/node.ts
/** Runs Eventide on any computer: serves the built app and the gateway. `npm start`, then open the address it prints. */
var here = dirname(fileURLToPath(import.meta.url));
var root = join(here, "..");
var files = join(root, "dist");
var port = Number(process.env.PORT ?? 8787);
var host = process.env.HOST ?? "127.0.0.1";
/** Without a secret of its own, the server makes one and keeps it next to the app. */
function secret() {
	if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
	const file = process.env.SECRET_FILE ?? join(root, ".data", "session-secret");
	if (!existsSync(file)) {
		mkdirSync(dirname(file), {
			recursive: true,
			mode: 448
		});
		writeFileSync(file, randomBytes(32).toString("base64url"), { mode: 384 });
	}
	return readFileSync(file, "utf8").trim();
}
var env = {
	SESSION_SECRET: secret(),
	ALLOWED_USERS: process.env.ALLOWED_USERS,
	CALDAV_SERVERS: process.env.CALDAV_SERVERS,
	ALLOW_HTTP: process.env.ALLOW_HTTP,
	fetchPublic
};
var TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".woff2": "font/woff2",
	".webmanifest": "application/manifest+json",
	".txt": "text/plain; charset=utf-8"
};
var packed = /* @__PURE__ */ new Map();
async function serve(path, req, res) {
	let name = "";
	try {
		name = decodeURIComponent(path);
	} catch {
		res.writeHead(404).end();
		return;
	}
	let file = normalize(join(files, name));
	if (file !== files && !file.startsWith(files + sep)) return void res.writeHead(404).end();
	let info = await stat(file).catch(() => null);
	if (!info?.isFile()) {
		if (extname(file)) return void res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
		file = join(files, "index.html");
		info = await stat(file).catch(() => null);
		if (!info) return void res.writeHead(500, { "content-type": "text/plain" }).end("The app has not been built yet. Run: npm run build");
	}
	const type = TYPES[extname(file)] ?? "application/octet-stream";
	let hit = packed.get(file);
	if (!hit || hit.at !== info.mtimeMs) {
		const raw = await readFile(file);
		const br = /text|javascript|json|svg|manifest/.test(type) ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : null;
		packed.set(file, hit = {
			at: info.mtimeMs,
			raw,
			br
		});
	}
	const br = hit.br && /\bbr\b/.test(String(req.headers["accept-encoding"] ?? ""));
	res.writeHead(200, {
		...SECURITY,
		"content-type": type,
		"cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
		vary: "accept-encoding",
		...br ? { "content-encoding": "br" } : {}
	});
	res.end(req.method === "HEAD" ? void 0 : br ? hit.br : hit.raw);
}
async function api(req, res) {
	const proto = String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0].trim() === "https" ? "https" : "http";
	const headers = new Headers();
	for (const [k, v] of Object.entries(req.headers)) if (v !== void 0) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
	const chunks = [];
	let size = 0;
	for await (const c of req) {
		size += c.length;
		if (size > 21e5) return void res.writeHead(413).end();
		chunks.push(c);
	}
	const body = req.method === "GET" || req.method === "HEAD" ? void 0 : Buffer.concat(chunks);
	const out = await gateway(new Request(new URL(req.url ?? "/", `${proto}://${req.headers.host ?? "localhost"}`), {
		method: req.method,
		headers,
		body
	}), env);
	const h = {};
	out.headers.forEach((v, k) => h[k] = v);
	const set = out.headers.getSetCookie();
	if (set.length) h["set-cookie"] = set;
	res.writeHead(out.status, h);
	if (out.body) for await (const part of out.body) res.write(part);
	res.end();
}
createServer((req, res) => {
	const path = (req.url ?? "/").split("?")[0];
	(path.startsWith("/api/") ? api(req, res) : req.method === "GET" || req.method === "HEAD" ? serve(path, req, res) : Promise.resolve(void res.writeHead(405).end())).catch(() => {
		if (!res.headersSent) res.writeHead(500);
		res.end();
	});
}).listen(port, host, () => {
	console.log(`\n  Eventide is running at http://${host === "0.0.0.0" ? "localhost" : host === "127.0.0.1" ? "localhost" : host}:${port}\n`);
});
export {};
