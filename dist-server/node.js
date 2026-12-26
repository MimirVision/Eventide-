import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";
import { lookup } from "node:dns";
import { request as request$1 } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
// src/core/bag.ts
var isDict = (x) => !!x && typeof x === "object" && !Array.isArray(x);
/** Written the same way whatever order it was put together in. */
var said = (x) => JSON.stringify(x, (_, v) => isDict(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v) ?? "";
// server/common.ts
var APPLE = "https://caldav.icloud.com";
var YEAR = 3456e4;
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
var enc$1 = new TextEncoder();
var b64 = (b) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
function secretOf(env) {
	const secret = env.SESSION_SECRET ?? "";
	if (secret.length < 24) throw new Problem(500, "setup", "The server has no SESSION_SECRET, or it is shorter than 24 characters.");
	return secret;
}
var keyOf$1 = async (env) => crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc$1.encode(secretOf(env))), "AES-GCM", false, ["encrypt", "decrypt"]);
/** `about` is part of the seal: what was sealed as one thing cannot be passed off as another. */
async function lock(data, about, env) {
	const iv = crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(12));
	const ct = new Uint8Array(await crypto.subtle.encrypt({
		name: "AES-GCM",
		iv,
		additionalData: enc$1.encode(about)
	}, await keyOf$1(env), data));
	const all = new Uint8Array(12 + ct.length);
	all.set(iv);
	all.set(ct, 12);
	return all;
}
/** Null when it was sealed with another secret, as something else, or not at all. */
async function unlock(all, about, env) {
	const key = await keyOf$1(env);
	try {
		return new Uint8Array(await crypto.subtle.decrypt({
			name: "AES-GCM",
			iv: all.slice(0, 12),
			additionalData: enc$1.encode(about)
		}, key, all.slice(12)));
	} catch {
		return null;
	}
}
/** What the cookie holds. */
var COOKIE = "eventide-session-1";
var seal = async (s, env) => b64(await lock(enc$1.encode(JSON.stringify(s)), COOKIE, env));
async function unseal(token, env) {
	secretOf(env);
	try {
		const pt = await unlock(unb64(token), COOKIE, env);
		const s = pt && JSON.parse(new TextDecoder().decode(pt));
		return s && Date.now() - s.t < 3456e7 ? s : null;
	} catch {
		return null;
	}
}
/** Where a request may go: Apple's own machines, or servers the owner of this installation listed. */
function allowed(u, env) {
	if (u.protocol === "https:" && u.port === "" && /(^|\.)icloud\.com(\.cn)?$/.test(u.hostname)) return true;
	return servers(env).includes(u.origin);
}
var origins = (list) => (list ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin);
var servers = (env) => origins(env.CALDAV_SERVERS);
var postOffices = (env) => origins(env.PUSH_SERVERS);
var basic = (u, p) => "Basic " + btoa(Array.from(enc$1.encode(`${u}:${p}`), (x) => String.fromCharCode(x)).join(""));
var timed = (e) => e?.name === "TimeoutError";
function silent(at, late) {
	const who = /(^|\.)icloud\.com(\.cn)?$/.test(at.hostname) ? "Apple's calendar server" : "The calendar server";
	return new Problem(504, "upstream", late ? `${who} did not answer in time. Try again in a minute.` : `Your server could not reach ${who.replace(/^The/, "the")}. Try again in a minute.`);
}
/** Follows redirects by hand, so the password is never sent anywhere unexpected. `until` is when the app stops waiting. `spend` hears of every request before it is made. */
async function dav(url, auth, ask, env, until = Date.now() + WHOLE, spend) {
	let at = url;
	let again = ask.method !== "PUT" && ask.method !== "DELETE";
	for (let hop = 0; hop < 5; hop++) {
		if (!allowed(at, env)) throw new Problem(502, "upstream", "The calendar server pointed somewhere unexpected.");
		const left = Math.min(TIMEOUT, until - Date.now());
		if (left <= 0) throw silent(at, true);
		spend?.();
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
/** Names that can only mean something inside a private network, and every numeric address, are refused. */
function publicHost(u) {
	if (u.protocol !== "https:" && u.protocol !== "http:" || u.username || u.password) return false;
	const h = u.hostname.toLowerCase().replace(/\.$/, "");
	if (h.startsWith("[") || /^[\d.]+$/.test(h) || !h.includes(".")) return false;
	return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid|example|onion)$/.test(h);
}
/** Reads a public calendar link, and never inside the local network. */
async function readLink(link, etag, env, spend) {
	const raw = link.trim().replace(/^webcals?:\/\//i, "https://");
	let at = URL.canParse(raw) ? new URL(raw) : null;
	if (!at || !publicHost(at)) throw new Problem(400, "link", "That is not a link this server can open. It should start with https:// or webcal://.");
	const headers = {
		"user-agent": "Eventide/1.0",
		accept: "text/calendar, text/plain;q=0.8, */*;q=0.5"
	};
	if (etag) headers["if-none-match"] = etag.replace(/[\r\n]/g, "");
	const get = env.fetchPublic ?? ((url, h) => fetch(url, {
		headers: h,
		redirect: "manual",
		signal: AbortSignal.timeout(25e3)
	}));
	for (let hop = 0; hop < 6; hop++) {
		spend?.();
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
		if (res.status === 304) return { file: null };
		if (!res.ok) throw new Problem(502, "link", `That link answered with an error (${res.status}).`);
		const file = await capped(res, MAX_FEED);
		if (!/BEGIN:VCALENDAR/i.test(new TextDecoder().decode(file.subarray(0, 4e3)))) throw new Problem(415, "link", "There is no calendar at that link. If it is a web page, look for its .ics or \"subscribe\" link.");
		return {
			file,
			charset: /charset="?([\w-]{2,20})/i.exec(res.headers.get("content-type") ?? "")?.[1],
			etag: res.headers.get("etag") ?? void 0
		};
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
// server/box.ts
/** A box of its own for each account. All that goes into one is packed small and sealed with SESSION_SECRET. Cloudflare and Node each have their own kind: worker.ts, boxes.ts. */
/** `about` says what it is: what was sealed as one thing cannot be passed off as another. */
async function pack(value, about, env) {
	const small = new Response(new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream("gzip")));
	return lock(new Uint8Array(await small.arrayBuffer()), about, env);
}
/** Null: it cannot be read, which means that the secret is another one. */
async function unpack(sealed, about, env) {
	const small = await unlock(sealed, about, env);
	return small && await new Response(new Blob([small]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}
// server/bag.ts
/**
* What goes along with an account from device to device: the choices made in the app, the links to other calendars, and the
* calendars that are only in Eventide. Everything is sealed with SESSION_SECRET.
*
* It knows nothing of what the things mean. Each has a version, and only who knows the latest one may change it: two devices that
* have changed the same thing work it out themselves (src/core/bag.ts, src/data/bag.ts). What was taken out leaves a note, so
* that every device hears of it.
*/
var DAY = 864e5;
/** Nobody has used it for so long: it is thrown away. The cookie does not last longer, either. */
var KEEP = 400 * DAY;
/** How much fits under one name at Cloudflare, with a little to spare. */
var PAGE = 19e5;
var ALL = 12e6;
/** So much in one answer. The rest comes when it is asked for. */
var ANSWER = 9e5;
/** A device that has not been here for so long is not named any more. */
var AWAY = 60 * DAY;
/** The page for everything that is no event. */
var FRONT = "things";
var newId = () => b64(crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(12)));
var there = (x) => !!x && x.v !== null;
/** The page a thing is on, or null for what nobody would call a thing. */
function pageOf(k) {
	if (typeof k !== "string" || k.length > 1200) return null;
	if (/^(?:set|link|cal):[\w-]{1,80}$/.test(k) || k === "born") return FRONT;
	return /^\/((?:own|file)-[\w-]{1,60})\/[^/]+$/.exec(k)?.[1] ?? null;
}
var Bag = class {
	box;
	env;
	clock;
	cover;
	pages = /* @__PURE__ */ new Map();
	turn = Promise.resolve();
	constructor(box, env, clock = Date.now) {
		this.box = box;
		this.env = env;
		this.clock = clock;
	}
	about = (key) => `eventide-bag-1 ${key}`;
	async open() {
		if (this.cover !== void 0) return this.cover;
		secretOf(this.env);
		const sealed = await this.box.get("cover");
		const c = sealed && await unpack(sealed, this.about("cover"), this.env);
		if (c === null) await this.box.empty();
		return this.cover = c ?? null;
	}
	async page(name) {
		let p = this.pages.get(name);
		if (!p) {
			const sealed = await this.box.get(`page.${name}`);
			p = new Map((sealed && await unpack(sealed, this.about(name), this.env) || []).map(({ k, ...x }) => [k, x]));
			this.pages.set(name, p);
		}
		return p;
	}
	/** One after the other, even if two devices ask at the same moment. `pass` is the mark of the password, `proven` that the calendar server has just accepted it. */
	answer(pass, proven, body) {
		const mine = this.turn.then(() => this.hear(pass, proven, body)).catch((e) => {
			this.cover = void 0;
			this.pages.clear();
			throw e;
		});
		this.turn = mine.catch(() => void 0);
		return mine;
	}
	/** Null: first somebody has to ask the calendar server whether the password is still good. */
	async hear(pass, proven, body) {
		const now = this.clock();
		let say;
		try {
			say = JSON.parse(body);
			if (!say || typeof say !== "object") throw 0;
		} catch {
			throw new Problem(400, "form", "That request could not be read.");
		}
		const was = await this.open();
		if (!proven && !(now - (was?.good[pass] ?? 0) < DAY)) return null;
		let c = was ?? {
			id: newId(),
			seq: 0,
			on: true,
			pages: {},
			sizes: {},
			good: {},
			used: 0
		};
		let write = !was || proven;
		if (proven) c.good = Object.fromEntries([...Object.entries(c.good).filter(([k]) => k !== pass), [pass, now]].slice(-20));
		if (typeof say.on === "boolean" && say.on !== c.on) {
			await this.box.empty();
			this.pages.clear();
			c = {
				...c,
				id: newId(),
				on: say.on,
				seq: 0,
				pages: {},
				sizes: {},
				used: 0,
				with: {}
			};
			write = true;
		}
		if (typeof say.bye === "string" && c.with?.[say.bye]) {
			delete c.with[say.bye];
			write = true;
		}
		const heard = {
			id: c.id,
			on: c.on,
			seq: c.seq,
			things: [],
			done: {},
			held: [],
			lost: []
		};
		const { me } = say;
		if (c.on && me && typeof me.n === "string" && /^[\w-]{8,60}$/.test(String(me.id))) {
			const n = me.n.slice(0, 40);
			const old = c.with?.[me.id];
			if (!old || old.n !== n || now - old.at > 6e4) {
				const all = Object.entries({
					...c.with,
					[me.id]: {
						n,
						at: now
					}
				}).filter(([, x]) => now - x.at < AWAY);
				c.with = Object.fromEntries(all.sort(([, a], [, b]) => b.at - a.at).slice(0, 20));
				write = true;
			}
			const { [me.id]: own, ...others } = c.with;
			heard.with = [{
				...own,
				me: true
			}, ...Object.values(others).sort((a, b) => b.at - a.at)];
		}
		const changed = /* @__PURE__ */ new Set();
		const gone = /* @__PURE__ */ new Set();
		if (c.on && say.id === c.id) {
			for (const x of Array.isArray(say.put) ? say.put : []) {
				const name = pageOf(x?.k);
				const v = x?.v ?? null;
				if (name === null || name !== FRONT && (v !== null && typeof v !== "string" || !there((await this.page(FRONT)).get(`cal:${name}`)))) {
					heard.lost.push(String(x?.k));
					continue;
				}
				const page = await this.page(name);
				const old = page.get(x.k);
				const t = Number(x.t) || now;
				const past = !!old?.by?.includes(t);
				if (old ? said(old.v) === said(v) : v === null) heard.done[x.k] = old?.rev ?? 0;
				else if (past || (there(old) || x.rev) && (old?.rev ?? 0) !== x.rev) heard.held.push({
					k: x.k,
					v: null,
					rev: 0,
					t: 0,
					...old
				});
				else {
					page.set(x.k, {
						v,
						rev: ++c.seq,
						t: Math.min(t, now),
						by: [...old?.by ?? [], t].slice(-4)
					});
					heard.done[x.k] = c.pages[name] = c.seq;
					changed.add(name);
					if (v !== null || !x.k.startsWith("cal:")) continue;
					const id = x.k.slice(4);
					delete c.pages[id];
					delete c.sizes[id];
					changed.delete(id);
					this.pages.delete(id);
					gone.add(id);
				}
			}
			for (const k of Array.isArray(say.get) ? say.get.slice(0, 500) : []) {
				const name = pageOf(k);
				const x = name && (await this.page(name)).get(k);
				if (x) heard.things.push({
					k,
					...x
				});
			}
		}
		if (c.on && typeof say.since === "number") {
			const from = say.id === c.id ? say.since : 0;
			const news = [];
			for (const [name, top] of Object.entries(c.pages)) if (top > from) {
				for (const [k, x] of await this.page(name)) if (x.rev > from) news.push({
					k,
					...x
				});
			}
			news.sort((a, b) => a.rev - b.rev);
			heard.seq = c.seq;
			let size = 0;
			for (const x of news) {
				size += said(x.v).length + x.k.length;
				if (size > ANSWER && heard.things.length) {
					Object.assign(heard, {
						more: true,
						seq: heard.things.at(-1).rev
					});
					break;
				}
				heard.things.push(x);
			}
		}
		const out = [];
		for (const name of changed) {
			const sealed = await pack([...await this.page(name)].map(([k, x]) => ({
				k,
				...x
			})), this.about(name), this.env);
			c.sizes[name] = sealed.length;
			if (sealed.length > PAGE || Object.values(c.sizes).reduce((a, b) => a + b, 0) > ALL) throw new Problem(413, "large", "That is too much to have on every device.");
			out.push([`page.${name}`, sealed]);
		}
		const rest = now - c.used > DAY;
		if (rest) c.used = now;
		if (write || rest || out.length) out.unshift(["cover", await pack(c, this.about("cover"), this.env)]);
		this.cover = c;
		for (const [key, sealed] of out) await this.box.put(key, sealed);
		for (const id of gone) if (!c.pages[id]) await this.box.drop(`page.${id}`);
		if (rest) await this.box.wake(now + KEEP);
		return heard;
	}
	/** Thrown away when nobody has asked for it any more. */
	async wake() {
		const c = await this.open().catch(() => void 0);
		if (c === void 0) return this.box.wake(this.clock() + DAY);
		if (c && this.clock() - c.used < KEEP) return this.box.wake(c.used + KEEP);
		this.cover = null;
		this.pages.clear();
		await this.box.empty();
	}
};
// node_modules/preact/dist/preact.mjs
var n$1;
var t$2;
var r$2;
var i$2;
var f$2;
var u$2;
var o$2;
var e$2;
var l$2;
var c$2;
var a$2;
var h$2 = Symbol.for("pv");
var p$1 = {};
var y$2 = [];
var v$2 = /^m(i|n|o|s|text|space)$/;
var w$3 = Array.isArray;
var d$1 = y$2.slice;
var _$2 = Object.assign;
function g$2(n) {
	n && n.parentNode && n.remove();
}
function k$2(n, t, r) {
	var i, f, u, o = {}, e = arguments.length;
	for (u in t) "key" == u ? i = t[u] : "ref" == u && "function" != typeof n ? f = t[u] : o[u] = t[u];
	return e > 2 && (o.children = e > 3 ? d$1.call(arguments, 2) : r), m$3(n, o, i, f, null);
}
function m$3(r, i, f, u, o) {
	var e = {
		type: r,
		props: i,
		key: f,
		ref: u,
		__k: null,
		__: null,
		__b: 0,
		__e: null,
		__c: null,
		constructor: h$2,
		__v: o || ++t$2,
		__i: -1,
		__u: 0
	};
	return !o && n$1.vnode && n$1.vnode(e), e;
}
function $(n) {
	return n.children;
}
function x$2(n, t) {
	this.props = n, this.context = t, this.__g = 0;
}
function S$3(n, t) {
	if (null != t) {
		for (var r; t < n.__k.length; t++) if ((r = n.__k[t]) && r.__e) return r.__e;
		if ("function" != typeof n.type || n.props.__P) return null;
	}
	return n.__ && S$3(n.__, n.__i + 1);
}
function C$3(t) {
	(8 & t.__g || (t.__g |= 8, i$2.push(t), u$2++)) && f$2 == n$1.debounceRendering || ((f$2 = n$1.debounceRendering) || queueMicrotask)(j$2);
}
function j$2() {
	try {
		for (var t, r, e, l, c, a, s, p = 1; i$2.length;) if (n$1.__k && n$1.__k(), i$2.length > p && i$2.sort(o$2), t = i$2.shift(), p = i$2.length, t && 8 & t.__g && (c = t.__P) && (l = (r = t.__v).__e, a = [], s = [], (e = _$2({ constructor: h$2 }, r)).__v = r.__v + 1, n$1.vnode && n$1.vnode(e), N(c, e, r, t.__n, c.namespaceURI, 32 & r.__u ? [l] : null, a, l || S$3(r), 32 & r.__u, s), e.__v = r.__v, e.__.__k[e.__i] = e, B$1(a, e, s), r.__ = r.__e = null, e.__e != l)) for (; (e = e.__) && e.__c && !e.props.__P;) e.__e = null, e.__k.some(function(n) {
			return n && (e.__e = n.__e);
		});
	} finally {
		(u$2 = i$2.length) && (f$2 || queueMicrotask)(j$2);
	}
}
function L(n, t, r, i, f, u, o, e, l, c, a) {
	var s, h, v, d, _, g, k, b = i.__k || y$2;
	for (w$3(t) || (t = [t]), l = H(r, t, b, l, g = t.length), s = 0; s < g; s++) null != (v = r.__k[s]) && (h = ~v.__i && b[v.__i] || p$1, v.__i = s, k = N(n, v, h, f, u, o, e, l, c, a), d = v.__e, (h.ref != v.ref || 8 & h.__u) && (h.ref && E(h.ref, null, v, h), v.ref && a.push(v.ref, v.__c || d, v)), _ = _ || d, !(4 & v.__u) || v.__v && l && l == h.__e && "function" == typeof v.type ? "function" == typeof v.type && void 0 !== k ? l = k : d && (l = d.nextSibling) : l = I(v, l, n, !h.__v), h.__ && (h.__ = h.__e = null), v.__u &= -21);
	return r.__e = _, l;
}
function H(n, t, r, i, f) {
	var u, o, e, l, c, a, s, p, y, v = r.length, d = v, _ = 0, g = 0, k = n.__k = Array(f);
	for (u = 0; u < f; u++) null != (o = t[u]) && "boolean" != typeof o && "function" != typeof o ? ("object" != typeof o || o.constructor === String ? o = k[u] = m$3(null, o) : w$3(o) ? o = k[u] = m$3($, { children: o }) : o.constructor === h$2 && o.__b ? o = k[u] = m$3(o.type, o.props, o.key, o.ref, o.__v) : k[u] = o, l = u + _, o.__ = n, o.__b = n.__b + 1, e = null, ~(c = o.__i = A$3(o, r, l, d)) && (d--, (e = r[c]) && (e.__u |= 2)), e && e.__v ? (o.__u |= 16, c == l - 1 ? _-- : c == l + 1 ? _++ : c != l && (c > l ? _-- : _++, g = 1)) : (~c || (f > v ? _-- : f < v && _++), "function" != typeof o.type && (o.__u |= 4))) : k[u] = null;
	if (g) {
		for (a = [], s = [], u = 0; u < f; u++) if ((o = k[u]) && 16 & o.__u) {
			for (_ = 0, p = a.length; _ < p;) a[y = _ + p >> 1] < o.__i ? _ = y + 1 : p = y;
			a[_] = o.__i, s[u] = _ + 1;
		}
		for (_ = a.length; u--;) s[u] && (s[u] == _ ? _-- : k[u].__u |= 4);
	}
	if (d) for (u = 0; u < v; u++) !(e = r[u]) || 2 & e.__u || (e.__e == i && (i = S$3(e)), F$1(e, e));
	return i;
}
function I(n, t, r, i) {
	var f, u, o, e, l;
	if ("function" == typeof n.type) {
		if (n.props.__P) return t;
		if (f = n.__k) for (u = 0; u < f.length; u++) (o = f[u]) && (o.__ = n, t = I(o, t, r, !1));
		return t;
	}
	for (t && !t.parentNode && (t = S$3(n)) && !t.parentNode && (t = null), e = n.__e, l = t; l && 8 == l.nodeType;) l = l.nextSibling;
	for (e != l && (!i && r.moveBefore && e.parentNode ? r.moveBefore(e, t) : r.insertBefore(e, t || null)), t = e; (t = t && t.nextSibling) && 8 == t.nodeType && !t.data.startsWith("$s"););
	return t;
}
function A$3(n, t, r, i) {
	var f, u = n.key, o = n.type, e = t[r], l = e && !(2 & e.__u);
	if (null === e && null == u || l && u == e.key && o == e.type) return r;
	if (i > (l ? 1 : 0)) {
		for (f = r - 1; f >= 0; f--) if ((e = t[f]) && !(2 & e.__u) && u == e.key && o == e.type) return f;
		for (f = r + 1; f < t.length; f++) if ((e = t[f]) && !(2 & e.__u) && u == e.key && o == e.type) return f;
	}
	return -1;
}
function O$2(n, t, r) {
	r ??= "", "-" == t[0] ? n.setProperty(t, r) : n[t] = r;
}
function P$1(n, t, r, i, f) {
	var u, o;
	if ("style" == t) if ("string" == typeof r) n.style.cssText = r;
	else {
		if ("string" == typeof i && (n.style.cssText = i = ""), i) for (t in i) r && t in r || O$2(n.style, t);
		if (r) for (t in r) i && r[t] === i[t] || O$2(n.style, t, r[t]);
	}
	else if ("o" == t[0] && "n" == t[1]) "function" != typeof r && (r = null), (n.__e || (n.__e = {}))[t] = r, r && "function" == typeof i || (o = a$2[t] || (a$2[t] = T(t)), (n.__a || (n.__a = {}))[t] = c$2, u = t != (t = t.replace(l$2, "$1")), (t = t.slice(2))[0] < "a" && (t = t.toLowerCase()), r ? n.addEventListener(t, o, u) : n.removeEventListener(t, o, u));
	else {
		if ("http://www.w3.org/2000/svg" == f) t = t.replace(/xlink(H|:h)/, "h").replace(/sName$/, "s");
		else if ("width" != t && "height" != t && "href" != t && "list" != t && "form" != t && "tabIndex" != t && "download" != t && "rowSpan" != t && "colSpan" != t && "role" != t && "popover" != t && t in n) try {
			n[t] = null == r ? "" : r;
			return;
		} catch (n) {}
		if ("function" == typeof r) return;
		null == r || !1 === r && "-" != t[4] ? n.removeAttribute(t) : n.setAttribute(t, "popover" == t && 1 == r ? "" : r);
	}
}
function T(t) {
	return function(r) {
		var i = this.__e;
		if (i) {
			if (i = i[t], null == r[e$2]) r[e$2] = c$2++;
			else if (r[e$2] < this.__a[t]) return;
			return i(n$1.event ? n$1.event(r) : r);
		}
	};
}
function N(t, r, i, f, u, o, e, l, c, a) {
	var s, p, v, w, d, k, b, m, M, C, j, H, I, q, A, O, P, T, N = r.type;
	if (r.constructor !== h$2) return null;
	128 & i.__u && (c = 32 & i.__u, s = i.__c.__z) && (r.__u |= c, p = o = [], 8 == s.nodeType ? l = V$1(s, o) : o.push(s), l = o[0] || l), (s = n$1.__b) && s(r);
	n: if ("function" == typeof N) {
		v = e.length;
		try {
			if (m = r.props, M = (s = N.prototype) && s.render, C = (s = N.contextType) && f[s.__c], j = s ? C ? C.props.value : s.__ : f, (w = i.__c) ? (r.__c = w, 2 & w.__g && (w.__g |= 1)) : (M ? r.__c = w = new N(m, j) : (r.__c = w = new x$2(m, j), w.constructor = N, w.render = G), C && C.sub(w), w.state || (w.state = {}), w.__n = f, w.__g |= 8, w.__h = [], w.__k = []), M && (w.__s || (w.__s = w.state), N.getDerivedStateFromProps && (w.__s == w.state && (w.__s = _$2({}, w.__s)), _$2(w.__s, N.getDerivedStateFromProps(m, w.__s)))), d = w.props, k = w.state, w.__v = r, i.__c) {
				if (m !== d && M && !N.getDerivedStateFromProps && w.componentWillReceiveProps && w.componentWillReceiveProps(m, j), r.__v == i.__v && !(8 & w.__g) || !(4 & w.__g) && w.shouldComponentUpdate && !1 === w.shouldComponentUpdate(m, w.__s, j)) {
					r.__v != i.__v && (w.props = m, w.state = w.__s, w.__g &= -9), r.__e = i.__e, r.__k = i.__k, r.__k.some(function(n) {
						n && (n.__ = r);
					}), y$2.push.apply(w.__h, w.__k), w.__k = [], w.__h.length && e.push(w), l = S$3(i);
					break n;
				}
				w.componentWillUpdate && w.componentWillUpdate(m, w.__s, j), M && w.componentDidUpdate && w.__h.push(function() {
					w.componentDidUpdate(d, k, b);
				});
			} else M && !N.getDerivedStateFromProps && w.componentWillMount && w.componentWillMount(), M && w.componentDidMount && w.__h.push(w.componentDidMount);
			w.context = j, w.props = m, w.__P = t, w.__g &= -5, H = n$1.__r, I = M ? 1 : 25;
			do
				w.__g &= -9, H && H(r), s = w.render(w.props, w.state = w.__s, w.context);
			while (8 & w.__g && --I);
			M && (y$2.push.apply(w.__h, w.__k), w.__k = []), w.state = w.__s, w.getChildContext && (f = _$2({}, f, w.getChildContext())), M && i.__c && w.getSnapshotBeforeUpdate && (b = w.getSnapshotBeforeUpdate(d, k)), q = s && s.type === $ && null == s.key ? s.props.children : s, m.__P && (s = l, u = (t = m.__P).namespaceURI, c = o = null, i.props && i.props.__P != t && (i.__k.some(function(n) {
				n && F$1(n, n);
			}), i.__k = null), l = i.__k && S$3(i, 0)), l = L(t, q, r, i, f, u, o, e, l, c, a), m.__P && (r.__e = null, l = s), r.__u &= -161, p && p.some(g$2), w.__h.length && e.push(w), 1 & w.__g && (w.__g &= -4);
		} catch (t) {
			if (e.length = v, r.__v = null, c || o) if (t && t.then) {
				if (r.__u |= 128 | c, o) {
					for (~(P = o.indexOf(l || void 0)) || (P = o.length); (T = o[P - 1]) && 8 == T.nodeType;) P--;
					for (; P < o.length; P++) if (T = o[P]) if (o[P] = null, A) {
						if (T == O) break;
					} else {
						if (8 != T.nodeType) break;
						T.data.startsWith("$s") && (O = V$1(A = T));
					}
				}
				if (!A) {
					for (; l && 8 == l.nodeType && l.nextSibling;) l = l.nextSibling;
					A = l;
				}
				(s = V$1(A = r.__c.__z || (r.__c.__z = A))) ? (r.__e = A, l = s) : r.__e = l, l = l && l.nextSibling;
			} else o && o.some(g$2);
			else r.__e = i.__e;
			r.__k || (r.__k = i.__k || []), r.__k.some(function(n) {
				n && (n.__ = r);
			}), t && t.then || z$1(r), (s = i.__c) && s.__v != r && ((r.__c = s).__v = r), n$1.__e(t, r, i);
		}
	} else l = r.__e = D$1(i.__e, r, i, f, u, o, e, c, a, t);
	return (s = n$1.diffed) && s(r), l;
}
function V$1(n, t) {
	if (n && 8 == n.nodeType && n.data.startsWith("$s")) for (var r = 1; n = n.nextSibling;) {
		if (8 == n.nodeType) {
			if (n.data.startsWith("$s")) r++;
			else if (n.data.startsWith("/$s") && !--r) return n;
		}
		t && t.push(n);
	}
}
function z$1(n) {
	n && (n.__c && (n.__c.__g |= 4), n.__k && n.__k.some(z$1));
}
function B$1(t, r, i) {
	for (var f = 0; f < i.length;) E(i[f++], i[f++], i[f++]);
	n$1.__c && n$1.__c(r, t), t.some(function(r) {
		try {
			t = r.__h, r.__h = [], t.some(function(n) {
				n.call(r);
			});
		} catch (t) {
			n$1.__e(t, r.__v);
		}
	});
}
function D$1(t, r, i, f, u, o, e, l, c, a) {
	var s, h, y, w, _, k, b, m, M = i.props || p$1, $ = r.props, x = r.type;
	if ("svg" == x ? u = "http://www.w3.org/2000/svg" : "math" == x ? u = "http://www.w3.org/1998/Math/MathML" : u || (u = "http://www.w3.org/1999/xhtml"), o) {
		for (s = 0; s < o.length; s++) if ((_ = o[s]) && (x ? _.localName == x : 3 == _.nodeType)) {
			t = _, o[s] = null;
			break;
		}
	}
	if (!t) {
		if (m = a.ownerDocument || document, !x) return m.createTextNode($);
		t = m.createElementNS(u, x, $.is ? $ : a), l && (n$1.__m && n$1.__m(r, o), l = !1), o = null;
	}
	if (x) {
		if (a = "template" == x && t.content || t, o = "textarea" == x && null != $.defaultValue ? null : o && d$1.call(a.childNodes), !l && o) for (M = {}, s = 0; s < t.attributes.length; s++) M[(_ = t.attributes[s]).name] = _.value;
		for (s in M) _ = M[s], "dangerouslySetInnerHTML" == s ? y = _ : "children" == s || s in $ || "value" == s && "defaultValue" in $ || "checked" == s && "defaultChecked" in $ || P$1(t, s, null, _, u);
		for (s in $) _ = $[s], "children" == s ? w = _ : "dangerouslySetInnerHTML" == s ? h = _ : "value" == s ? k = _ : "checked" == s ? b = _ : l && "function" != typeof _ || M[s] === _ || P$1(t, s, _, M[s], u);
		h ? (l || y && (h.__html == y.__html || h.__html == t.innerHTML) || (t.innerHTML = h.__html), r.__k = []) : (y && (t.textContent = ""), ("foreignObject" == x || "http://www.w3.org/1998/Math/MathML" == u && v$2.test(x)) && (u = "http://www.w3.org/1999/xhtml"), L(a, w, r, i, f, u, o, e, o ? o[0] : i.__k && S$3(i, 0), l, c), o && o.some(g$2)), l && "textarea" != x || (s = "value", "progress" == x && null == k ? t.removeAttribute(s) : null == k || k === t[s] && ("progress" != x || k) || P$1(t, s, k, M[s], u), s = "checked", null != b && b != t[s] && P$1(t, s, b, M[s], u));
	} else M === $ || l && t.data == $ || (t.data = $);
	return t;
}
function E(t, r, i, f) {
	try {
		"function" == typeof t ? r ? r.__x = t(r) || 1 : f && (f = f.__c || f.__e) && (r = f.__x) && (f.__x = null, "function" == typeof r ? r() : t(null)) : t.current = r;
	} catch (t) {
		n$1.__e(t, i);
	}
}
function F$1(t, r, i) {
	var f, u, o, e;
	if (n$1.unmount && n$1.unmount(t), !(f = t.ref) || f.current && f.current != t.__e || E(f, null, r, t), f = t.__c) {
		if (f.componentWillUnmount) try {
			f.componentWillUnmount();
		} catch (t) {
			n$1.__e(t, r);
		}
		f.__P = f.__n = null;
	}
	if (f = t.__k) for (e = 0; e < f.length; e++) f[e] && F$1(f[e], r, "function" != typeof t.type || i && !t.props.__P);
	i || ((f = t.__c) && (f = f.__z) && (u = V$1(f, o = [])) && (f == t.__e && o.some(g$2), g$2(u), g$2(f)), g$2(t.__e)), t.__e = t.__c = t.__ = null;
}
function G(n, t, r) {
	return this.constructor(n, r);
}
n$1 = { __e: function(n, t, r, i) {
	for (var f, o, e; t = t.__;) if ((f = t.__c) && (t = f.__v) && !(1 & f.__g)) {
		f.__g |= 4;
		try {
			if ((e = (o = f.constructor) && o.getDerivedStateFromError) && f.setState(o.getDerivedStateFromError(n)), f.componentDidCatch && (f.componentDidCatch(n, i || {}), e = 1), e && 8 & f.__g) return void (f.__g |= 2);
		} catch (t) {
			n = t;
		}
	}
	throw u$2 = 0, n;
} }, t$2 = 0, r$2 = function(n) {
	return null != n && n.constructor === h$2;
}, x$2.prototype.setState = function(n, t) {
	var r = this.__s;
	r && r != this.state || (r = this.__s = _$2({}, this.state)), "function" == typeof n && (n = n(_$2({}, r), this.props)), n && (_$2(r, n), this.__v && (t && this.__k.push(t), C$3(this)));
}, x$2.prototype.forceUpdate = function(n) {
	this.__v && (this.__g |= 4, n && this.__h.push(n), C$3(this));
}, x$2.prototype.render = $, i$2 = [], u$2 = 0, o$2 = function(n, t) {
	return n.__v.__b - t.__v.__b;
}, e$2 = Symbol(), l$2 = /(PointerCapture)$|Capture$/i, c$2 = 0, a$2 = {};
// node_modules/preact/hooks/dist/hooks.mjs
var t$1;
var r$1;
var u$1;
var o$1 = Object.is;
var i$1 = 0;
var f$1 = [];
var c$1 = [];
var e$1 = n$1;
var a$1 = e$1.__r;
var v$1 = e$1.diffed;
var l$1 = e$1.__c;
var h$1 = e$1.unmount;
function m$2(n) {
	var u = t$1++;
	e$1.__h && e$1.__h(r$1, u, i$1 || n), i$1 = 0;
	var o = r$1.__H || (r$1.__H = {
		__: [],
		__h: []
	});
	return o.__[u] || (o.__[u] = {});
}
function A$2(n, t) {
	var r = m$2(7);
	return C$2(r.__H, t) && (r.__ = n(), r.__H = t), r.__;
}
function x$1(n) {
	for (var t, r = [], u = function() {
		try {
			z(t);
		} catch (u) {
			n ? e$1.__e(u, { __: (t = t.__P) && t.__v }) : (t.__c = function() {
				throw u;
			}, r.push(t));
		}
	}; t = c$1.shift();) u();
	c$1 = r;
}
function O$1() {
	var n;
	do
		for (x$1(1); n = f$1.shift();) {
			var t = n.__H;
			if (n.__P && t) try {
				t.__h.some(z), t.__h.some(B), t.__h = [];
			} catch (r) {
				t.__h = [], e$1.__e(r, n.__v);
			}
		}
	while (c$1.length);
}
e$1.__k = x$1, e$1.__r = function(n) {
	a$1 && a$1(n);
	var u = n.__c, o = u.__H;
	o && (r$1 == u ? u.__h = [] : (o.__h.some(z), o.__h.some(B)), o.__h = [], o.__.some(function(n) {
		n.__N && (n.__ = n.__N), n.u = n.__N = void 0;
	})), r$1 = u, t$1 = 0;
}, e$1.diffed = function(n) {
	v$1 && v$1(n);
	var t = n.__c;
	t && t.__H && (t.__H.__h.length && k$1(f$1.push(t)), t.__H.__.some(function(n) {
		n.u && (n.__H = n.u);
	})), r$1 = null;
}, e$1.__c = function(n, t) {
	t.some(function(n) {
		try {
			n.__h.some(z), n.__h = n.__h.filter(function(n) {
				return !n.__ || B(n);
			});
		} catch (t) {
			n.__h = [function() {
				throw t;
			}];
		}
	}), l$1 && l$1(n, t);
}, e$1.unmount = function(n) {
	h$1 && h$1(n);
	var t, r, u = n.__c;
	u && u.__H && (u.__H.__.some(function(u) {
		try {
			if (u.__P && u.__c) {
				if (void 0 === r) {
					for (r = n.__; r && (!r.__c || !r.__c.__P);) r = r.__;
					r = r && r.__c;
				}
				u.__P = r, k$1(c$1.push(u));
			} else z(u);
		} catch (n) {
			t = n;
		}
	}), u.__H = void 0, t && e$1.__e(t, u.__v));
};
var P = "function" == typeof requestAnimationFrame;
function g$1(n) {
	var t = function() {
		clearTimeout(r), P && cancelAnimationFrame(u), setTimeout(n);
	}, r = setTimeout(t, 35), u = P && requestAnimationFrame(t);
}
function k$1(n) {
	1 != n && u$1 == e$1.requestAnimationFrame || ((u$1 = e$1.requestAnimationFrame) || g$1)(O$1);
}
function z(n) {
	var t = n.__c;
	"function" == typeof t && (n.__c = void 0, t());
}
function B(n) {
	n.__c = n.__();
}
function C$2(n, t) {
	return !n || n.length != t.length || t.some(function(t, r) {
		return !o$1(t, n[r]);
	});
}
// node_modules/@preact/signals-core/dist/signals-core.mjs
var i = Symbol.for("preact-signals");
function t() {
	if (h > 1) {
		h--;
		return;
	}
	let i, t = !1;
	(function() {
		let i = r;
		r = void 0;
		while (void 0 !== i) {
			const t = i.S;
			if (t.v === i.v) {
				for (let n = t.t; void 0 !== n; n = n.x) if (n.i === i.i) n.i = t.i;
			}
			i = i.o;
		}
	})();
	while (void 0 !== e) {
		let n = e;
		e = void 0;
		c++;
		while (void 0 !== n) {
			const o = n.u;
			n.u = void 0;
			n.f &= -3;
			if (!(8 & n.f) && w$2(n)) try {
				n.c();
			} catch (n) {
				if (!t) {
					i = n;
					t = !0;
				}
			}
			n = o;
		}
	}
	c = 0;
	h--;
	if (t) throw i;
}
function n(i) {
	if (h > 0) return i();
	l = ++u;
	h++;
	try {
		return i();
	} finally {
		t();
	}
}
var o;
var s;
var e;
function f(i) {
	const t = o, n = s;
	o = void 0;
	s = void 0;
	try {
		return i();
	} finally {
		o = t;
		s = n;
	}
}
var r;
var h = 0;
var c = 0;
var u = 0;
var l = 0;
var d = 0;
function v(i) {
	if (void 0 === o) return;
	let t = i.n;
	if (void 0 === t || t.t !== o) {
		t = {
			i: 0,
			S: i,
			p: o.s,
			n: void 0,
			t: o,
			e: void 0,
			x: void 0,
			r: t
		};
		if (void 0 !== o.s) o.s.n = t;
		o.s = t;
		i.n = t;
		if (32 & o.f) i.S(t);
		return t;
	} else if (-1 === t.i) {
		t.i = 0;
		if (void 0 !== t.n) {
			t.n.p = t.p;
			if (void 0 !== t.p) t.p.n = t.n;
			t.p = o.s;
			t.n = void 0;
			o.s.n = t;
			o.s = t;
		}
		return t;
	}
}
function y$1(i, t) {
	this.v = i;
	this.i = 0;
	this.n = void 0;
	this.t = void 0;
	this.l = 0;
	this.W = null == t ? void 0 : t.watched;
	this.Z = null == t ? void 0 : t.unwatched;
	this.name = null == t ? void 0 : t.name;
}
y$1.prototype.brand = i;
y$1.prototype.h = function() {
	return !0;
};
y$1.prototype.S = function(i) {
	const t = this.t;
	if (t !== i && void 0 === i.e) {
		i.x = t;
		this.t = i;
		if (void 0 !== t) t.e = i;
		else f(() => {
			var i;
			null == (i = this.W) || i.call(this);
		});
	}
};
y$1.prototype.U = function(i) {
	if (void 0 !== this.t) {
		const t = i.e, n = i.x;
		if (void 0 !== t) {
			t.x = n;
			i.e = void 0;
		}
		if (void 0 !== n) {
			n.e = t;
			i.x = void 0;
		}
		if (i === this.t) {
			this.t = n;
			if (void 0 === n) f(() => {
				var i;
				null == (i = this.Z) || i.call(this);
			});
		}
	}
};
y$1.prototype.subscribe = function(i) {
	return x(() => {
		const t = this.value;
		f(() => i(t));
	}, { name: "sub" });
};
y$1.prototype.valueOf = function() {
	return this.value;
};
y$1.prototype.toString = function() {
	return this.value + "";
};
y$1.prototype.toJSON = function() {
	return this.value;
};
y$1.prototype.peek = function() {
	return f(() => this.value);
};
Object.defineProperty(y$1.prototype, "value", {
	get() {
		const i = v(this);
		if (void 0 !== i) i.i = this.i;
		return this.v;
	},
	set(i) {
		if (i !== this.v) {
			if (c > 100) throw new Error("Cycle detected");
			(function(i) {
				if (0 !== h && 0 === c) {
					if (i.l !== l) {
						i.l = l;
						r = {
							S: i,
							v: i.v,
							i: i.i,
							o: r
						};
					}
				}
			})(this);
			this.v = i;
			this.i++;
			d++;
			h++;
			try {
				for (let i = this.t; void 0 !== i; i = i.x) i.t.N();
			} finally {
				t();
			}
		}
	}
});
function a(i, t) {
	return new y$1(i, t);
}
function w$2(i) {
	for (let t = i.s; void 0 !== t; t = t.n) if (t.S.i !== t.i || !t.S.h() || t.S.i !== t.i) return !0;
	return !1;
}
function b$1(i) {
	for (let t = i.s; void 0 !== t; t = t.n) {
		const n = t.S.n;
		if (void 0 !== n) t.r = n;
		t.S.n = t;
		t.i = -1;
		if (void 0 === t.n) {
			i.s = t;
			break;
		}
	}
}
function _$1(i) {
	let t, n = i.s;
	while (void 0 !== n) {
		const i = n.p;
		if (-1 === n.i) {
			n.S.U(n);
			if (void 0 !== i) i.n = n.n;
			if (void 0 !== n.n) n.n.p = i;
		} else t = n;
		n.S.n = n.r;
		if (void 0 !== n.r) n.r = void 0;
		n = i;
	}
	i.s = t;
}
function j$1(i, t) {
	y$1.call(this, void 0, t);
	this.x = i;
	this.s = void 0;
	this.g = d - 1;
	this.f = 4;
}
j$1.prototype = new y$1();
j$1.prototype.h = function() {
	this.f &= -3;
	if (1 & this.f) return !1;
	if (32 == (36 & this.f)) return !0;
	this.f &= -5;
	if (this.g === d) return !0;
	this.g = d;
	this.f |= 1;
	if (this.i > 0 && !w$2(this)) {
		this.f &= -2;
		return !0;
	}
	const i = o;
	try {
		b$1(this);
		o = this;
		const i = this.x();
		if (16 & this.f || this.v !== i || 0 === this.i) {
			this.v = i;
			this.f &= -17;
			this.i++;
		}
	} catch (i) {
		this.v = i;
		this.f |= 16;
		this.i++;
	}
	o = i;
	_$1(this);
	this.f &= -2;
	return !0;
};
j$1.prototype.S = function(i) {
	if (void 0 === this.t) {
		this.f |= 36;
		for (let i = this.s; void 0 !== i; i = i.n) i.S.S(i);
	}
	y$1.prototype.S.call(this, i);
};
j$1.prototype.U = function(i) {
	if (void 0 !== this.t) {
		y$1.prototype.U.call(this, i);
		if (void 0 === this.t) {
			this.f &= -33;
			for (let i = this.s; void 0 !== i; i = i.n) i.S.U(i);
		}
	}
};
j$1.prototype.N = function() {
	if (!(2 & this.f)) {
		this.f |= 6;
		for (let i = this.t; void 0 !== i; i = i.x) i.t.N();
	}
};
Object.defineProperty(j$1.prototype, "value", { get() {
	if (1 & this.f) throw new Error("Cycle detected");
	const i = v(this);
	this.h();
	if (void 0 !== i) i.i = this.i;
	if (16 & this.f) throw this.v;
	return this.v;
} });
function p(i, t) {
	return new j$1(i, t);
}
function O(i) {
	const n = i.j;
	i.j = void 0;
	if ("function" == typeof n) {
		h++;
		const s = o;
		o = void 0;
		try {
			n();
		} catch (t) {
			i.x = void 0;
			i.f &= -2;
			i.f |= 8;
			m$1(i);
			throw t;
		} finally {
			o = s;
			t();
		}
	}
}
function m$1(i) {
	for (let t = i.s; void 0 !== t; t = t.n) t.S.U(t);
	i.s = void 0;
	O(i);
}
function g(i) {
	if (o !== this) throw new Error("Out-of-order effect");
	_$1(this);
	o = i;
	this.f &= -2;
	try {
		if (8 & this.f) m$1(this);
	} finally {
		t();
	}
}
function S$2(i, t) {
	this.x = i;
	this.j = void 0;
	this.s = void 0;
	this.u = void 0;
	this.f = 32;
	this.name = null == t ? void 0 : t.name;
	if (s) s.push(this);
}
S$2.prototype.c = function() {
	const i = this.S();
	try {
		if (8 & this.f) return;
		if (void 0 === this.x) return;
		const t = this.x();
		if ("function" == typeof t) this.j = t;
	} finally {
		i();
	}
};
S$2.prototype.S = function() {
	if (1 & this.f) throw new Error("Cycle detected");
	this.f |= 1;
	this.f &= -9;
	O(this);
	b$1(this);
	h++;
	const i = o;
	o = this;
	return g.bind(this, i);
};
S$2.prototype.N = function() {
	if (!(2 & this.f)) {
		this.f |= 2;
		this.u = e;
		e = this;
	}
};
S$2.prototype.d = function() {
	this.x = void 0;
	this.f |= 8;
	if (!(1 & this.f)) m$1(this);
};
S$2.prototype.dispose = function() {
	this.d();
};
function x(i, t) {
	const n = new S$2(i, t);
	try {
		n.c();
	} catch (i) {
		n.d();
		throw i;
	}
	const o = n.d.bind(n);
	o[Symbol.dispose] = o;
	return o;
}
// node_modules/@preact/signals/dist/signals.mjs
var m = "undefined" != typeof window && !!window.__PREACT_SIGNALS_DEVTOOLS__;
var y;
var b;
var w$1 = [];
x(function() {
	y = this.N;
})();
function k(t, i) {
	n$1[t] = i.bind(null, n$1[t] || (() => {}));
}
function A$1(t) {
	if (b) {
		const t = b;
		b = void 0;
		t();
	}
	b = t && t.S();
}
function q({ data: t }) {
	const i = useSignal(t);
	i.name = "ReactiveDom";
	i.value = t;
	const [n, e] = A$2(() => {
		let t = this, n = this.__v;
		while (n = n.__) if (n.__c) {
			n.__c.__$f |= 4;
			break;
		}
		const e = p(() => {
			let t = i.value.value;
			return 0 === t ? 0 : !0 === t ? "" : t || "";
		}), f = p(() => !Array.isArray(e.value) && !r$2(e.value)), r = x(function() {
			this.N = C$1;
			if (f.value) {
				const i = e.value;
				if (t.__v && t.__v.__e && 3 === t.__v.__e.nodeType) t.__v.__e.data = i;
			}
		}), u = this.__$u.d;
		this.__$u.d = function() {
			r();
			u.call(this);
		};
		return [f, e];
	}, []);
	return n.value ? e.peek() : e.value;
}
q.displayName = "ReactiveTextNode";
Object.defineProperties(y$1.prototype, {
	constructor: {
		configurable: !0,
		value: k$2($, null).constructor
	},
	type: {
		configurable: !0,
		value: q
	},
	props: {
		configurable: !0,
		get() {
			const t = this;
			return { data: { get value() {
				return t.value;
			} } };
		}
	},
	__b: {
		configurable: !0,
		value: 1
	}
});
k("__b", (t, i) => {
	A$1();
	if ("string" == typeof i.type) {
		let t, n = i.props;
		for (let e in n) {
			if ("children" === e) continue;
			let o = n[e];
			if (o instanceof y$1) {
				if (!t) i.__np = t = {};
				t[e] = o;
				n[e] = o.peek();
			}
		}
	}
	t(i);
});
k("__r", (t, n) => {
	t(n);
	if (n.type !== $) {
		A$1();
		let t, i = n.__c;
		if (i) {
			i.__$f &= -2;
			t = i.__$u;
			if (void 0 === t) i.__$u = t = function(t, i) {
				let n;
				x(function() {
					n = this;
				}, { name: i });
				n.c = t;
				return n;
			}(function(t) {
				return function() {
					var i;
					if (m) null == (i = this.y) || i.call(this);
					t.__$f |= 1;
					t.setState({});
				};
			}(i), "function" == typeof n.type ? n.type.displayName || n.type.name : "");
		}
		A$1(t);
	}
});
k("__e", (t, i, n, e) => {
	A$1();
	t(i, n, e);
});
k("diffed", (t, i) => {
	A$1();
	let n;
	if ("string" == typeof i.type && (n = i.__e)) {
		let t = i.__np, e = i.props, o = n.U;
		if (o) for (let i in o) {
			let n = o[i];
			if (!(void 0 === n || t && i in t)) {
				n.d();
				o[i] = void 0;
			}
		}
		if (t) {
			if (!o) {
				o = {};
				n.U = o;
			}
			for (let i in t) {
				let f = o[i], r = t[i];
				if (void 0 === f) {
					f = S$1(n, i, r, e);
					o[i] = f;
				} else f.o(r, e);
			}
		}
	}
	t(i);
});
function S$1(t, i, n, e) {
	const o = i in t && void 0 === t.ownerSVGElement, f = a(n);
	return {
		o: (t, i) => {
			f.value = t;
			e = i;
		},
		d: x(function() {
			this.N = C$1;
			const n = f.value.value;
			if (e[i] !== n) {
				e[i] = n;
				if (o) t[i] = n;
				else if (null != n && (!1 !== n || "-" === i[4])) t.setAttribute(i, n);
				else t.removeAttribute(i);
			}
		})
	};
}
k("unmount", (t, i) => {
	if ("string" == typeof i.type) {
		let t = i.__e;
		if (t) {
			const i = t.U;
			if (i) {
				t.U = void 0;
				for (let t in i) {
					let n = i[t];
					if (n) n.d();
				}
			}
		}
		let n = i.__np;
		if (n) {
			let t = i.props;
			for (let i in n) t[i] = n[i];
		}
		i.__np = void 0;
	} else {
		let t = i.__c;
		if (t) {
			t.__$f |= 8;
			const i = t.__$u;
			if (i) {
				t.__$u = void 0;
				i.d();
			}
			const n = t.__$m;
			if (n) {
				t.__$m = void 0;
				let i;
				while (i = n.pop()) if (i[Symbol.dispose]) i[Symbol.dispose]();
			}
		}
	}
	t(i);
});
k("__k", (t) => f(t));
k("__h", (t, i, n, e) => {
	if (e < 3) i.__$f |= 2;
	t(i, n, e);
});
x$2.prototype.shouldComponentUpdate = function(t, i) {
	if (this.__R) return !0;
	const n = this.__$u, e = n && void 0 !== n.s;
	for (let t in i) return !0;
	if (this.__f || "boolean" == typeof this.u && !0 === this.u) {
		const t = 2 & this.__$f;
		if (!(e || t || 4 & this.__$f)) return !0;
		if (1 & this.__$f) return !0;
	} else {
		if (!(e || 4 & this.__$f)) return !0;
		if (3 & this.__$f) return !0;
	}
	for (let i in t) if ("__source" !== i && t[i] !== this.props[i]) return !0;
	for (let i in this.props) if (!(i in t)) return !0;
	return !1;
};
function useSignal(t, i) {
	return A$2(() => a(t, i), []);
}
var F = (t) => {
	queueMicrotask(() => {
		queueMicrotask(t);
	});
};
function j() {
	n(() => {
		let t;
		while (t = w$1.shift()) y.call(t);
	});
}
function C$1() {
	if (1 === w$1.push(this)) (n$1.requestAnimationFrame || F)(j);
}
// src/core/nb.ts
/** Norwegian (bokmål). The key is the English, as it is written in the code. */
var NB = {
	One: "Én",
	Two: "To",
	Three: "Tre",
	Four: "Fire",
	Five: "Fem",
	Six: "Seks",
	Seven: "Sju",
	Eight: "Åtte",
	Nine: "Ni",
	"{0} until {1}.": "{0} til {1}.",
	"Then {0} at {1}.": "Så {0} kl. {1}.",
	"{0} begins before that, at {1}.": "{0} begynner før det, kl. {1}.",
	"Nothing after that.": "Ingenting etter det.",
	"One thing today.": "Én ting i dag.",
	"One more today.": "Én til i dag.",
	"{0} things today.": "{0} ting i dag.",
	"{0} more today.": "{0} til i dag.",
	"Leave by {0}.": "Dra senest kl. {0}.",
	"{0} is next, in {1}.": "{0} er neste, om {1}.",
	"{0} at {1}.": "{0} kl. {1}.",
	"{0} at {1} is next.": "Neste er {0} kl. {1}.",
	"That’s everything for today.": "Det var alt for i dag.",
	"Nothing planned today.": "Ingen planer i dag.",
	"Tomorrow starts at {0} with {1}.": "I morgen starter kl. {0} med {1}.",
	"No set times.": "Ingenting med klokkeslett.",
	"Nothing planned yet.": "Ingen planer ennå.",
	"One more, at {0}.": "Én til, kl. {0}.",
	"One thing, at {0}.": "Én ting, kl. {0}.",
	"{0} more, first at {1}.": "{0} til, den første kl. {1}.",
	"{0} things, first at {1}.": "{0} ting, den første kl. {1}.",
	"Free from {0}.": "Ledig fra kl. {0}.",
	"The morning is free.": "Formiddagen er ledig.",
	"A quiet day.": "En rolig dag.",
	"One thing that day.": "Én ting den dagen.",
	"{0} things that day.": "{0} ting den dagen.",
	Clear: "Klarvær",
	"Partly cloudy": "Delvis skyet",
	Overcast: "Overskyet",
	Fog: "Tåke",
	Drizzle: "Lett regn",
	Rain: "Regn",
	Sleet: "Sludd",
	Snow: "Snø",
	Thunder: "Torden",
	"{0} for the rest of the day.": "{0} resten av dagen.",
	"{0} from {1}.": "{0} fra kl. {1}.",
	"Dry. Sunset at {0}.": "Tørt. Solnedgang kl. {0}.",
	"Clear skies.": "Klar himmel.",
	"Some sun.": "Litt sol.",
	"Foggy.": "Tåkete.",
	"Dry and grey.": "Tørt og grått.",
	"feels like {0}": "føles som {0}",
	"wind {0}": "vind {0}",
	"No rain expected.": "Det er ikke meldt regn.",
	"{0} of snow, mostly around {1}.": "{0} snø, mest rundt kl. {1}.",
	"{0} of rain, mostly around {1}.": "{0} regn, mest rundt kl. {1}.",
	"Wind up to {0}.": "Vind opptil {0}.",
	"{0} high, {1} low": "Høyest {0}, lavest {1}",
	"{0}\xA0mm that hour": "{0}\xA0mm den timen",
	"Sample forecast. Real weather appears in the installed app.": "Dette været er et eksempel. Det ordentlige kommer i den installerte appen.",
	"The sun stays up all day": "Sola er oppe hele døgnet",
	"The sun stays down all day": "Sola er nede hele døgnet",
	"Sunrise {0}, sunset {1}, {2} of daylight": "Soloppgang {0}, solnedgang {1}, {2} dagslys",
	"Sun up all day": "Midnattssol",
	"Sun down all day": "Mørketid",
	"New moon": "Nymåne",
	"Waxing crescent": "Månesigd, voksende",
	"First quarter": "Første kvarter",
	"Waxing gibbous": "Nesten full, voksende",
	"Full moon": "Fullmåne",
	"Waning gibbous": "Nesten full, minkende",
	"Last quarter": "Siste kvarter",
	"Waning crescent": "Månesigd, minkende",
	"{0} and {1}": "{0} og {1}",
	"{0} min": "{0} min",
	"{0} h": "{0} t",
	"24 h": "24 t",
	"12 h": "12 t",
	day: "dag",
	days: "dager",
	week: "uke",
	weeks: "uker",
	month: "måned",
	months: "måneder",
	year: "år",
	years: "år",
	Today: "I dag",
	Tomorrow: "I morgen",
	Yesterday: "I går",
	today: "i dag",
	tomorrow: "i morgen",
	"In {0}": "Om {0}",
	"in {0}": "om {0}",
	"{0} ago": "For {0} siden",
	"just now": "nå nettopp",
	"this day": "denne dagen",
	"the day after": "dagen etter",
	event: "hendelse",
	events: "hendelser",
	entry: "hendelse",
	entries: "hendelser",
	item: "ting",
	items: "ting",
	thing: "ting",
	things: "ting",
	calendar: "kalender",
	calendars: "kalendere",
	change: "endring",
	changes: "endringer",
	"unsent change": "usendt endring",
	"unsent changes": "usendte endringer",
	guest: "gjest",
	guests: "gjester",
	time: "gang",
	times: "ganger",
	weekend: "helg",
	weekends: "helger",
	"open weekend day": "ledig helgedag",
	"open weekend days": "ledige helgedager",
	once: "én gang",
	"not once": "ikke én gang",
	Once: "Én gang",
	"Not once": "Ikke én gang",
	"Every day": "Hver dag",
	"Every other day": "Annenhver dag",
	"Every {0} days": "Hver {0}. dag",
	"Every week": "Hver uke",
	"Every other week": "Annenhver uke",
	"Every {0} weeks": "Hver {0}. uke",
	"Every month": "Hver måned",
	"Every other month": "Annenhver måned",
	"Every {0} months": "Hver {0}. måned",
	"Every year": "Hvert år",
	"Every other year": "Annethvert år",
	"Every {0} years": "Hvert {0}. år",
	"Every hour": "Hver time",
	"Every other hour": "Annenhver time",
	"Every {0} hours": "Hver {0}. time",
	"Every minute": "Hvert minutt",
	"Every other minute": "Annethvert minutt",
	"Every {0} minutes": "Hvert {0}. minutt",
	"Every second": "Hvert sekund",
	"Every other second": "Annethvert sekund",
	"Every {0} seconds": "Hvert {0}. sekund",
	"Every weekday": "Alle hverdager",
	"Every {0}": "Hver {0}",
	"Every other {0}": "Annenhver {0}",
	"Every week on {0}": "Hver {0}",
	"{0} on {1}": "{0}, {1}",
	"{0} on the {1} {2}": "{0}, {1} {2}",
	"{0} on the {1}": "{0} den {1}",
	"{0} day": "{0} dagen",
	"{0}, once": "{0}, én gang",
	"{0}, {1} times": "{0}, {1} ganger",
	"{0}, until {1}": "{0}, til {1}",
	first: "første",
	second: "andre",
	third: "tredje",
	fourth: "fjerde",
	fifth: "femte",
	last: "siste",
	"second last": "nest siste",
	"{0} last": "{0} siste",
	"The first {0} of the month": "Første {0} i måneden",
	"The second {0} of the month": "Andre {0} i måneden",
	"The third {0} of the month": "Tredje {0} i måneden",
	"The fourth {0} of the month": "Fjerde {0} i måneden",
	"The last {0} of the month": "Siste {0} i måneden",
	Never: "Aldri",
	"Something else": "Noe annet",
	Repeat: "Gjenta",
	"Every¦so many weeks": "Mellomrom",
	Interval: "Antall",
	Unit: "Enhet",
	"On these days": "På disse dagene",
	Until: "Til",
	"Repeat until": "Gjenta til",
	Forever: "For alltid",
	"A date": "En dato",
	"A number of times": "Et antall ganger",
	"Last date": "Siste dato",
	"Number of times": "Antall ganger",
	"Keyboard and mouse": "Tastatur og mus",
	"everything they can do here": "alt de kan gjøre her",
	"Install on this device": "Installer på denne enheten",
	"a window and an icon of its own": "eget vindu og eget ikon",
	"Around the calendar": "Rundt i kalenderen",
	"Year, month, week, day": "År, måned, uke, dag",
	"Back and on": "Tilbake og fram",
	"Go to a date": "Gå til en dato",
	"Something new": "Noe nytt",
	"Write it": "Skriv det",
	"Paste an event, or text": "Lim inn en hendelse, eller tekst",
	"At an hour": "På et klokkeslett",
	"Click it, or drag as long as it lasts": "Klikk der, eller dra så lenge det varer",
	"On a day": "På en dag",
	"Double-click it, or drag across several": "Dobbeltklikk, eller dra over flere",
	"With an event open": "Med en hendelse åpen",
	"The one before, the next": "Forrige, neste",
	"The day before, the next day": "Dagen før, dagen etter",
	"A quarter of an hour earlier, later": "Et kvarter tidligere, senere",
	"A day earlier, later": "En dag tidligere, senere",
	"Copy to another calendar": "Kopier til en annen kalender",
	"With the mouse": "Med musa",
	"Double-click": "Dobbeltklikk",
	Move: "Flytt",
	"Drag it, also to the list or the month": "Dra den, også til lista eller måneden",
	"Everything else": "Alt annet",
	"Right-click": "Høyreklikk",
	"New to-do": "Nytt gjøremål",
	"Paste {0}": "Lim inn {0}",
	"Open the day": "Åpne dagen",
	"Copied. {0}V puts it on the day the mouse is on": "Kopiert. {0}V legger den på dagen musa er på",
	Weekdays: "Hverdager",
	"Save what you are writing": "Lagre det du skriver",
	"Hide the list of days": "Skjul dagslista",
	"Show the list of days": "Vis dagslista",
	"The list of days, shown or not": "Vis eller skjul dagslista",
	Print: "Skriv ut",
	"Print what is on show": "Skriv ut det som vises",
	"From a calendar file": "Fra en kalenderfil",
	"Drop it on the window": "Slipp den på vinduet",
	"Let go to see what is in it": "Slipp for å se hva som er i den",
	"Only calendar files can be opened here. They end in .ics": "Her kan du bare åpne kalenderfiler. De slutter på .ics",
	"Everything in it has been called off.": "Alt i den er avlyst.",
	"Where to": "Hvor den skal",
	"A calendar of its own": "En egen kalender",
	"{0} added to {1}": "{0} lagt til i {1}",
	"The list of guests stays behind. Answer an invitation where it came from.": "Gjestelista blir ikke med. Svar på en invitasjon der den kom fra.",
	Year: "År",
	Month: "Måned",
	Day: "Dag",
	Days: "Dager",
	Week: "Uke",
	Views: "Visninger",
	"Add something": "Legg til noe",
	"Previous week": "Forrige uke",
	"Next week": "Neste uke",
	"Previous month": "Forrige måned",
	"Next month": "Neste måned",
	"Previous day": "Forrige dag",
	"Next day": "Neste dag",
	"Previous year": "Forrige år",
	"Next year": "Neste år",
	"Previous three days": "Forrige tre dager",
	"Next three days": "Neste tre dager",
	Search: "Søk",
	"Calendars and settings": "Kalendere og innstillinger",
	"showing {0}": "viser {0}",
	"{0} new": "nytt: {0}",
	Close: "Lukk",
	"There is a new version of Eventide": "Det finnes en ny versjon av Eventide",
	"Use it": "Bruk den",
	"Eventide is up to date": "Eventide er oppdatert",
	"Key {0}": "Tast {0}",
	Untitled: "Uten tittel",
	"Nothing to undo": "Ingenting å angre",
	Undone: "Angret",
	Undo: "Angre",
	". {0} is hidden": ". {0} er skjult",
	"Its calendar": "Kalenderen",
	"Added {0}": "La til {0}",
	"Added {0}, {1}": "La til {0}, {1}",
	"{0} moved to {1}": "{0} flyttet til {1}",
	"{0} now ends at {1}": "{0} slutter nå {1}",
	"another calendar": "en annen kalender",
	", but not in {0}": ", men ikke i {0}",
	Saved: "Lagret",
	"Deleted {0}": "Slettet {0}",
	". Still in {0}": ". Ligger fortsatt i {0}",
	"{0} has been deleted": "{0} er slettet",
	"{0} had already been deleted": "{0} var alt slettet",
	"{0} had been deleted. It is back": "{0} var slettet. Nå er den tilbake",
	"{0} is back": "{0} er tilbake",
	"Copied to {0}": "Kopiert til {0}",
	"Shown as taken in {0}": "Vises som opptatt i {0}",
	"Done: {0}": "Gjort: {0}",
	"There is no calendar to put it in": "Det finnes ingen kalender å legge den i",
	"This device could not keep that change. Its storage may be full": "Enheten fikk ikke lagret endringen. Den kan være full",
	"Change which ones?": "Hvilke vil du endre?",
	"Delete which ones?": "Hvilke vil du slette?",
	"You changed how it repeats.": "Du endret hvordan den gjentas.",
	"This event repeats.": "Denne hendelsen gjentas.",
	"Only this one": "Bare denne",
	"This one and all after it": "Denne og alle etter den",
	"All of them, past ones too": "Alle, også de som har vært",
	"Delete the invitation?": "Slette invitasjonen?",
	"{0} is told that you are not coming.": "{0} får beskjed om at du ikke kommer.",
	"Whoever invited you is told that you are not coming.": "Den som inviterte deg, får beskjed om at du ikke kommer.",
	Delete: "Slett",
	"Keep it": "Behold",
	"{0} has invited you": "{0} har invitert deg",
	"You are a guest here": "Du er gjest her",
	"Only whoever invited you can change it for everybody. iCloud may turn down a change of yours.": "Bare den som inviterte deg, kan endre den for alle. iCloud kan avvise endringen din.",
	"Try anyway": "Prøv likevel",
	"Leave it as it is": "La det stå",
	"Invite {0} again?": "Invitere {0} på nytt?",
	"iCloud tells them that it is on after all.": "iCloud gir dem beskjed om at det blir noe av likevel.",
	"Put back and tell them": "Legg tilbake og gi beskjed",
	"Leave it deleted": "La den være slettet",
	"Cancel it for {0}?": "Avlyse for {0}?",
	"iCloud tells them that it is off.": "iCloud gir dem beskjed om at det ikke blir noe av.",
	"Delete and tell them": "Slett og gi beskjed",
	"Tell {0}?": "Gi {0} beskjed?",
	"iCloud sends them the change.": "iCloud sender dem endringen.",
	"Move and tell them": "Flytt og gi beskjed",
	"Save and tell them": "Lagre og gi beskjed",
	"Not yet": "Ikke ennå",
	"{0} {1}, open month view": "{0} {1}, åpne måneden",
	"{0} {1}, open year view": "{0} {1}, åpne året",
	"Sample calendar. Use your own": "Eksempelkalender. Bruk din egen",
	"nothing planned": "ingen planer",
	"Nothing planned": "Ingen planer",
	"Nothing planned yet": "Ingen planer ennå",
	"Nothing that month": "Ingenting den måneden",
	"{0} planned": "{0} planlagt",
	open: "ledig",
	Now: "Nå",
	"until {0}": "til {0}",
	"from {0}": "fra {0}",
	"last day": "siste dag",
	"Show one calendar": "Vis én kalender",
	All: "Alle",
	"Month layout": "Månedsvisning",
	Dots: "Prikker",
	Titles: "Titler",
	Months: "Måneder",
	Years: "År",
	Weeks: "Uker",
	"{0} more": "{0} til",
	"Year layout": "Årsvisning",
	Waves: "Bølger",
	Dates: "Datoer",
	"Still water. Nothing in {0}.": "Stille vann. Ingenting i {0}.",
	"Still water. Nothing planned this year yet.": "Stille vann. Ingen planer i år ennå.",
	"{0} planned.": "{0} planlagt.",
	"{0} is the fullest month.": "{0} er travlest.",
	"{0} is the fullest month, {1} the calmest.": "{0} er travlest, {1} roligst.",
	"{0} is completely open.": "{0} er helt ledig.",
	"{0} are completely open.": "{0} er helt ledige.",
	"Week {0}": "Uke {0}",
	"week {0}": "uke {0}",
	"Week layout": "Ukevisning",
	Cards: "Kort",
	Hours: "Timer",
	Free: "Ledig",
	"Free times": "Ledig tid",
	Nothing: "Ingenting",
	"The whole week is open.": "Hele uka er ledig.",
	"The rest of the week is open.": "Resten av uka er ledig.",
	"{0} are open.": "{0} er ledige.",
	"{0} is open.": "{0} er ledig.",
	"Today has the most room.": "Best plass i dag.",
	"{0} has the most room.": "Best plass på {0}.",
	"{0} still free on weekdays.": "{0} fortsatt ledig på hverdagene.",
	"{0} free on weekdays.": "{0} ledig på hverdagene.",
	"{0} still free this weekend.": "{0} fortsatt ledig i helga.",
	"{0} free this weekend.": "{0} ledig i helga.",
	"Close day": "Lukk dagen",
	"This week": "Denne uka",
	"Arrange this page": "Ordne denne siden",
	Schedule: "Dagsplan",
	"Schedule layout": "Visning av dagsplanen",
	"Smaller hours": "Lavere timer",
	"Larger hours": "Høyere timer",
	"{0} of {1}": "{0} av {1}",
	"Nothing with a time. Tap to add.": "Ingenting med klokkeslett. Trykk for å legge til.",
	"Free from {0} to {1}. Add something": "Ledig fra {0} til {1}. Legg til noe",
	"Free from {0}": "Ledig fra {0}",
	"{0} free": "{0} ledig",
	"Leave at {0}, {1} on the way": "Dra kl. {0}, {1} på veien",
	"Overlaps {0}": "Kolliderer med {0}",
	New: "Ny",
	"To-dos": "Gjøremål",
	"Add a to-do": "Legg til et gjøremål",
	Add: "Legg til",
	"Mark as done: {0}": "Merk som gjort: {0}",
	"Mark as not done: {0}": "Merk som ikke gjort: {0}",
	Weather: "Været",
	Birthdays: "Bursdager",
	"turned {0}": "fylte {0}",
	"is {0}": "fyller {0}",
	"turns {0}": "fyller {0}",
	"Looking back": "Tilbakeblikk",
	"Open {0}": "Åpne {0}",
	"What this date held in earlier years.": "Dette skjedde på samme dato tidligere år.",
	"What {0} held in earlier years.": "Dette skjedde {0} tidligere år.",
	"Arrange the day": "Ordne dagen",
	"events, gaps and travel": "hendelser, ledig tid og reisetid",
	"and what was left undone": "og det som ikke ble gjort",
	"hour by hour": "time for time",
	"the next thirty days": "de neste tretti dagene",
	"this date in earlier years": "samme dato tidligere år",
	"Move {0}. Use the arrow keys": "Flytt {0}. Bruk piltastene",
	"Show {0}": "Vis {0}",
	"{0}{1} in {2}": "{0}{1} i {2}",
	"Now, until {0}": "Nå, til {0}",
	"Day {0} of {1}": "Dag {0} av {1}",
	Going: "Kommer",
	"Not going": "Kommer ikke",
	Maybe: "Kanskje",
	"No answer yet": "Ikke svart ennå",
	Edit: "Rediger",
	Copy: "Kopier",
	Share: "Del",
	"only looked at from here": "kun visning herfra",
	"view only": "kun visning",
	"deleted just now": "nettopp slettet",
	"also in {0}": "også i {0}",
	"Mark as not done": "Merk som ikke gjort",
	"Mark as done": "Merk som gjort",
	"not confirmed": "ikke bekreftet",
	"Join the call": "Bli med i møtet",
	Map: "Kart",
	"Video call": "Videomøte",
	"{0} the end": "{0} slutt",
	"At the end": "Når det slutter",
	"At a set time": "På et bestemt tidspunkt",
	"At the start": "Når det starter",
	"{0} before": "{0} før",
	"{0} after": "{0} etter",
	"That day, {0}": "Samme dag, {0}",
	"The day before, {0}": "Dagen før, {0}",
	"{0} before, {1}": "{0} før, {1}",
	Guest: "Gjest",
	Organiser: "Arrangør",
	"Before that {0}, after that {1}": "Forrige {0}, neste {1}",
	"Last time was {0}": "Forrige var {0}",
	"Again on {0}": "Neste er {0}",
	Copied: "Kopiert",
	"Copying is blocked here": "Her går det ikke an å kopiere",
	"Not done": "Ikke gjort",
	"Done¦a to-do": "Gjort",
	"Share as text": "Del som tekst",
	"What needs doing?": "Hva må gjøres?",
	"Dinner Friday at\xA07": "Middag fredag kl.\xA019",
	"Describe it": "Beskriv det",
	Date: "Dato",
	"No calendar": "Ingen kalender",
	Suggestions: "Forslag",
	"None of your calendars can be changed from here.": "Ingen av kalenderne dine kan endres herfra.",
	"See them": "Se dem",
	Details: "Detaljer",
	"Not added": "Ikke lagt til",
	"Keep writing": "Skriv videre",
	"To-do": "Gjøremål",
	"New event": "Ny hendelse",
	"Edit event": "Rediger hendelse",
	"Not saved": "Ikke lagret",
	"Keep editing": "Fortsett",
	Cancel: "Avbryt",
	Save: "Lagre",
	Title: "Tittel",
	"All day": "Hele dagen",
	"rolls over until it is done": "blir med til neste dag til det er gjort",
	Starts: "Starter",
	"Start date": "Startdato",
	"Start time": "Starttid",
	Ends: "Slutter",
	"End date": "Sluttdato",
	"End time": "Sluttid",
	Length: "Varighet",
	"Times are in {0}.": "Klokkeslettene gjelder {0}.",
	"Time to get there": "Reisetid",
	"Travel time": "Reisetid",
	"{0} from home": "{0} hjemmefra",
	"{0} from work": "{0} fra jobb",
	"{0} from {1}": "{0} fra {1}",
	"Driving time": "Kjøretid",
	"Add {0}": "Legg til {0}",
	"Suggest the driving time": "Foreslå kjøretiden",
	"Looking up the driving time…": "Slår opp kjøretiden …",
	"The driving time could not be looked up.": "Fikk ikke slått opp kjøretiden.",
	"Without traffic. Roads © {0} contributors": "Uten kø. Veier © bidragsyterne til {0}",
	"Estimated from the distance. The installed app asks for the way there.": "Anslått ut fra avstanden. Den installerte appen slår opp veien dit.",
	"Leave at {0}, without traffic": "Dra kl. {0}, uten kø",
	"Home and work": "Hjem og jobb",
	"for driving times": "for forslag til kjøretid",
	"Your address at home": "Adressen hjemme",
	"The address of your work": "Adressen til jobben",
	"For an event with an address, Eventide suggests how long the drive is. Add it, and with notifications on you are told when it is time to leave.": "Når en hendelse har en adresse, foreslår Eventide hvor lang tid det tar å kjøre dit. Legger du det til, får du beskjed når du må dra, så lenge varsler er på.",
	"Choose the address from the list, so that Eventide knows where it is.": "Velg adressen fra listen, så Eventide vet hvor den er.",
	"To find out, your server asks a free route service. That gets the two spots on the map and the address of your server, but nothing else about you or the event. It does not know about traffic.": "For å finne det ut spør serveren din en gratis rutetjeneste. Den får de to stedene på kartet og adressen til serveren din, men ikke noe annet om deg eller hendelsen. Den vet ikke noe om kø.",
	None: "Ingen",
	Alert: "Varsel",
	"Remove alert {0}": "Fjern varselet {0}",
	"Add an alert": "Legg til et varsel",
	Link: "Lenke",
	Notes: "Notater",
	"People already invited are kept. Inviting someone new, or moving this to another calendar, has to be done in Apple Calendar.": "De som alt er invitert, blir med videre. Å invitere flere, eller flytte dette til en annen kalender, må gjøres i Kalender fra Apple.",
	"Fits. Slide the block to move it.": "Det er plass. Dra i blokken for å flytte den.",
	"Nothing else that day.": "Ingenting annet den dagen.",
	Place: "Sted",
	"Place or address": "Sted eller adresse",
	Addresses: "Adresser",
	"Addresses © {0} contributors": "Adresser © bidragsyterne til {0}",
	"The preview knows about sixty large cities. The installed app finds any address.": "Forhåndsvisningen kjenner rundt seksti store byer. Den installerte appen finner alle adresser.",
	"No address found. What you typed is kept as it is.": "Fant ingen adresse. Det du skrev, blir stående som det er.",
	"Could not look up addresses. What you typed is kept as it is.": "Fikk ikke slått opp adresser. Det du skrev, blir stående som det er.",
	Done: "Ferdig",
	Busy: "Opptatt",
	"Copy to": "Kopier til",
	"What the others see": "Hva de andre ser",
	"What it is": "Hva det er",
	"Only that I’m busy": "Bare at jeg er opptatt",
	"Which dates": "Hvilke datoer",
	"This date": "Denne datoen",
	"Every date": "Alle datoene",
	"It says": "Det står",
	"What it says there": "Hva det skal stå der",
	"already there": "ligger der alt",
	"shared with {0}": "delt med {0}",
	shared: "delt",
	"Only the time goes along.": "Bare tidspunktet blir med.",
	"Title, time and place go along. Notes, links and guests stay here.": "Tittel, tid og sted blir med. Notater, lenker og gjester blir her.",
	"The copy stands by itself: if this one moves, move that one too.": "Kopien står for seg selv: Flytter du denne, må du flytte den andre også.",
	"Change it before saving": "Endre før du lagrer",
	"I’m free:": "Jeg har ledig:",
	"Copied. Paste it anywhere": "Kopiert. Lim det inn hvor du vil",
	"Share these times": "Del disse tidene",
	"Nothing chosen": "Ingenting valgt",
	"Time of day": "Tid på dagen",
	"Working hours": "Arbeidstid",
	"Off hours": "Fritid",
	Any: "Når som helst",
	"At least": "Minst",
	within: "innen",
	"{0} {1}, the whole day": "{0} {1}, hele dagen",
	"No gaps that long. Try a shorter time or more days.": "Ingen så lange luker. Prøv en kortere tid eller flere dager.",
	"Events, people, places, a date": "Hendelser, folk, steder, en dato",
	"Clear¦the text": "Tøm",
	Places: "Steder",
	Often: "Ofte",
	"{0}: {1} in the past year.": "{0}: {1} det siste året.",
	"{0}: {1} in the past year, about every day.": "{0}: {1} det siste året, omtrent hver dag.",
	"{0}: {1} in the past year, about every {2} days.": "{0}: {1} det siste året, omtrent hver {2}. dag.",
	"Show {0} among the days": "Vis {0} blant dagene",
	"Show {0} more": "Vis {0} til",
	"Go to the month": "Gå til måneden",
	"Go to the day, {0}": "Gå til dagen, {0}",
	"Last {0}.": "Sist {0}.",
	"Next {0}.": "Neste {0}.",
	"Coming up": "Kommer",
	Earlier: "Tidligere",
	"Nothing with “{0}” in it.": "Fant ingenting med «{0}».",
	People: "Folk",
	"a while since {0}": "lenge siden {0}",
	"{0} and {1} more": "{0} og {1} til",
	"Keep in touch": "Hold kontakten",
	"Worked out on this device, from names in your events.": "Regnet ut på denne enheten, fra navn i hendelsene dine.",
	"Add someone by name": "Legg til noen med navn",
	"At home": "Hjemme",
	"With one of these names in its title, an event can have their letter on its dot. Only here, not in iCloud.": "Har en hendelse et av disse navnene i tittelen, kan den få bokstaven deres på prikken. Bare her, ikke i iCloud.",
	"Letters on the dots": "Bokstaver på prikkene",
	"{0}. Remove": "{0}. Fjern",
	"Another name": "Et annet navn",
	"Name of somebody at home": "Navnet på noen hjemme",
	"{0} at {1}": "{0} kl. {1}",
	"Last seen {0}": "Sist {0}",
	"Not in your calendar yet": "Ikke i kalenderen din ennå",
	"I want to see {0}": "Jeg vil møte {0}",
	"How often to see {0}": "Hvor ofte du vil møte {0}",
	"{0} in the past year": "{0} det siste året",
	"last on {0}": "sist {0}",
	"last “{0}” on {1}": "sist «{0}» {1}",
	"Coffee with {0}": "Kaffe med {0}",
	"Plan something": "Avtal noe",
	"See all": "Se alle",
	Remove: "Fjern",
	"Apple wants you to sign in again": "Apple vil at du logger på igjen",
	Offline: "Uten nett",
	"{0} waiting": "{0} venter",
	"last checked {0}": "sist sjekket {0}",
	"Could not reach iCloud": "Fikk ikke kontakt med iCloud",
	"Checking iCloud": "Sjekker iCloud",
	"Up to date, {0}": "Oppdatert {0}",
	Connected: "Koblet til",
	"Check iCloud now": "Sjekk iCloud nå",
	"the link does not answer, last read {0}": "lenken svarer ikke, sist lest {0}",
	"Your version is still on this device.": "Din versjon ligger fortsatt på denne enheten.",
	"Try again": "Prøv igjen",
	"Discard my change": "Forkast endringen min",
	"Sets of calendars": "Utvalg av kalendere",
	"Set¦of calendars": "Utvalg",
	"Name the {0} ticked below": "Navn på utvalget ({0})",
	"Name it, then untick what is not in it": "Gi det et navn, og ta bort det som ikke er med",
	"Name of the set": "Navn på utvalget",
	"Make {0} look like this": "Endre {0} til dette",
	"{0} is no longer a set": "{0} er ikke lenger et utvalg",
	"Remove the set {0}": "Fjern utvalget {0}",
	Calendars: "Kalendere",
	"You are looking at a made-up household. Bring in your own calendar when you want to see how it feels.": "Du ser på en oppdiktet familie. Hent inn din egen kalender når du vil kjenne hvordan den er i bruk.",
	"Use my calendar": "Bruk kalenderen min",
	subscribed: "abonnement",
	"new events go here": "nye hendelser havner her",
	"Options for {0}": "Valg for {0}",
	"Connect or import": "Koble til eller importer",
	"New calendar, on this device only": "Ny kalender, bare på denne enheten",
	"New calendar, only in Eventide": "Ny kalender, bare i Eventide",
	"only on this device, too large for the others": "bare på denne enheten, for stor for de andre",
	"Birthdays from your contacts": "Bursdager fra kontaktene dine",
	"Reading your contacts…": "Leser kontaktene dine …",
	birthday: "bursdag",
	birthdays: "bursdager",
	Birthday: "Bursdag",
	"{0} from your contacts": "{0} fra kontaktene dine",
	"from your contacts": "fra kontaktene dine",
	"There are no birthdays in your contacts": "Fant ingen bursdager i kontaktene dine",
	"Name it": "Gi den et navn",
	"Name of the calendar": "Navn på kalenderen",
	"What’s new": "Nytt",
	"Recently deleted": "Nylig slettet",
	Appearance: "Utseende",
	Settings: "Innstillinger",
	Calendar: "Kalender",
	Removed: "Fjernet",
	"Shared with {0}.": "Delt med {0}.",
	"Shared.": "Delt.",
	"You can look, not change.": "Du kan se, ikke endre.",
	"Last read {0}.": "Sist lest {0}.",
	Colour: "Farge",
	"Name and colour change in Eventide only. In Apple Calendar they stay as they are.": "Navn og farge endres bare i Eventide. I Kalender fra Apple blir de som de er.",
	"on this device": "på denne enheten",
	Show: "Vis",
	"Show this calendar": "Vis denne kalenderen",
	"New events go here": "Nye hendelser havner her",
	"Use for new events": "Bruk for nye hendelser",
	"Only look": "Bare se",
	"nothing in it can be changed from this device": "ingenting i den kan endres fra denne enheten",
	"Only look at this calendar": "Bare se på denne kalenderen",
	"Changes count as news": "Endringer kommer under Nytt",
	"those made elsewhere": "de som er gjort andre steder",
	"Tell changes in this calendar": "Vis endringer i denne kalenderen under Nytt",
	"{0} removed": "{0} er fjernet",
	"Yes, remove it and its {0}": "Ja, fjern den og {0}",
	Unsubscribe: "Avslutt abonnementet",
	"Remove from this device": "Fjern fra denne enheten",
	"Remove from all your devices": "Fjern fra alle enhetene dine",
	"Yes, remove it everywhere ({0})": "Ja, fjern den overalt ({0})",
	Notifications: "Varsler",
	"On¦notifications": "På",
	"Off¦notifications": "Av",
	"Eventide can notify you by itself now": "Eventide kan varsle deg selv nå",
	"Have a look": "Se",
	"Eventide can tell you by itself, also when it is closed: before something begins, when it is time to leave, when somebody changes a shared calendar, and what the day brings.": "Eventide kan si fra selv, også når appen er lukket: før noe begynner, når du må dra, når noen endrer noe i en delt kalender, og hva dagen bringer.",
	"Turn on notifications": "Slå på varsler",
	"Notifications are on": "Varsler er slått på",
	"For this your server keeps more than otherwise: your sign-in to iCloud, the events to come, and where to send. All of it is encrypted, and deleted when you turn notifications off or sign out.": "For å få til dette lagrer serveren din mer enn ellers: innloggingen til iCloud, hendelsene som kommer, og hvor varslene skal sendes. Alt er kryptert, og slettes når du slår av varsler eller logger ut.",
	"Only the installed app can do this. Here you can see what there is to choose from.": "Dette kan bare den installerte appen. Her ser du hva du kan velge mellom.",
	"The iPhone only allows this for apps on the Home Screen. Tap Share, then Add to Home Screen, and open Eventide from there.": "iPhone tillater dette bare for apper på Hjem-skjermen. Trykk Del og så Legg til på Hjem-skjerm, og åpne Eventide derfra.",
	"This needs iOS 16.4 or newer.": "Dette krever iOS 16.4 eller nyere.",
	"This browser cannot receive notifications.": "Denne nettleseren kan ikke ta imot varsler.",
	"Notifications are switched off for Eventide. Turn them on in the iPhone’s Settings, under Notifications, Eventide, and come back here.": "Varsler er slått av for Eventide. Slå dem på i Innstillinger på iPhone, under Varslinger og Eventide, og kom tilbake hit.",
	"Notifications are switched off for this page. Allow them in the settings of the browser, and come back here.": "Varsler er slått av for denne siden. Tillat dem i innstillingene til nettleseren, og kom tilbake hit.",
	"Connect iCloud first. Then your server has something to look at.": "Koble til iCloud først. Da har serveren din noe å følge med på.",
	"Your server cannot send notifications. It may be an older version.": "Serveren din kan ikke sende varsler. Det kan være en eldre versjon.",
	"This server cannot send notifications.": "Denne serveren kan ikke sende varsler.",
	"This server cannot send notifications to this device.": "Denne serveren kan ikke sende varsler til denne enheten.",
	"The app is not quite installed yet. Close it, open it again and try once more.": "Appen er ikke helt ferdig installert. Lukk den, åpne den igjen og prøv en gang til.",
	"The phone could not set up notifications just now. Check the connection and try again.": "Telefonen fikk ikke satt opp varsler akkurat nå. Sjekk nettet og prøv igjen.",
	"now¦just arrived": "nå",
	"On this device": "På denne enheten",
	"Notifications on this device": "Varsler på denne enheten",
	"just turned on": "nettopp slått på",
	"reading your calendars for the first time": "leser kalenderne dine for første gang",
	"calendars last read {0}": "kalenderne ble sist lest {0}",
	"Next: {0}, {1}.": "Neste varsel: {0}, {1}.",
	"Your server can no longer read your calendars: Apple did not accept the password. Sign in again, and everything goes on.": "Serveren din får ikke lest kalenderne dine lenger: Apple godtok ikke passordet. Logg inn på nytt, så går alt videre.",
	"Sign in again": "Logg inn på nytt",
	"Your calendars can no longer be read. Open Eventide and sign in, or alerts for new events will not come.": "Kalenderne dine kan ikke leses lenger. Åpne Eventide og logg inn, ellers kommer det ikke varsler for nye hendelser.",
	"Your server has not reached iCloud for a while. Alerts come from what it knew by then.": "Serveren din har ikke fått kontakt med iCloud på en stund. Varslene kommer ut fra det den visste da.",
	"Before something begins": "Før noe begynner",
	Events: "Hendelser",
	"All-day events": "Heldagshendelser",
	"without an alert of their own": "uten eget varsel",
	"None¦alert": "Ikke varsle",
	"When it is time to leave": "Når du må dra",
	"for what has a travel time": "for det som har reisetid",
	"The day ahead": "Dagen som kommer",
	"In the morning": "Om morgenen",
	"the weather, and what is on": "været, og det som står på",
	"The evening before": "Kvelden før",
	"what tomorrow brings": "det som skjer i morgen",
	"Time for: {0}": "Klokkeslett for: {0}",
	"From others": "Fra andre",
	"Changes and invitations": "Endringer og invitasjoner",
	"in calendars that others can change": "i kalendere som andre kan endre",
	"Notifications from {0}": "Varsler fra {0}",
	"alerts, changes and invitations": "påminnelser, endringer og invitasjoner",
	"with the day ahead, and as all-day events do": "sammen med dagen som kommer, og som andre heldagshendelser",
	"{0}: only in Eventide, and without notifications.": "{0}: bare i Eventide, og uten varsler.",
	"Send a test": "Send et prøvevarsel",
	"Sent. It should be here in a moment": "Sendt. Det skal være her om et øyeblikk",
	"It could not be delivered. Try again in a while": "Det kom ikke fram. Prøv igjen om en stund",
	"Everything twice?": "Får du alt to ganger?",
	"The iPhone’s own Calendar rings as well. To hear only Eventide, open the iPhone’s Settings, then Notifications, Calendar, and turn them off there. Leave the calendars themselves on the phone: the car and Siri use them.": "Kalender på iPhone sier også fra. Vil du bare høre fra Eventide: åpne Innstillinger på iPhone, så Varslinger og Kalender, og slå av der. La selve kalenderne bli på telefonen, for bilen og Siri bruker dem.",
	"Remind me again": "Minn meg på det igjen",
	"When it begins": "Når det begynner",
	"You will hear of it again at {0}": "Du får beskjed igjen kl. {0}",
	"That did not work. Check the connection": "Det gikk ikke. Sjekk nettet",
	"No alert": "Uten varsel",
	"{0}, as usual": "{0}, som vanlig",
	"{0} before you have to leave, as usual": "{0} før du må dra, som vanlig",
	"Fetching it": "Henter hendelsen",
	"That event is no longer there": "Hendelsen finnes ikke lenger",
	"It could not be fetched. Check the connection": "Hendelsen kunne ikke hentes. Sjekk nettet",
	"Time to leave: {0}": "På tide å dra: {0}",
	"{0} away": "{0} unna",
	"Tomorrow, {0}": "I morgen, {0}",
	"and {0} more": "og {0} til",
	"Invitation from {0}": "Invitasjon fra {0}",
	"You are invited": "Du er invitert",
	"Are you coming?": "Kommer du?",
	"It is no longer shown among the days. The search still finds it.": "Den vises ikke lenger blant dagene. Du finner den igjen med søket.",
	"Answer for which ones?": "Hvilke gjelder svaret?",
	"{0} is told": "{0} får beskjed",
	"Your answer is on its way": "Svaret ditt er på vei",
	"Waiting for your answer": "Venter på svar fra deg",
	"Changed by others": "Endret av andre",
	"{0} changes in your calendars": "{0} endringer i kalenderne dine",
	"Notifications work": "Varslene virker",
	"This is how it looks.": "Slik ser det ut.",
	"This is how it looks. Next up: {0}, {1} {2}.": "Slik ser det ut. Neste varsel: {0}, {1} {2}.",
	Deleted: "Slettet",
	"Deleted, with all its dates": "Slettet, med alle datoene",
	"New, and it repeats": "Ny, og den gjentas",
	Cancelled: "Avlyst",
	"Left out this once": "Utgår denne gangen",
	"moved from {0}": "flyttet fra {0}",
	"now all day": "varer nå hele dagen",
	"now has a time": "har nå fått klokkeslett",
	"now until {0}": "varer nå til {0}",
	"was called {0}": "het {0}",
	"now at {0}": "nytt sted: {0}",
	"no place any more": "uten sted",
	"repeats differently": "gjentas annerledes",
	"new notes": "nye notater",
	"an answer to the invitation": "svar på invitasjonen",
	changed: "endret",
	"{0}, deleted {1}": "{0}, slettet {1}",
	"{0}, deleted elsewhere {1}": "{0}, slettet et annet sted {1}",
	"Put {0} back": "Legg {0} tilbake",
	"Put back": "Legg tilbake",
	"Seen before": "Sett før",
	"Nothing since you last looked": "Ingenting siden sist du så etter",
	"Nothing so far.": "Ingenting ennå.",
	"Changes in shared calendars and in those behind a link, such as Outlook, made by others or by you on another device. Who it was, the calendar server does not say. They stay here for 30 days. Under the three dots beside a calendar you choose whether it is included.": "Endringer i delte kalendere og i dem som følges med en lenke, som Outlook, gjort av andre eller av deg på en annen enhet. Hvem det var, sier ikke kalenderserveren. De ligger her i 30 dager. Under de tre prikkene ved en kalender velger du om den skal være med.",
	"Nothing here.": "Ingenting her.",
	"What was deleted on this device, or elsewhere while this one was looking, stays here for 30 days. A date taken out of a series can be put back as well.": "Det som er slettet på denne enheten, eller et annet sted mens denne så på, ligger her i 30 dager. En dato som er tatt ut av en serie, kan også legges tilbake.",
	"Forget all {0}": "Glem alt ({0})",
	"Forget it": "Glem den",
	Auto: "Auto",
	"Day starts": "Dagen starter",
	"Day ends": "Dagen slutter",
	"New events": "Nye hendelser",
	"Alerts are saved inside the event, and Eventide rings them.": "Varselet lagres i selve hendelsen, og Eventide sier fra.",
	"Alerts are saved inside the event. The iPhone’s own Calendar rings them, or Eventide itself once you turn on its notifications.": "Varselet lagres i selve hendelsen. Det er Kalender på iPhone som sier fra, eller Eventide selv når du slår på varsler.",
	"As usual ({0})": "Som vanlig ({0})",
	"reminders and changes": "påminnelser og endringer",
	"What is shown": "Hva som vises",
	"Show the same event once": "Vis samme hendelse én gang",
	"when it is in several calendars": "når den ligger i flere kalendere",
	"Week numbers": "Ukenummer",
	"New and full moons": "Nymåne og fullmåne",
	"for the sun, the weather and addresses": "for sola, været og adresser",
	"Sections of the day page": "Deler av dagsiden",
	"Language and region": "Språk og region",
	"{0} chosen here, the rest as on this device": "{0} valgt her, resten som på enheten",
	"As on this device": "Som på denne enheten",
	"language, clock, degrees, holidays and time zone": "språk, klokke, grader, helligdager og tidssone",
	Language: "Språk",
	"Automatic ({0})": "Automatisk ({0})",
	Automatic: "Automatisk",
	"Dates in this device’s language": "Datoer på enhetens språk",
	Clock: "Klokke",
	Degrees: "Grader",
	"Week starts on": "Uka starter på",
	Holidays: "Helligdager",
	"None¦holidays": "Ingen",
	"Time zone": "Tidssone",
	Movement: "Bevegelse",
	Full: "Full",
	Less: "Mindre",
	"Your data": "Dine data",
	"Saving is not possible here": "Her går det ikke an å lagre",
	"Save a copy": "Lagre en kopi",
	"one .ics file with everything": "én .ics-fil med alt",
	"All calendars, or a set of them": "Alle kalendere, eller et utvalg",
	"Forecasts by Open-Meteo, addresses and driving times by OpenStreetMap, icons by Phosphor. Sun, moon and holidays are worked out on the device.": "Værvarsel fra Open-Meteo, adresser og kjøretider fra OpenStreetMap, ikoner fra Phosphor. Sol, måne og helligdager regnes ut på enheten.",
	"The preview knows about sixty large cities. The installed app finds any place.": "Forhåndsvisningen kjenner rundt seksti storbyer. Den installerte appen finner alle steder.",
	"No place by that name.": "Fant ikke noe sted med det navnet.",
	"Could not look that up. Check the connection.": "Fikk ikke slått det opp. Sjekk nettet.",
	"Town or city": "By eller sted",
	"Looking…": "Leter …",
	Here: "Her",
	"Your location was not shared. Type a place instead.": "Posisjonen din ble ikke delt. Skriv inn et sted i stedet.",
	"Where I am now": "Der jeg er nå",
	"Follow the time zone": "Følg tidssonen",
	"Colours or layout": "Farger eller oppsett",
	Colours: "Farger",
	Layout: "Oppsett",
	"the sky, the text, weather and week numbers": "himmel, tekst, vær og ukenummer",
	"The sky": "Himmelen",
	Height: "Høyde",
	Lowest: "Lavest",
	"Low¦sky": "Lav",
	Medium: "Middels",
	"High¦sky": "Høy",
	Highest: "Høyest",
	"What is in the sky": "Hva som er i himmelen",
	"The day in words": "Dagen i ord",
	"Sun and moon": "Sol og måne",
	"Stars at night": "Stjerner om natta",
	"Rain and snow as it falls": "Regn og snø når det faller",
	"The days": "Dagene",
	Text: "Tekst",
	Space: "Luft",
	Tight: "Tett",
	Usual: "Vanlig",
	Airy: "Luftig",
	Airiest: "Luftigst",
	"None¦waves": "Ingen",
	"Low¦waves": "Lave",
	"Usual¦waves": "Vanlige",
	"High¦waves": "Høye",
	Mark: "Merke",
	"Mark before an event": "Merke foran en hendelse",
	Dot: "Prikk",
	Bar: "Strek",
	Letter: "Bokstav",
	"The letter is that of somebody at home": "Bokstaven står for noen hjemme",
	"Give their names under People": "Skriv inn navnene under Folk",
	"Weather¦of a day": "Vær",
	"Narrow empty days": "Smale tomme dager",
	"The app": "Appen",
	"Opens with": "Åpner med",
	"The week": "Uka",
	"The month": "Måneden",
	"The year": "Året",
	"The view used last": "Der jeg var sist",
	"Plus button": "Plussknapp",
	Left: "Venstre",
	Right: "Høyre",
	"Back to the usual": "Tilbake til standard",
	"Everything is laid out as usual again": "Oppsettet er som standard igjen",
	"Light or dark": "Lyst eller mørkt",
	Light: "Lyst",
	Dark: "Mørkt",
	Themes: "Temaer",
	"Mix your own": "Bland din egen",
	"My mix": "Min blanding",
	Water: "Vann",
	Depth: "Dybde",
	Lettering: "Skrift",
	Plain: "Enkel",
	Serif: "Seriffer",
	Wide: "Bred",
	Sea: "Hav",
	Evening: "Kveld",
	Shore: "Strand",
	Pale: "Blekt",
	Night: "Natt",
	Eventide: "Eventide",
	Skagerrak: "Skagerrak",
	Fjord: "Fjord",
	Lagoon: "Lagune",
	Kelp: "Tare",
	"Open water": "Åpent hav",
	"Low sun": "Lav sol",
	Afterglow: "Etterglød",
	Boathouse: "Naust",
	Rosehip: "Nype",
	"Plum dusk": "Plomme",
	Heather: "Røsslyng",
	Dune: "Sanddyne",
	"Sea glass": "Sjøglass",
	Buoy: "Bøye",
	Driftwood: "Drivved",
	Samphire: "Salturt",
	"Harbour wall": "Molo",
	Foam: "Skum",
	Oyster: "Østers",
	Shell: "Skjell",
	"Morning mist": "Morgendis",
	Primrose: "Kusymre",
	"Slack water": "Stillvann",
	Aurora: "Nordlys",
	Ember: "Glør",
	Trench: "Dyphav",
	"Welcome to Eventide": "Velkommen til Eventide",
	"Your calendar as an evening tide. Full days ride high, open days lie flat.": "Kalenderen din som tidevann om kvelden. Fulle dager går høyt, ledige dager ligger flate.",
	"First tap Share (behind the ••• button on newer iPhones), then Add to Home Screen. Open Eventide from there and connect.": "Trykk først på Del (bak •••-knappen på nyere iPhoner), og så på Legg til på Hjem-skjerm. Åpne Eventide derfra og koble til.",
	"Connect my calendar": "Koble til kalenderen min",
	"Look around first": "Se deg rundt først",
	"That did not work. Try once more.": "Det gikk ikke. Prøv en gang til.",
	"Open a calendar file": "Åpne en kalenderfil",
	"{0}: {1} added": "{0}: {1} lagt til",
	"Connected. {0} found": "Koblet til. Fant {0}",
	"Where your calendars are": "Hvor kalenderne dine ligger",
	"Open {0} and choose {1}.": "Åpne {0} og velg {1}.",
	"App-Specific Passwords": "Appspesifikke passord",
	"Make one, call it Eventide, and copy it.": "Lag et, kall det Eventide, og kopier det.",
	"Paste it here. Your normal Apple password will not work, and should not be typed here.": "Lim det inn her. Det vanlige Apple-passordet ditt virker ikke, og skal ikke skrives inn her.",
	Name: "Navn",
	Password: "Passord",
	"Apple Account email": "E-posten til Apple-kontoen",
	"App-specific password": "Appspesifikt passord",
	"Only look, to begin with": "Bare se, til å begynne med",
	"Nothing in your calendars is changed from here until you say so.": "Ingenting i kalenderne dine endres herfra før du sier fra.",
	"Looking for your calendars": "Leter etter kalenderne dine",
	Connect: "Koble til",
	"Connect iCloud": "Koble til iCloud",
	"The password goes to your own server, which seals it in a cookie on this device. It keeps a copy only if you turn on notifications.": "Passordet går til din egen server, som forsegler det i en informasjonskapsel på denne enheten. Serveren tar bare vare på en kopi hvis du slår på varsler.",
	"You can revoke it at Apple whenever you like.": "Du kan trekke det tilbake hos Apple når du vil.",
	"Subscribed to {0}": "Abonnerer på {0}",
	"Link to a public calendar": "Lenke til en offentlig kalender",
	Fetching: "Henter",
	Subscribe: "Abonner",
	"How to add a work calendar from Outlook": "Slik legger du til jobbkalenderen fra Outlook",
	"Open {0}, on a computer if you can. Go to {1}, {2}, {3}.": "Åpne {0}, helst på en datamaskin. Gå til {1}, {2}, {3}.",
	"Outlook in the browser": "Outlook på nettet",
	"Shared calendars": "Delte kalendere",
	"Under {0}, choose yours and how much of it to show, and press {1}.": "Under {0} velger du din egen og hvor mye av den som skal vises, og trykker på {1}.",
	"Publish a calendar": "Publiser en kalender",
	Publish: "Publiser",
	"Copy the {0} link and paste it above.": "Kopier {0}-koblingen og lim den inn over.",
	"You can look at it here, and change it in Outlook. Anyone who has the link can read that calendar, so keep it to yourself and ask at work whether you may. Without {0} in the list, your employer has turned it off.": "Her kan du se på den, og i Outlook kan du endre den. Alle som har lenken, kan lese kalenderen, så hold den for deg selv og spør på jobben om det er greit. Finner du ikke {0} i lista, har arbeidsgiveren slått det av.",
	"Copied. Paste it to whoever is helping you": "Kopiert. Lim den inn til den som hjelper deg",
	"Copy an error report": "Kopier en feilrapport",
	"It says what was tried and what the answers were. No names, titles, addresses or passwords.": "Den sier hva som ble prøvd, og hva svarene var. Ingen navn, titler, adresser eller passord.",
	"Use your own calendar": "Bruk din egen kalender",
	"Now, in this preview": "Nå, i denne forhåndsvisningen",
	"Open an {0} file and the whole app fills with your own events. On a Mac: Calendar, File, Export. The file stays in this browser.": "Åpne en {0}-fil, så fylles hele appen med dine egne hendelser. På en Mac: Kalender, Arkiv, Eksporter. Filen blir i denne nettleseren.",
	"iCloud, in the installed app": "iCloud, i den installerte appen",
	"This page is not allowed to talk to Apple, so the live connection only exists in the installed version. There you sign in once with an app-specific password, and every calendar in your iCloud appears, the ones shared with you included. Changes go both ways.": "Denne siden får ikke snakke med Apple, så den direkte koblingen finnes bare i den installerte versjonen. Der logger du på én gang med et appspesifikt passord, og så kommer alle kalenderne i iCloud, også de som er delt med deg. Endringer går begge veier.",
	"Keep looking around": "Se deg rundt videre",
	"Calendars and accounts": "Kalendere og kontoer",
	"Connect a calendar": "Koble til en kalender",
	"Anyone who finds this address can connect an Apple account of their own here. They do not see your calendars, but they use your server. To keep it for yourself, add ALLOWED_USERS in Cloudflare with your email address.": "Alle som finner denne adressen, kan koble til sin egen Apple-konto her. De ser ikke kalenderne dine, men de bruker serveren din. Vil du ha den for deg selv, legger du til ALLOWED_USERS i Cloudflare med e-postadressen din.",
	"{0}. {1}, {2} on this device.": "{0}. {1}, {2} på denne enheten.",
	"Signed out. This device is cleared": "Logget ut. Denne enheten er tømt",
	"Signed out. Calendars that are only on this device are still here": "Logget ut. Kalendere som bare finnes på denne enheten, ligger her fortsatt",
	"Your settings, links and own calendars are on your server, and come back when you sign in again.": "Innstillingene, lenkene og de egne kalenderne dine ligger på serveren din, og kommer tilbake når du logger inn igjen.",
	"Do you use Eventide on another device? Sign in the same way here, and your settings, links and own calendars come along.": "Bruker du Eventide på en annen enhet? Logg inn på samme måte her, så kommer innstillingene, lenkene og de egne kalenderne dine med.",
	"The same on all your devices": "Likt på alle enhetene dine",
	"Up to date, but links and settings do not go along": "Oppdatert, men lenker og innstillinger følger ikke med",
	"this device": "denne enheten",
	"Windows PC": "Windows-PC",
	"Another device": "En annen enhet",
	"{0}, in the browser": "{0}, i nettleseren",
	"No other device has reported in yet. Open Eventide on the others, and sign in the same way as here.": "Ingen andre enheter har meldt seg ennå. Åpne Eventide på dem, og logg inn på samme måte som her.",
	"settings, links and your own calendars": "innstillinger, lenker og egne kalendere",
	"Sign in the same way on another device, and they are there. Your server keeps them, encrypted. What is shown, how, and what you are notified of is up to each device.": "Logg inn på samme måte på en annen enhet, så er de der også. Serveren din oppbevarer dem kryptert. Hva som vises, hvordan, og hva du får varsler om, velger du på hver enhet.",
	"Each device has its own, and your server keeps nothing of it.": "Hver enhet har sitt eget, og serveren din oppbevarer ingenting av det.",
	"From now on they are the same on all your devices": "Fra nå av er det likt på alle enhetene dine",
	"From now on each device has its own": "Fra nå av har hver enhet sitt eget",
	"{0} came along from your other devices": "{0} kom med fra de andre enhetene dine",
	"Your settings came along from your other devices": "Innstillingene kom med fra de andre enhetene dine",
	"the settings": "innstillingene",
	"Keep the settings from here": "Behold innstillingene herfra",
	"Use the settings this device had before": "Bruk innstillingene denne enheten hadde før",
	"The settings from here apply from now on": "Innstillingene herfra gjelder fra nå av",
	"Your server is busy. Try again in a moment.": "Serveren din er opptatt. Prøv igjen om litt.",
	"That is too much to have on every device.": "Det er for mye til å ha på alle enhetene.",
	"This server cannot keep anything.": "Denne serveren kan ikke oppbevare noe.",
	"Yes, sign out and lose {0}": "Ja, logg ut og mist {0}",
	"Yes, sign out": "Ja, logg ut",
	"Sign out": "Logg ut",
	"Add Eventide to your Home Screen first, and connect from there: tap Share (behind the ••• button on newer iPhones), then Add to Home Screen. Safari and the Home Screen app do not share sign-ins.": "Legg Eventide på Hjem-skjermen først, og koble til derfra: Trykk på Del (bak •••-knappen på nyere iPhoner), og så på Legg til på Hjem-skjerm. Safari og appen på Hjem-skjermen deler ikke pålogging.",
	"Other calendars": "Andre kalendere",
	"Files are copied in once. They do not follow later changes.": "Filer kopieres inn én gang. De følger ikke med på senere endringer.",
	"{0} is not a calendar file. Look for one that ends in .ics.": "{0} er ikke en kalenderfil. Se etter en som slutter på .ics.",
	"{0} has no events in it.": "{0} har ingen hendelser i seg.",
	"You already have that one. It is called {0}.": "Den har du alt. Den heter {0}.",
	"Subscribed calendar": "Kalender fra lenke",
	"An event": "En hendelse",
	"A calendar": "En kalender",
	"that calendar": "den kalenderen",
	"“{0}”": "«{0}»",
	"{0}: {1} of {2}": "{0}: {1} av {2}",
	"{0} could not be saved: {1} does not allow it": "{0} kunne ikke lagres: {1} tillater det ikke",
	"{0} could not be saved: it is too large": "{0} kunne ikke lagres: Den er for stor",
	"{0} could not be saved: the calendar server said no ({1})": "{0} kunne ikke lagres: Kalenderserveren sa nei ({1})",
	"{0} was just changed on another device, so it was kept": "{0} ble nettopp endret på en annen enhet, så den er beholdt",
	"Delete anyway": "Slett likevel",
	"{0} had been deleted on another device. Your change brought it back": "{0} var slettet på en annen enhet. Endringen din fikk den tilbake",
	"{0} was also changed on another device. Your {1} was kept": "{0} ble også endret på en annen enhet. Beholdt fra deg: {1}",
	"{0} was also changed on another device. Both changes are in": "{0} ble også endret på en annen enhet. Begge endringene er med",
	"{0} is no longer there. {1} could not be sent": "{0} finnes ikke lenger. {1} kunne ikke sendes",
	"time¦of an event": "tidspunkt",
	"place¦of an event": "sted",
	"title¦of an event": "tittel",
	"notes¦of an event": "notater",
	"repeat¦of an event": "gjentakelse",
	"link¦of an event": "lenke",
	"status¦of an event": "status",
	"travel time¦of an event": "reisetid",
	"details¦of an event": "detaljer",
	"alerts¦of an event": "varsler",
	"This device is not connected to the internet.": "Denne enheten er ikke på nett.",
	"Your server took too long to answer. Try again in a moment.": "Serveren din brukte for lang tid på å svare. Prøv igjen om litt.",
	"Your server could not be reached. Check the connection and try again.": "Fikk ikke kontakt med serveren din. Sjekk nettet og prøv igjen.",
	"Your server does not answer": "Serveren din svarer ikke",
	"Something in front of your server answered instead of it, perhaps a sign-in page such as Cloudflare Access. Turn that off for this address.": "Noe foran serveren din svarte i stedet for den, kanskje en påloggingsside som Cloudflare Access. Slå det av for denne adressen.",
	"Something other than your Eventide server answered at this address ({0}).": "Noe annet enn Eventide-serveren din svarte på denne adressen ({0}).",
	"Something went wrong on the server.": "Noe gikk galt på serveren.",
	"Something went wrong while syncing.": "Noe gikk galt under synkroniseringen.",
	"This device has no room left for the calendars.": "Denne enheten har ikke plass til kalenderne.",
	"You are signed in, but this account has no calendars yet.": "Du er logget på, men denne kontoen har ingen kalendere ennå.",
	"That link could not be read.": "Lenken kunne ikke leses.",
	"An event keeps changing on the server.": "En hendelse endrer seg stadig på serveren.",
	"The calendar server is busy.": "Kalenderserveren er opptatt.",
	"The calendar server could not say.": "Kalenderserveren kunne ikke svare på det.",
	"The calendar server sent no calendars.": "Kalenderserveren sendte ingen kalendere.",
	"The calendar server sent something unreadable.": "Kalenderserveren sendte noe som ikke kan leses.",
	"The calendar server would not list the calendars ({0}).": "Kalenderserveren ville ikke vise kalenderne ({0}).",
	"The calendar server would not list the events ({0}).": "Kalenderserveren ville ikke vise hendelsene ({0}).",
	"The calendar server would not send the events ({0}).": "Kalenderserveren ville ikke sende hendelsene ({0}).",
	"Apple's calendar server": "Kalenderserveren til Apple",
	"The calendar server": "Kalenderserveren",
	"the calendar server": "kalenderserveren",
	"{0} did not answer in time. Try again in a minute.": "{0} svarte ikke i tide. Prøv igjen om et minutt.",
	"Your server could not reach {0}. Try again in a minute.": "Serveren din fikk ikke kontakt med {0}. Prøv igjen om et minutt.",
	"The server has no SESSION_SECRET, or it is shorter than 24 characters.": "Serveren mangler SESSION_SECRET, eller den er kortere enn 24 tegn.",
	"The calendar server pointed somewhere unexpected.": "Kalenderserveren viste til et uventet sted.",
	"The calendar server kept redirecting.": "Kalenderserveren sendte oss bare videre.",
	"The calendar server refused this account.": "Kalenderserveren avviste denne kontoen.",
	"The calendar server is busy. Wait a minute and try again.": "Kalenderserveren er opptatt. Vent et minutt og prøv igjen.",
	"The calendar server no longer accepts this password.": "Kalenderserveren godtar ikke dette passordet lenger.",
	"No calendar account was found at that address ({0}).": "Fant ingen kalenderkonto på den adressen ({0}).",
	"This account has no calendars that apps may read ({0}).": "Denne kontoen har ingen kalendere som apper får lese ({0}).",
	"That request did not come from the app.": "Forespørselen kom ikke fra appen.",
	"That is too large to send.": "Det er for stort til å sendes.",
	"That request could not be read.": "Forespørselen kunne ikke leses.",
	"Fill in both the email address and the password.": "Fyll inn både e-postadressen og passordet.",
	"This installation only accepts the accounts its owner listed.": "Denne installasjonen godtar bare kontoene eieren har ført opp.",
	"That calendar server is not allowed here.": "Den kalenderserveren er ikke tillatt her.",
	"The name or password was not accepted.": "Navnet eller passordet ble ikke godtatt.",
	"Apple did not accept that. Check the email address, or make a new app-specific password.": "Apple godtok det ikke. Sjekk e-postadressen, eller lag et nytt appspesifikt passord.",
	"Apple did not accept that. It has to be an app-specific password, which looks like xxxx-xxxx-xxxx-xxxx.": "Apple godtok det ikke. Det må være et appspesifikt passord, og det ser ut som xxxx-xxxx-xxxx-xxxx.",
	"That is not something this server passes on.": "Det sender ikke denne serveren videre.",
	"That address is outside your calendars.": "Den adressen ligger utenfor kalenderne dine.",
	"That address is outside your contacts.": "Den adressen ligger utenfor kontaktene dine.",
	"This sign-in may not read your contacts.": "Denne innloggingen får ikke lese kontaktene dine.",
	"No contacts were found for this account ({0}).": "Fant ingen kontakter på denne kontoen ({0}).",
	"Your contacts could not be read ({0}).": "Kontaktene dine kunne ikke leses ({0}).",
	"Whole calendars cannot be deleted from here.": "Hele kalendere kan ikke slettes herfra.",
	"Only single events can be read this way.": "Bare enkelthendelser kan leses slik.",
	"That is not a link this server can open. It should start with https:// or webcal://.": "Den lenken kan ikke serveren åpne. Den skal begynne med https:// eller webcal://.",
	"That link did not answer.": "Lenken svarte ikke.",
	"That link leads somewhere this server will not go.": "Lenken fører til et sted serveren ikke går.",
	"That link answered with an error ({0}).": "Lenken svarte med en feil ({0}).",
	"There is no calendar at that link. If it is a web page, look for its .ics or \"subscribe\" link.": "Det ligger ingen kalender på den lenken. Er det en nettside, så se etter en lenke som slutter på .ics eller heter «abonner».",
	"That link kept redirecting.": "Lenken sendte oss bare videre.",
	"That calendar is too large.": "Den kalenderen er for stor.",
	"Open the app over https. Over plain http the password could be read on the network.": "Åpne appen over https. Over vanlig http kan passordet leses på nettverket.",
	"Sign in again to keep syncing.": "Logg på igjen for å fortsette synkroniseringen.",
	"There is nothing at this address.": "Det er ingenting på denne adressen.",
	Home: "Hjem",
	Personal: "Privat",
	Work: "Jobb",
	"Stand-up": "Morgenmøte",
	Planning: "Planlegging",
	"Room 4": "Rom 4",
	"Design review": "Designmøte",
	"Bring the two layouts we disagreed about.\nBoard: https://example.com/board": "Ta med de to utkastene vi var uenige om.\nTavle: https://example.com/board",
	"One-to-one with Priya": "Samtale med Priya",
	"Focus time": "Fokustid",
	Choir: "Kor",
	"St Mark’s Hall": "Menighetshuset",
	"Swimming, Ella": "Svømming, Ella",
	"Eastbank Pool": "Østbadet",
	"Dinner at Mum and Dad’s": "Middag hos mamma og pappa",
	"☐ Bins out": "☐ Sette ut søppelet",
	Groceries: "Handle mat",
	"Run with Jonas": "Løpetur med Jonas",
	Climbing: "Klatring",
	Rockworks: "Klatrehallen",
	"Book club": "Bokklubb",
	"Nina’s": "Hos Nina",
	"☐ Pay the rent": "☐ Betale husleia",
	Mum: "Mamma",
	Dad: "Pappa",
	"{0}’s birthday": "Bursdag {0}",
	"Lunch with Maya": "Lunsj med Maya",
	"Corner Café": "Hjørnekafeen",
	"Concert in the harbour": "Konsert på havna",
	"Harbour Hall, Quay 4": "Havnehallen, Kai 4",
	"Tickets are in Nora’s mail. Doors at 18:30.": "Billettene ligger i e-posten til Nora. Dørene åpner 18:30.",
	Dentist: "Tannlege",
	"Dr Lindsay, Mill Street 12": "Dr. Lindsay, Møllegata 12",
	"Park Road 1": "Parkveien 1",
	"☐ Return the parcel": "☐ Levere pakken",
	"Parents’ evening": "Foreldremøte",
	"Hillside School": "Bakken skole",
	"Call Theo": "Ringe Theo",
	"Film night": "Filmkveld",
	Cabin: "Hyttetur",
	"Lake house": "Hytta ved vannet",
	"Bring: lamp oil, skis, the good knife.": "Ta med: lampeolje, ski, den gode kniven.",
	"Drive up": "Kjøre opp",
	"☐ Book train tickets": "☐ Bestille togbilletter",
	"Board games with the Parkers": "Brettspill med naboene",
	"Workshop: onboarding": "Workshop: nyansatte",
	"Studio B": "Studio B",
	"Client call, Marlow": "Kundemøte, Marlow",
	Haircut: "Frisør",
	"Quarterly numbers": "Kvartalstall",
	"Dinner with Theo and Nina": "Middag med Theo og Nina",
	"Trattoria Uno": "Trattoria Uno",
	"Trip to Porto": "Tur til Porto",
	"Hotel is booked. Train 08:05.": "Hotellet er bestilt. Tog 08:05.",
	"Ella’s recital": "Elevkonsert, Ella",
	"Music school": "Musikkskolen",
	"Coffee with Jonas": "Kaffe med Jonas",
	"Winter break": "Vinterferie",
	Lisbon: "Lisboa",
	"Flights 06:45 out, 21:10 home.": "Fly 06:45 ut, 21:10 hjem.",
	"Lunch with Theo": "Lunsj med Theo",
	"Coffee with Nina": "Kaffe med Nina",
	"Dinner with Maya": "Middag med Maya",
	"Walk with Sam": "Tur med Sam",
	"Moved into the new flat": "Flyttet inn i ny leilighet",
	"Pizza on the floor.": "Pizza på gulvet.",
	"Dinner with Theo": "Middag med Theo",
	"First snow walk": "Første tur i snøen",
	"Budget review": "Budsjettmøte",
	"Client call": "Kundemøte",
	Interview: "Intervju",
	Roadmap: "Veikart",
	"Team lunch": "Teamlunsj",
	"Press check": "Trykkerimøte",
	Retrospective: "Oppsummering",
	"Supplier visit": "Leverandørbesøk",
	Training: "Kurs",
	"Coffee with Maya": "Kaffe med Maya",
	Physio: "Fysio",
	Yoga: "Yoga",
	"Lunch with Nina": "Lunsj med Nina",
	Library: "Biblioteket",
	"Football with Jonas": "Fotball med Jonas",
	"Drinks with Priya": "Et glass med Priya",
	"Bike service": "Sykkelservice",
	Vet: "Dyrlege",
	Brunch: "Brunsj",
	Playground: "Lekeplassen",
	Museum: "Museum",
	Garden: "Hagearbeid",
	"Dinner with the Parkers": "Middag med naboene",
	Market: "Torghandel",
	Cinema: "Kino",
	Hike: "Fjelltur",
	"Paint the hall": "Male gangen",
	"Flea market": "Loppemarked",
	"Old Square": "Gamle torg",
	Copenhagen: "København",
	Helsinki: "Helsingfors",
	"Reykjavík": "Reykjavik",
	Brussels: "Brussel",
	Vienna: "Wien",
	Prague: "Praha",
	Warsaw: "Warszawa",
	Rome: "Roma",
	Athens: "Athen",
	Bucharest: "Bucuresti",
	Moscow: "Moskva",
	Cairo: "Kairo",
	"Mexico City": "Mexico by",
	"Hong Kong": "Hongkong",
	Europe: "Europa",
	America: "Amerika",
	Africa: "Afrika",
	Atlantic: "Atlanterhavet",
	Pacific: "Stillehavet"
};
// src/core/words.ts
/**
* The app in more than one language.
*
* English is written where it is used, as tr`Moved to ${day}`, and is at the same time the key to every other language. What a
* book does not have is shown in English; test/words.test.ts sees to it that nothing is missing.
*/
/** Whatever is said with tr() is said anew when this changes. */
var lang = a("en");
var BOOKS = {
	en: null,
	nb: NB
};
/** After this sign comes what a word is about, where one word in English is two in another language: "None¦alert". */
var ABOUT = "¦";
var bare$1 = (key) => {
	const i = key.indexOf(ABOUT);
	return i < 0 ? key : key.slice(0, i);
};
/** A sentence can end in a short form that has a full stop of its own: "until 3 Jan.." has one too many. */
var fill = (s, args) => args.length ? s.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)] ?? "")).replace(/([^.])\.\.(?!\.)/g, "$1.") : s;
var keyOf = (s) => typeof s === "string" ? s : s.reduce((a, x, i) => `${a}{${i - 1}}${x}`);
function tr(s, ...args) {
	const key = keyOf(typeof s === "string" ? s : s.map((x, i) => x ?? s.raw[i]));
	return fill(BOOKS[lang.value]?.[key] ?? bare$1(key), args);
}
// src/core/caldav.ts
var D = "DAV:";
var C = "urn:ietf:params:xml:ns:caldav";
var S = "http://calendarserver.org/ns/";
var A = "http://apple.com/ns/ical/";
var HEAD$1 = "<?xml version=\"1.0\" encoding=\"utf-8\"?>";
var NS$1 = `xmlns:d="${D}" xmlns:c="${C}" xmlns:s="${S}" xmlns:a="${A}"`;
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
var day = (ms) => `${new Date(ms).toISOString().slice(0, 10).replace(/-/g, "")}T000000Z`;
/** The bodies of the questions. */
var question = {
	calendars: `${HEAD$1}<d:propfind ${NS$1}><d:prop><d:resourcetype/><d:displayname/><d:sync-token/><d:current-user-privilege-set/><s:getctag/><s:source/><s:invite/><a:calendar-color/><a:calendar-order/><c:supported-calendar-component-set/></d:prop></d:propfind>`,
	changes: (token) => `${HEAD$1}<d:sync-collection ${NS$1}><d:sync-token>${esc(token)}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`,
	versions: `${HEAD$1}<d:propfind ${NS$1}><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>`,
	/** `who`: also who wrote them, as Apple's own apps ask. */
	events: (hrefs, who = false) => `${HEAD$1}<c:calendar-multiget ${NS$1}><d:prop><d:getetag/><c:calendar-data/>${who ? "<s:created-by/><s:updated-by/>" : ""}</d:prop>${hrefs.map((h) => `<d:href>${h}</d:href>`).join("")}</c:calendar-multiget>`,
	between: (from, to) => `${HEAD$1}<c:calendar-query ${NS$1}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${day(from)}" end="${day(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`
};
var all = (e) => Array.from(e?.children ?? []);
var kids = (e, ns, name) => all(e).filter((c) => c.localName === name && c.namespaceURI === ns);
var code = (e) => Number(/\s(\d{3})\b/.exec(` ${e?.textContent ?? ""}`)?.[1] ?? 0);
/** One spelling per address, so the same event is never mistaken for two. Servers may answer with full URLs, even on another host. */
function pathOf(href) {
	return new URL(href.trim(), "https://calendar.invalid").pathname.split("/").map((s) => {
		try {
			return encodeURIComponent(decodeURIComponent(s));
		} catch {
			return s;
		}
	}).join("/");
}
/**
* Cloudflare marks the version of what it packs anew as a weak one, W/"abc". The calendar server knows it as "abc", and would take
* an edit of W/"abc" for one that was made from something it never had.
*/
var strong = (tag) => tag?.trim().replace(/^W\//, "") || void 0;
/** Null when it is no answer of a calendar server at all. */
function answers(root) {
	if (!root || root.localName !== "multistatus") return null;
	return {
		items: kids(root, D, "response").map((r) => {
			const props = kids(r, D, "propstat").filter((p) => {
				const s = code(kids(p, D, "status")[0]);
				return !s || s >= 200 && s < 300;
			}).flatMap((p) => all(kids(p, D, "prop")[0]));
			return {
				href: pathOf(kids(r, "DAV:", "href")[0]?.textContent ?? ""),
				status: code(kids(r, D, "status")[0]),
				prop: (ns, name) => props.find((x) => x.localName === name && x.namespaceURI === ns)
			};
		}),
		token: kids(root, "DAV:", "sync-token")[0]?.textContent?.trim() || void 0
	};
}
var etagOf = (i) => strong(i.prop(D, "getetag")?.textContent);
var isGone = (i) => i.status === 404 || i.status === 410;
function readCalendar(i, home, n, fallback) {
	if (i.href === home) return null;
	const types = all(i.prop(D, "resourcetype")).map((x) => x.localName);
	const linked = types.includes("subscribed");
	if (!types.includes("calendar") && !linked) return null;
	const comps = all(i.prop(C, "supported-calendar-component-set"));
	if (comps.length && !comps.some((x) => x.getAttribute("name")?.toUpperCase() === "VEVENT")) return null;
	const text = (ns, name) => i.prop(ns, name)?.textContent?.trim() ?? "";
	const rights = i.prop(D, "current-user-privilege-set");
	const may = rights ? all(rights).flatMap((x) => all(x).map((y) => y.localName)) : ["all"];
	const users = i.prop(S, "invite");
	const nameIn = (e) => {
		const name = kids(e, S, "common-name")[0]?.textContent?.trim();
		return name && !name.includes("@") ? name : "";
	};
	const guests = kids(users, S, "user").filter((u) => kids(u, S, "invite-accepted").length);
	const mine = types.includes("shared");
	const shared = mine || types.includes("shared-owner") || guests.length > 0;
	const owner = mine ? nameIn(kids(users, S, "organizer")[0]) : guests.map(nameIn).filter(Boolean).slice(0, 3).join(", ");
	const source = all(i.prop(S, "source")).find((x) => x.localName === "href")?.textContent?.trim();
	if (linked && !source) return null;
	return {
		cal: {
			id: `ic:${i.href}`,
			name: text("DAV:", "displayname") || tr`Calendar`,
			color: /^#[0-9a-f]{6}/i.exec(text("http://apple.com/ns/ical/", "calendar-color"))?.[0].toLowerCase() ?? fallback,
			source: linked ? "feed" : "icloud",
			url: linked ? source : i.href.endsWith("/") ? i.href : `${i.href}/`,
			readOnly: linked || !may.some((x) => [
				"all",
				"write",
				"write-content",
				"bind"
			].includes(x)),
			shared,
			owner: owner || void 0,
			order: Number(text("http://apple.com/ns/ical/", "calendar-order")) || n
		},
		ctag: text("http://calendarserver.org/ns/", "getctag") || void 0,
		token: text("DAV:", "sync-token") || void 0
	};
}
var readCalendars = (items, home, color) => ({
	list: items.map((i, n) => readCalendar(i, pathOf(home), n, color(n))).filter((x) => !!x),
	unclear: items.filter((i) => !i.prop("DAV:", "resourcetype") && !isGone(i)).map((i) => i.href)
});
/** Apple's servers know who last changed something in a shared calendar. */
function authorOf(i) {
	for (const e of [i.prop(S, "updated-by"), i.prop(S, "created-by")]) {
		if (!e) continue;
		const say = (name) => kids(e, "http://calendarserver.org/ns/", name)[0]?.textContent?.trim() ?? "";
		const name = [say("first-name"), say("last-name")].filter(Boolean).join(" ") || say("common-name");
		const at = (kids(e, "DAV:", "href")[0]?.textContent ?? "").trim().replace(/^mailto:/i, "");
		if (name || at) return {
			name: name.includes("@") ? "" : name,
			at
		};
	}
}
var eventsIn = (items) => items.flatMap((i) => {
	const ics = i.prop(C, "calendar-data")?.textContent;
	const etag = etagOf(i);
	const by = authorOf(i);
	return ics && etag ? [{
		href: i.href,
		etag,
		ics,
		...by && { by }
	}] : [];
});
/** One page of what changed. `more`: the server cut the list short. Null when something happened that it does not explain: the full list will tell. */
function changesIn(items, url) {
	const out = {
		changed: [],
		gone: [],
		more: false
	};
	for (const i of items) {
		if (i.href.replace(/\/$/, "") === url.replace(/\/$/, "")) {
			if (i.status === 507) out.more = true;
			continue;
		}
		if (isGone(i)) out.gone.push(i.href);
		else {
			const e = etagOf(i);
			if (!e) return null;
			out.changed.push([i.href, e]);
		}
	}
	return out;
}
/** Every event's address and version. One the server is unsure about has an empty version: it is there, and has to be asked for. */
function versionsIn(items) {
	const out = /* @__PURE__ */ new Map();
	for (const i of items) if (!isGone(i) && !i.href.endsWith("/") && !all(i.prop("DAV:", "resourcetype")).length) out.set(i.href, etagOf(i) ?? "");
	return out;
}
// src/core/cal.ts
function toDay(y, m, d) {
	y += Math.floor((m - 1) / 12);
	m = ((m - 1) % 12 + 12) % 12 + 1;
	const yy = m <= 2 ? y - 1 : y;
	const era = Math.floor(yy / 400);
	const yoe = yy - era * 400;
	const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
	const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
	return era * 146097 + doe - 719468;
}
function fromDay(n) {
	const z = n + 719468;
	const era = Math.floor(z / 146097);
	const doe = z - era * 146097;
	const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
	const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
	const mp = Math.floor((5 * doy + 2) / 153);
	const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
	const m = mp + (mp < 10 ? 3 : -9);
	return {
		y: yoe + era * 400 + (m <= 2 ? 1 : 0),
		m,
		d
	};
}
/** Weekday with Monday = 0 … Sunday = 6. */
var dow = (n) => ((n + 3) % 7 + 7) % 7;
var isLeap = (y) => y % 4 === 0 && y % 100 !== 0 || y % 400 === 0;
var daysInMonth = (y, m) => toDay(y, m + 1, 1) - toDay(y, m, 1);
var DAY_MS = 864e5;
var isoDate = (n) => {
	const { y, m, d } = fromDay(n);
	return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
// src/core/ics.ts
/**
* The text of a calendar file. They should be in UTF-8, but older exports often are not: a file without a single letter
* beyond ASCII that makes sense as UTF-8, and with some that do not, was written in another way.
*/
function decodeIcs(bytes, charset = "") {
	if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le").decode(bytes);
	if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be").decode(bytes);
	const s = new TextDecoder().decode(bytes);
	if (!/\ufffd/.test(s) || /[^\x00-\x7f\ufffd]/.test(s)) return s;
	try {
		return new TextDecoder(charset && !/^(?:utf-?8|us-ascii)$/i.test(charset) ? charset : "windows-1252").decode(bytes);
	} catch {
		return s;
	}
}
function parseICS(text) {
	const lines = text.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
	const root = {
		name: "ROOT",
		props: [],
		comps: []
	};
	const stack = [root];
	for (const line of lines) {
		if (!line.trim()) continue;
		const p = parseLine(line);
		if (!p) continue;
		const top = stack[stack.length - 1];
		if (p.name === "BEGIN") {
			const c = {
				name: p.value.trim().toUpperCase(),
				props: [],
				comps: []
			};
			top.comps.push(c);
			stack.push(c);
		} else if (p.name === "END") {
			const name = p.value.trim().toUpperCase();
			const at = stack.map((c) => c.name).lastIndexOf(name);
			if (at > 0) stack.length = at;
		} else top.props.push(p);
	}
	return root.comps;
}
function parseLine(line) {
	let i = 0;
	while (i < line.length && line[i] !== ";" && line[i] !== ":") i++;
	if (i === line.length) return null;
	const name = line.slice(0, i).toUpperCase();
	const params = {};
	while (line[i] === ";") {
		let j = i + 1;
		while (j < line.length && line[j] !== "=" && line[j] !== ":" && line[j] !== ";") j++;
		const key = line.slice(i + 1, j).toUpperCase();
		const values = [];
		if (line[j] === "=") do {
			j++;
			if (line[j] === "\"") {
				const end = line.indexOf("\"", j + 1);
				if (end < 0) return null;
				values.push(line.slice(j + 1, end));
				j = end + 1;
			} else {
				let k = line.startsWith("tzone://", j) ? j + 8 : j;
				while (k < line.length && line[k] !== "," && line[k] !== ";" && line[k] !== ":") k++;
				values.push(line.slice(j, k));
				j = k;
			}
		} while (line[j] === ",");
		params[key] = values;
		i = j;
	}
	if (line[i] !== ":") return null;
	return {
		name,
		params,
		value: line.slice(i + 1)
	};
}
function serialize(comp) {
	const out = [];
	const walk = (c) => {
		out.push(`BEGIN:${c.name}`);
		for (const p of c.props) {
			let head = p.name;
			for (const [k, vs] of Object.entries(p.params)) head += `;${k}=${vs.map((v) => /[:;,]/.test(v) ? `"${v}"` : v).join(",")}`;
			out.push(fold(`${head}:${p.value}`));
		}
		c.comps.forEach(walk);
		out.push(`END:${c.name}`);
	};
	walk(comp);
	return out.join("\r\n") + "\r\n";
}
var enc = new TextEncoder();
/** Lines are limited to 75 octets; never split a multi-byte character. */
function fold(line) {
	if (line.length <= 60 || line.length <= 75 && enc.encode(line).length <= 75) return line;
	let out = "";
	let size = 0;
	for (const ch of line) {
		const n = ch.charCodeAt(0) < 128 ? 1 : enc.encode(ch).length;
		if (size + n > 74) {
			out += "\r\n ";
			size = 1;
		}
		out += ch;
		size += n;
	}
	return out;
}
var unescapeText = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => c === "n" || c === "N" ? "\n" : c);
var escapeText = (s) => s.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
var prop = (c, name) => c.props.find((p) => p.name === name);
var text = (c, name) => unescapeText(prop(c, name)?.value ?? "");
function setProp(c, name, value, params = {}) {
	const at = c.props.findIndex((p) => p.name === name);
	if (value === null) {
		c.props = c.props.filter((p) => p.name !== name);
		return;
	}
	const next = {
		name,
		params,
		value
	};
	if (at < 0) c.props.push(next);
	else {
		c.props[at] = next;
		c.props = c.props.filter((p, i) => p.name !== name || i === at);
	}
}
/** ISO 8601 durations as used by iCalendar, in minutes. */
function parseDuration(s) {
	const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s.trim());
	if (!m) return 0;
	const min = +(m[2] ?? 0) * 10080 + +(m[3] ?? 0) * 1440 + +(m[4] ?? 0) * 60 + +(m[5] ?? 0) + +(m[6] ?? 0) / 60;
	return m[1] === "-" ? -min : min;
}
var RE_TIME = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/;
function readWhen(p) {
	const m = RE_TIME.exec(p.value.trim());
	if (!m) return null;
	return {
		ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), Math.min(59, +(m[6] ?? 0))),
		allDay: m[4] === void 0,
		tz: m[7] ? "UTC" : p.params.TZID?.[0]
	};
}
// src/core/guests.ts
/** Apple writes people as /1234567890/principal/, or with that number in base64 after an "a": /aMTIzNDU2Nzg5MA/principal/ */
function numberIn(address) {
	const [, first = ""] = address.split("/");
	if (/^\d+$/.test(first)) return first;
	try {
		return /^\d{5,}/.exec(atob(first.slice(1).replace(/-/g, "+").replace(/_/g, "/")))?.[0] ?? "";
	} catch {
		return "";
	}
}
function isMe(p, me) {
	if (p.email.toLowerCase() === me.user.toLowerCase()) return true;
	const mine = numberIn(me.home ?? "");
	return !!mine && numberIn(p.at) === mine;
}
/** Null when nobody else has to do with it. */
function partyOf(ev, me) {
	const host = ev.people.find((p) => p.organizer);
	const invited = !!host && !isMe(host, me) && ev.people.some((p) => isMe(p, me));
	const guests = ev.people.filter((p) => !p.organizer && !isMe(p, me)).length;
	return invited || guests ? {
		guests,
		host: invited ? host : null
	} : null;
}
// src/core/rrule.ts
/** Recurrence rules (RFC 5545) on day numbers, able to jump straight to a window. */
var WD = [
	"MO",
	"TU",
	"WE",
	"TH",
	"FR",
	"SA",
	"SU"
];
function parseRule(s) {
	const kv = {};
	for (const part of s.trim().split(";")) {
		const [k, v] = part.split("=");
		if (k && v) kv[k.toUpperCase()] = v.toUpperCase();
	}
	const freq = kv.FREQ;
	if (![
		"DAILY",
		"WEEKLY",
		"MONTHLY",
		"YEARLY",
		"HOURLY",
		"MINUTELY",
		"SECONDLY"
	].includes(freq)) return null;
	const nums = (k) => kv[k] ? kv[k].split(",").map(Number).filter((n) => Number.isFinite(n)) : [];
	return {
		freq,
		interval: Math.max(1, Number(kv.INTERVAL) || 1),
		count: kv.COUNT ? Number(kv.COUNT) : void 0,
		until: kv.UNTIL,
		byday: (kv.BYDAY ?? "").split(",").map((x) => /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(x)).filter((m) => !!m).map((m) => ({
			n: Number(m[1] ?? 0),
			wd: WD.indexOf(m[2])
		})),
		bymonthday: nums("BYMONTHDAY"),
		bymonth: nums("BYMONTH"),
		bysetpos: nums("BYSETPOS"),
		byyearday: nums("BYYEARDAY"),
		byweekno: nums("BYWEEKNO"),
		wkst: Math.max(0, WD.indexOf(kv.WKST ?? "MO"))
	};
}
function formatRule(r) {
	const p = [`FREQ=${r.freq}`];
	if (r.interval > 1) p.push(`INTERVAL=${r.interval}`);
	if (r.count) p.push(`COUNT=${r.count}`);
	else if (r.until) p.push(`UNTIL=${r.until}`);
	if (r.bymonth.length) p.push(`BYMONTH=${r.bymonth}`);
	if (r.byweekno.length) p.push(`BYWEEKNO=${r.byweekno}`);
	if (r.byyearday.length) p.push(`BYYEARDAY=${r.byyearday}`);
	if (r.bymonthday.length) p.push(`BYMONTHDAY=${r.bymonthday}`);
	if (r.byday.length) p.push(`BYDAY=${r.byday.map((d) => `${d.n || ""}${WD[d.wd]}`)}`);
	if (r.bysetpos.length) p.push(`BYSETPOS=${r.bysetpos}`);
	if (r.wkst) p.push(`WKST=${WD[r.wkst]}`);
	return p.join(";");
}
var uniq = (a) => [...new Set(a)].sort((x, y) => x - y);
function pick(set, pos) {
	if (!pos.length) return set;
	return uniq(pos.map((p) => set[p > 0 ? p - 1 : set.length + p]).filter((v) => v !== void 0));
}
function nthDays(first, len, by) {
	const out = [];
	for (const { n, wd } of by) {
		const start = first + (wd - dow(first) + 7) % 7;
		if (n === 0) for (let d = start; d < first + len; d += 7) out.push(d);
		else {
			const total = Math.floor((first + len - 1 - start) / 7) + 1;
			const i = n > 0 ? n - 1 : total + n;
			if (i >= 0 && i < total) out.push(start + i * 7);
		}
	}
	return uniq(out);
}
var monthDays = (first, len, by) => uniq(by.map((d) => d > 0 ? d : len + d + 1).filter((d) => d >= 1 && d <= len).map((d) => first + d - 1));
/** All candidate days in the k-th period counted from the start of the series. */
function period(r, start, k) {
	const s = fromDay(start);
	if (r.freq === "DAILY") {
		const d = start + k * r.interval;
		const { m, d: md, y } = fromDay(d);
		return {
			days: (!r.bymonth.length || r.bymonth.includes(m)) && (!r.bymonthday.length || r.bymonthday.some((x) => (x > 0 ? x : daysInMonth(y, m) + x + 1) === md)) && (!r.byday.length || r.byday.some((x) => x.wd === dow(d))) ? [d] : [],
			begin: d
		};
	}
	if (r.freq === "WEEKLY") {
		const week = start - (dow(start) - r.wkst + 7) % 7 + k * r.interval * 7;
		let days = uniq((r.byday.length ? r.byday.map((x) => x.wd) : [dow(start)]).map((wd) => week + (wd - r.wkst + 7) % 7));
		if (r.bymonth.length) days = days.filter((d) => r.bymonth.includes(fromDay(d).m));
		return {
			days: pick(days, r.bysetpos),
			begin: week
		};
	}
	if (r.freq === "MONTHLY") {
		const first = toDay(s.y, s.m + k * r.interval, 1);
		const { y, m } = fromDay(first);
		const len = daysInMonth(y, m);
		if (r.bymonth.length && !r.bymonth.includes(m)) return {
			days: [],
			begin: first
		};
		let days;
		if (r.byday.length) {
			days = nthDays(first, len, r.byday);
			if (r.bymonthday.length) {
				const md = new Set(monthDays(first, len, r.bymonthday));
				days = days.filter((d) => md.has(d));
			}
		} else days = monthDays(first, len, r.bymonthday.length ? r.bymonthday : [s.d]);
		return {
			days: pick(days, r.bysetpos),
			begin: first
		};
	}
	const y = s.y + k * r.interval;
	const jan1 = toDay(y, 1, 1);
	const len = isLeap(y) ? 366 : 365;
	let days = [];
	if (r.byyearday.length) {
		days = monthDays(jan1, len, r.byyearday);
		if (r.bymonth.length) days = days.filter((d) => r.bymonth.includes(fromDay(d).m));
		if (r.byday.length) days = days.filter((d) => r.byday.some((x) => x.wd === dow(d)));
	} else if (r.byweekno.length) {
		const w0 = jan1 - (dow(jan1) - r.wkst + 7) % 7;
		const week1 = jan1 - w0 >= 4 ? w0 + 7 : w0;
		const n0 = toDay(y + 1, 1, 1);
		const nw = n0 - (dow(n0) - r.wkst + 7) % 7;
		const weeks = ((n0 - nw >= 4 ? nw + 7 : nw) - week1) / 7;
		const wds = r.byday.length ? r.byday.map((x) => x.wd) : [dow(start)];
		for (const w of r.byweekno) {
			const i = w > 0 ? w : weeks + w + 1;
			if (i >= 1 && i <= weeks) for (const wd of wds) days.push(week1 + (i - 1) * 7 + (wd - r.wkst + 7) % 7);
		}
		days = uniq(days);
	} else if (r.byday.length && !r.bymonth.length && !r.bymonthday.length) days = nthDays(jan1, len, r.byday);
	else {
		const months = r.bymonth.length ? r.bymonth : r.bymonthday.length ? [
			1,
			2,
			3,
			4,
			5,
			6,
			7,
			8,
			9,
			10,
			11,
			12
		] : [s.m];
		for (const m of months) {
			const first = toDay(y, m, 1);
			const ml = daysInMonth(y, m);
			if (r.byday.length) {
				let ds = nthDays(first, ml, r.byday);
				if (r.bymonthday.length) {
					const md = new Set(monthDays(first, ml, r.bymonthday));
					ds = ds.filter((d) => md.has(d));
				}
				days.push(...ds);
			} else days.push(...monthDays(first, ml, r.bymonthday.length ? r.bymonthday : [s.d]));
		}
		days = uniq(days);
	}
	return {
		days: pick(days, r.bysetpos),
		begin: jan1
	};
}
var SPAN = {
	DAILY: 1,
	WEEKLY: 7,
	MONTHLY: 28,
	YEARLY: 365
};
/**
* Days on which the series falls between `from` and `to` (inclusive). `accept` lets the
* caller apply UNTIL precisely; returning false ends the series.
*/
function expandRule(r, start, from, to, accept = () => true) {
	if (!(r.freq in SPAN)) return start >= from && start <= to && accept(start) ? [start] : [];
	const out = [];
	let left = r.count ?? 1e400;
	if (!accept(start)) return out;
	if (start > to) return out;
	if (start >= from) out.push(start);
	if (--left <= 0) return out;
	let k = 0;
	if (r.count === void 0 && from > start) {
		const longest = {
			DAILY: 1,
			WEEKLY: 7,
			MONTHLY: 31,
			YEARLY: 366
		}[r.freq];
		k = Math.max(0, Math.floor((from - start) / (longest * r.interval)) - 2);
	}
	let empty = 0;
	for (;; k++) {
		const { days, begin } = period(r, start, k);
		if (begin > to + 7) break;
		empty = days.length ? 0 : empty + 1;
		if (empty > 2e3) break;
		for (const d of days) {
			if (d <= start) continue;
			if (d > to) return out;
			if (!accept(d)) return out;
			if (d >= from) out.push(d);
			if (--left <= 0) return out;
		}
	}
	return out;
}
// src/core/tz.ts
/** Time zones built on Intl, with cached transitions so conversion is plain arithmetic. */
var IntlZone = class {
	fmt;
	years = /* @__PURE__ */ new Map();
	id;
	constructor(id) {
		this.id = id;
		this.fmt = new Intl.DateTimeFormat("en-US", {
			timeZone: id,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			second: "numeric",
			era: "short"
		});
	}
	raw(utc) {
		const p = {};
		for (const part of this.fmt.formatToParts(utc)) p[part.type] = part.value;
		const year = p.era?.startsWith("B") ? 1 - +p.year : +p.year;
		return Date.UTC(year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(utc / 1e3) * 1e3;
	}
	build(year) {
		const start = Date.UTC(year, 0, 1);
		const end = Date.UTC(year + 1, 0, 1);
		const list = [{
			at: start,
			off: this.raw(start)
		}];
		const step = 5 * DAY_MS;
		let prev = start;
		let prevOff = list[0].off;
		for (let t = start + step; prev < end; t += step) {
			const at = Math.min(t, end);
			const off = this.raw(at);
			if (off !== prevOff) {
				let lo = prev;
				let hi = at;
				while (hi - lo > 6e4) {
					const mid = Math.floor((lo + hi) / 2 / 6e4) * 6e4;
					if (mid <= lo) break;
					if (this.raw(mid) === prevOff) lo = mid;
					else hi = mid;
				}
				if (hi < end) list.push({
					at: hi,
					off: this.raw(hi)
				});
				prevOff = off;
			}
			prev = at;
		}
		return list;
	}
	offset(utc) {
		const year = new Date(utc).getUTCFullYear();
		let list = this.years.get(year);
		if (!list) this.years.set(year, list = this.build(year));
		let off = list[0].off;
		for (let i = 1; i < list.length && list[i].at <= utc; i++) off = list[i].off;
		return off;
	}
};
var UTC = {
	id: "UTC",
	offset: () => 0
};
var zones = /* @__PURE__ */ new Map([["UTC", UTC]]);
function intlZone(id) {
	let z = zones.get(id);
	if (z === void 0) {
		try {
			z = new IntlZone(id);
		} catch {
			z = null;
		}
		zones.set(id, z);
	}
	return z;
}
/** Zone names Outlook and Exchange put in invitations. */
var WINDOWS = {
	"W. Europe Standard Time": "Europe/Berlin",
	"Romance Standard Time": "Europe/Paris",
	"Central Europe Standard Time": "Europe/Budapest",
	"Central European Standard Time": "Europe/Warsaw",
	"GMT Standard Time": "Europe/London",
	"Greenwich Standard Time": "Atlantic/Reykjavik",
	"E. Europe Standard Time": "Europe/Chisinau",
	"FLE Standard Time": "Europe/Helsinki",
	"GTB Standard Time": "Europe/Bucharest",
	"Russian Standard Time": "Europe/Moscow",
	"Turkey Standard Time": "Europe/Istanbul",
	"Israel Standard Time": "Asia/Jerusalem",
	"South Africa Standard Time": "Africa/Johannesburg",
	"Egypt Standard Time": "Africa/Cairo",
	"W. Central Africa Standard Time": "Africa/Lagos",
	"E. Africa Standard Time": "Africa/Nairobi",
	"Arabian Standard Time": "Asia/Dubai",
	"Arab Standard Time": "Asia/Riyadh",
	"Pakistan Standard Time": "Asia/Karachi",
	"India Standard Time": "Asia/Kolkata",
	"Bangladesh Standard Time": "Asia/Dhaka",
	"SE Asia Standard Time": "Asia/Bangkok",
	"Singapore Standard Time": "Asia/Singapore",
	"China Standard Time": "Asia/Shanghai",
	"Taipei Standard Time": "Asia/Taipei",
	"W. Australia Standard Time": "Australia/Perth",
	"Tokyo Standard Time": "Asia/Tokyo",
	"Korea Standard Time": "Asia/Seoul",
	"AUS Eastern Standard Time": "Australia/Sydney",
	"E. Australia Standard Time": "Australia/Brisbane",
	"Cen. Australia Standard Time": "Australia/Adelaide",
	"AUS Central Standard Time": "Australia/Darwin",
	"New Zealand Standard Time": "Pacific/Auckland",
	"Azores Standard Time": "Atlantic/Azores",
	"Cape Verde Standard Time": "Atlantic/Cape_Verde",
	"E. South America Standard Time": "America/Sao_Paulo",
	"Argentina Standard Time": "America/Buenos_Aires",
	"SA Eastern Standard Time": "America/Cayenne",
	"Greenland Standard Time": "America/Godthab",
	"Newfoundland Standard Time": "America/St_Johns",
	"Atlantic Standard Time": "America/Halifax",
	"SA Western Standard Time": "America/La_Paz",
	"Pacific SA Standard Time": "America/Santiago",
	"Eastern Standard Time": "America/New_York",
	"US Eastern Standard Time": "America/Indianapolis",
	"SA Pacific Standard Time": "America/Bogota",
	"Central Standard Time": "America/Chicago",
	"Central America Standard Time": "America/Guatemala",
	"Central Standard Time (Mexico)": "America/Mexico_City",
	"Canada Central Standard Time": "America/Regina",
	"Mountain Standard Time": "America/Denver",
	"US Mountain Standard Time": "America/Phoenix",
	"Pacific Standard Time": "America/Los_Angeles",
	"Alaskan Standard Time": "America/Anchorage",
	"Hawaiian Standard Time": "Pacific/Honolulu",
	"Afghanistan Standard Time": "Asia/Kabul",
	"Alberta Standard Time": "America/Edmonton",
	"Aleutian Standard Time": "America/Adak",
	"Altai Standard Time": "Asia/Barnaul",
	"Arabic Standard Time": "Asia/Baghdad",
	"Astrakhan Standard Time": "Europe/Astrakhan",
	"Aus Central W. Standard Time": "Australia/Eucla",
	"Azerbaijan Standard Time": "Asia/Baku",
	"Bahia Standard Time": "America/Bahia",
	"Belarus Standard Time": "Europe/Minsk",
	"Bougainville Standard Time": "Pacific/Bougainville",
	"British Columbia Standard Time": "America/Vancouver",
	"Caucasus Standard Time": "Asia/Yerevan",
	"Central Asia Standard Time": "Asia/Bishkek",
	"Central Brazilian Standard Time": "America/Cuiaba",
	"Central Pacific Standard Time": "Pacific/Guadalcanal",
	"Chatham Islands Standard Time": "Pacific/Chatham",
	"Cuba Standard Time": "America/Havana",
	"Easter Island Standard Time": "Pacific/Easter",
	"Eastern Standard Time (Mexico)": "America/Cancun",
	"Ekaterinburg Standard Time": "Asia/Yekaterinburg",
	"Fiji Standard Time": "Pacific/Fiji",
	"Georgian Standard Time": "Asia/Tbilisi",
	"Haiti Standard Time": "America/Port-au-Prince",
	"Iran Standard Time": "Asia/Tehran",
	"Jordan Standard Time": "Asia/Amman",
	"Kaliningrad Standard Time": "Europe/Kaliningrad",
	"Libya Standard Time": "Africa/Tripoli",
	"Line Islands Standard Time": "Pacific/Kiritimati",
	"Lord Howe Standard Time": "Australia/Lord_Howe",
	"Magadan Standard Time": "Asia/Magadan",
	"Magallanes Standard Time": "America/Punta_Arenas",
	"Manitoba Standard Time": "America/Winnipeg",
	"Marquesas Standard Time": "Pacific/Marquesas",
	"Mauritius Standard Time": "Indian/Mauritius",
	"Middle East Standard Time": "Asia/Beirut",
	"Montevideo Standard Time": "America/Montevideo",
	"Morocco Standard Time": "Africa/Casablanca",
	"Mountain Standard Time (Mexico)": "America/Mazatlan",
	"Myanmar Standard Time": "Asia/Yangon",
	"N. Central Asia Standard Time": "Asia/Novosibirsk",
	"Namibia Standard Time": "Africa/Windhoek",
	"Nepal Standard Time": "Asia/Kathmandu",
	"Norfolk Standard Time": "Pacific/Norfolk",
	"North Asia East Standard Time": "Asia/Irkutsk",
	"North Asia Standard Time": "Asia/Krasnoyarsk",
	"North Korea Standard Time": "Asia/Pyongyang",
	"Omsk Standard Time": "Asia/Omsk",
	"Pacific Standard Time (Mexico)": "America/Tijuana",
	"Paraguay Standard Time": "America/Asuncion",
	"Qyzylorda Standard Time": "Asia/Qyzylorda",
	"Russia Time Zone 10": "Asia/Srednekolymsk",
	"Russia Time Zone 11": "Asia/Kamchatka",
	"Russia Time Zone 3": "Europe/Samara",
	"Saint Pierre Standard Time": "America/Miquelon",
	"Sakhalin Standard Time": "Asia/Sakhalin",
	"Samoa Standard Time": "Pacific/Apia",
	"Sao Tome Standard Time": "Africa/Sao_Tome",
	"Saratov Standard Time": "Europe/Saratov",
	"South Sudan Standard Time": "Africa/Juba",
	"Sri Lanka Standard Time": "Asia/Colombo",
	"Sudan Standard Time": "Africa/Khartoum",
	"Syria Standard Time": "Asia/Damascus",
	"Tasmania Standard Time": "Australia/Hobart",
	"Tocantins Standard Time": "America/Araguaina",
	"Tomsk Standard Time": "Asia/Tomsk",
	"Tonga Standard Time": "Pacific/Tongatapu",
	"Transbaikal Standard Time": "Asia/Chita",
	"Turks And Caicos Standard Time": "America/Grand_Turk",
	"Ulaanbaatar Standard Time": "Asia/Ulaanbaatar",
	"Venezuela Standard Time": "America/Caracas",
	"Vladivostok Standard Time": "Asia/Vladivostok",
	"Volgograd Standard Time": "Europe/Volgograd",
	"W. Mongolia Standard Time": "Asia/Hovd",
	"West Asia Standard Time": "Asia/Tashkent",
	"West Bank Standard Time": "Asia/Hebron",
	"West Pacific Standard Time": "Pacific/Port_Moresby",
	"Yakutsk Standard Time": "Asia/Yakutsk",
	"Yukon Standard Time": "America/Whitehorse",
	"Coordinated Universal Time": "UTC",
	"tzone://Microsoft/Utc": "UTC"
};
/** Resolve a TZID from a calendar file. Falls back to the VTIMEZONE it came with. */
function zoneFor(tzid, vtimezone) {
	if (!tzid) return null;
	const name = tzid.replace(/^"|"$/g, "");
	if (/^(etc\/)?(utc|gmt|z|zulu|universal)$/i.test(name)) return UTC;
	const direct = intlZone(WINDOWS[name] ?? name);
	if (direct) return direct;
	const parts = name.split("/").filter(Boolean);
	for (let i = 1; i < parts.length; i++) {
		const z = parts.length - i >= 2 ? intlZone(parts.slice(i).join("/")) : null;
		if (z) return z;
	}
	return vtimezone ? new RuleZone(name, vtimezone) : null;
}
/** Offsets read from a VTIMEZONE block, for custom zone names nobody else knows. */
var RuleZone = class {
	id;
	rules = [];
	cache = /* @__PURE__ */ new Map();
	constructor(id, comp) {
		this.id = id;
		for (const c of comp.comps) {
			const get = (n) => c.props.find((p) => p.name === n)?.value ?? "";
			const o = /^([+-])(\d\d)(\d\d)(\d\d)?/.exec(get("TZOFFSETTO"));
			const f = /^([+-])(\d\d)(\d\d)(\d\d)?/.exec(get("TZOFFSETFROM"));
			const s = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?/.exec(get("DTSTART"));
			if (!o || !s) continue;
			const ms = (m) => (m[1] === "-" ? -1 : 1) * (+m[2] * 3600 + +m[3] * 60 + +(m[4] ?? 0)) * 1e3;
			const off = ms(o);
			const from = f ? ms(f) : off;
			const start = Date.UTC(+s[1], +s[2] - 1, +s[3], +s[4], +s[5]) - from;
			const rr = get("RRULE");
			const by = /BYDAY=([+-]?\d)(MO|TU|WE|TH|FR|SA|SU)/.exec(rr);
			this.rules.push({
				off,
				start,
				yearly: /FREQ=YEARLY/.test(rr) && !!by,
				month: +(/BYMONTH=(\d+)/.exec(rr)?.[1] ?? s[2]),
				nth: by ? +by[1] : void 0,
				wd: by ? [
					"MO",
					"TU",
					"WE",
					"TH",
					"FR",
					"SA",
					"SU"
				].indexOf(by[2]) : void 0
			});
		}
		this.rules.sort((a, b) => a.start - b.start);
	}
	build(year) {
		const out = [];
		for (const r of this.rules) {
			if (!r.yearly) {
				out.push({
					at: r.start,
					off: r.off
				});
				continue;
			}
			const base = new Date(r.start);
			for (const y of [
				year - 1,
				year,
				year + 1
			]) {
				if (y < base.getUTCFullYear()) continue;
				const first = Date.UTC(y, r.month - 1, 1);
				const len = (Date.UTC(y, r.month, 1) - first) / DAY_MS;
				const wd0 = (new Date(first).getUTCDay() + 6) % 7;
				let d = 1 + (r.wd - wd0 + 7) % 7;
				if (r.nth > 0) d += (r.nth - 1) * 7;
				else {
					while (d + 7 <= len) d += 7;
					d += (r.nth + 1) * 7;
				}
				const tod = (r.start % DAY_MS + DAY_MS) % DAY_MS;
				const dayShift = Math.floor(r.start / DAY_MS) - Math.floor(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()) / DAY_MS);
				out.push({
					at: first + (d - 1 + dayShift) * DAY_MS + tod,
					off: r.off
				});
			}
		}
		return out.sort((a, b) => a.at - b.at);
	}
	offset(utc) {
		if (!this.rules.length) return 0;
		const year = new Date(utc).getUTCFullYear();
		let list = this.cache.get(year);
		if (!list) this.cache.set(year, list = this.build(year));
		let off = list[0]?.off ?? 0;
		for (const t of list) if (t.at <= utc) off = t.off;
		return off;
	}
};
/** Wall-clock time in a zone, expressed as if it were UTC, to a real UTC instant. */
function wallToUtc(zone, wall) {
	const before = zone.offset(wall - DAY_MS);
	const after = zone.offset(wall + DAY_MS);
	if (before === after) return wall - before;
	const early = wall - before;
	if (zone.offset(early) === before) return early;
	const late = wall - after;
	if (zone.offset(late) === after) return late;
	return early;
}
var utcToWall = (zone, utc) => utc + zone.offset(utc);
var wallDay = (wall) => Math.floor(wall / DAY_MS);
var wallMinutes = (wall) => Math.floor((wall - Math.floor(wall / DAY_MS) * DAY_MS) / 6e4);
function deviceZoneId() {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	} catch {
		return "UTC";
	}
}
// src/core/merge.ts
/**
* When the same event was changed here and somewhere else, both sets of changes are kept wherever
* they touch different things. Where they touch the same thing, the change made here wins and the
* caller is told which part, so the person can be told too.
*/
/** Properties that only make sense together are taken together. */
var GROUP = {
	DTSTART: "time",
	DTEND: "time",
	DURATION: "time",
	LOCATION: "place",
	GEO: "place",
	"X-APPLE-STRUCTURED-LOCATION": "place",
	SUMMARY: "title",
	DESCRIPTION: "notes",
	RRULE: "repeat",
	EXRULE: "repeat",
	URL: "link",
	STATUS: "status",
	TRANSP: "status",
	"X-APPLE-TRAVEL-DURATION": "travel time",
	"X-APPLE-TRAVEL-START": "travel time"
};
[...new Set(Object.values(GROUP))];
var HOUSEKEEPING = /* @__PURE__ */ new Set([
	"DTSTAMP",
	"LAST-MODIFIED",
	"SEQUENCE",
	"CREATED",
	"UID",
	"RECURRENCE-ID"
]);
var idOf = (c) => prop(c, "RECURRENCE-ID")?.value ?? "";
var events = (root) => new Map((root?.comps ?? []).filter((c) => c.name === "VEVENT").map((c) => [idOf(c), c]));
var calendar = (ics) => ics ? parseICS(ics).find((c) => c.name === "VCALENDAR") : void 0;
/** From when to when, in whichever way it is written: with an end or a length, by one name of the zone or another. */
function times(c) {
	const s = start(c);
	if (!c || !s) return "";
	const e = prop(c, "DTEND");
	const w = e && readWhen(e);
	const [here, there] = [zoneFor(s.tz), zoneFor(w?.tz)];
	const end = !w ? s.ms + (prop(c, "DURATION") ? parseDuration(prop(c, "DURATION").value) * 6e4 : s.allDay ? DAY_MS : 0) : w.tz === s.tz ? w.ms : here && there ? utcToWall(here, wallToUtc(there, w.ms)) : `${w.ms} ${w.tz}`;
	return `${s.allDay ? "days" : here?.id ?? s.tz ?? ""} ${s.ms} ${end}`;
}
/** Says nothing that would not hold without it. */
var USUAL$1 = /* @__PURE__ */ new Set([
	"TRANSP:OPAQUE",
	"STATUS:CONFIRMED",
	"CLASS:PUBLIC",
	"PRIORITY:0"
]);
/** Parameters that change what a line means; the rest is small print. */
var TELLING = {
	ATTENDEE: "PARTSTAT",
	EXDATE: "TZID",
	RDATE: "TZID",
	TRIGGER: "RELATED"
};
/** The same without what servers add or rewrite on their own: private marks, parameters, the order of things. */
function gist(c) {
	const put = (p) => `${p.name}${p.params[TELLING[p.name] ?? ""]?.map((v) => `;${v}`) ?? ""}:${p.name === "RRULE" ? p.value.split(";").sort().join(";") : p.value}`;
	const own = c.props.filter((p) => !HOUSEKEEPING.has(p.name) && GROUP[p.name] !== "time" && (GROUP[p.name] || !p.name.startsWith("X-")));
	const alarms = c.comps.filter((x) => x.name === "VALARM").map((a) => a.props.filter((p) => ["TRIGGER", "ACTION"].includes(p.name)).map(put).sort().join());
	return [
		times(c),
		...own.map(put).filter((x) => !USUAL$1.has(x)).sort(),
		...alarms.sort()
	].join("\n");
}
/** True when two versions say the same thing, whatever the server did to the formatting. */
function sameEvent(a, b) {
	if (a === b) return true;
	const x = events(calendar(a));
	const y = events(calendar(b));
	return x.size === y.size && [...x].every(([id, c]) => !!y.get(id) && gist(c) === gist(y.get(id)));
}
var start = (c) => {
	const p = c && prop(c, "DTSTART");
	return p ? readWhen(p) : null;
};
// src/core/event.ts
/** VEVENT <-> model, expansion into occurrences, and edits that keep unknown data intact. */
/** Device zone for floating times; overridable so tests do not depend on the machine. */
var homeZone = zoneFor(deviceZoneId()) ?? UTC;
var setHomeZone = (id) => {
	homeZone = zoneFor(id) ?? UTC;
};
/** Says what a copy in another calendar was made from. */
var COPY = "X-EVENTIDE-COPY";
function parseResource(calId, href, ics) {
	const key = `${calId}\n${href}`;
	const root = parseICS(ics).find((c) => c.name === "VCALENDAR") ?? {
		name: "VCALENDAR",
		props: [],
		comps: []
	};
	const vtz = zonesIn(root);
	const events = root.comps.filter((c) => c.name === "VEVENT").map((c) => readEvent(c, key, calId, vtz)).filter((e) => !!e);
	const master = events.find((e) => e.recurrenceId === null) ?? null;
	for (const e of events) e.series = master?.rule ?? null;
	return {
		key,
		calId,
		root,
		master,
		overrides: events.filter((e) => e !== master)
	};
}
/** Whether a file is about several dates: by a rule, as a plain list, or because some were written out by themselves. */
var isSeries = (p) => !!p.master && (!!p.master.rule || p.master.rdates.length + p.overrides.length > 0);
var zonesIn = (root) => new Map(root.comps.filter((c) => c.name === "VTIMEZONE").map((c) => [prop(c, "TZID")?.value ?? "", c]));
var zoneOf$1 = (w, vtz) => w.tz ? zoneFor(w.tz, vtz.get(w.tz)) ?? homeZone : homeZone;
function readEvent(c, key, calId, vtz) {
	const ds = prop(c, "DTSTART");
	const start = ds && readWhen(ds);
	if (!start) return null;
	const zone = zoneOf$1(start, vtz);
	const utc = (w) => w.allDay ? w.ms : wallToUtc(zoneOf$1(w, vtz), w.ms);
	const startUtc = utc(start);
	let endUtc;
	let span;
	const de = prop(c, "DTEND");
	const end = de && readWhen(de);
	if (end) {
		endUtc = utc(end);
		span = start.allDay ? end.ms - start.ms : utcToWall(zone, endUtc) - start.ms;
	} else {
		const dur = prop(c, "DURATION");
		span = dur ? parseDuration(dur.value) * 6e4 : start.allDay ? DAY_MS : 0;
		endUtc = startUtc + span;
	}
	if (start.allDay) span = Math.max(DAY_MS, Math.round(span / DAY_MS) * DAY_MS);
	if (span < 0) span = 0;
	if (endUtc < startUtc) endUtc = startUtc;
	if (start.allDay) endUtc = startUtc + span;
	const list = (name) => c.props.filter((p) => p.name === name).flatMap((p) => p.value.split(",").map((v) => readWhen({
		...p,
		value: v.split("/")[0]
	}))).filter((w) => !!w).map((w) => start.allDay ? Math.floor(w.ms / DAY_MS) * DAY_MS : w.allDay ? wallToUtc(zone, w.ms + start.ms % DAY_MS) : utc(w));
	const rid = prop(c, "RECURRENCE-ID");
	const ridWhen = rid && readWhen(rid);
	const rr = prop(c, "RRULE");
	const geo = readGeo(c);
	return {
		key,
		calId,
		uid: prop(c, "UID")?.value ?? key,
		title: text(c, "SUMMARY").trim(),
		place: text(c, "LOCATION").trim(),
		notes: text(c, "DESCRIPTION"),
		url: prop(c, "URL")?.value ?? "",
		allDay: start.allDay,
		start,
		span,
		startUtc,
		endUtc,
		rule: rr ? parseRule(rr.value) : null,
		series: null,
		exdates: new Set(list("EXDATE")),
		rdates: list("RDATE"),
		recurrenceId: ridWhen ? ridWhen.allDay ? ridWhen.ms : utc(ridWhen) : null,
		status: {
			TENTATIVE: "tentative",
			CANCELLED: "cancelled"
		}[(prop(c, "STATUS")?.value ?? "").toUpperCase()] ?? "confirmed",
		free: prop(c, "TRANSP")?.value.toUpperCase() === "TRANSPARENT",
		alarms: readAlarms(c),
		mute: isMute(c),
		people: readPeople(c),
		geo,
		travel: Math.max(0, parseDuration(prop(c, "X-APPLE-TRAVEL-DURATION")?.value ?? "")),
		copyOf: prop(c, COPY)?.value ?? "",
		comp: c
	};
}
function readGeo(c) {
	const apple = prop(c, "X-APPLE-STRUCTURED-LOCATION")?.value;
	const m = /^geo:(-?[\d.]+),(-?[\d.]+)/i.exec(apple ?? "") ?? /^(-?[\d.]+);(-?[\d.]+)$/.exec(prop(c, "GEO")?.value ?? "");
	if (!m) return null;
	const lat = +m[1];
	const lon = +m[2];
	return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon) ? [lat, lon] : null;
}
function readAlarms(c) {
	return c.comps.filter((a) => a.name === "VALARM" && prop(a, "ACTION")?.value.toUpperCase() !== "NONE").map((a) => {
		const t = prop(a, "TRIGGER");
		if (!t) return null;
		if (t.params.VALUE?.[0] === "DATE-TIME" || /^\d{8}T/.test(t.value)) {
			const w = readWhen({
				...t,
				params: {}
			});
			return w && w.ms > Date.UTC(1990, 0, 1) ? {
				min: 0,
				at: w.ms
			} : null;
		}
		return {
			min: parseDuration(t.value),
			related: t.params.RELATED?.[0]?.toUpperCase() === "END" ? "END" : void 0
		};
	}).filter((a) => !!a);
}
/** Apple's way to say "no alert": one that does nothing, or that rang in 1976. */
var isMute = (c) => !readAlarms(c).length && c.comps.some((a) => a.name === "VALARM" && (prop(a, "ACTION")?.value.toUpperCase() === "NONE" || /^19\d{6}T/.test(prop(a, "TRIGGER")?.value ?? "")));
function readPerson(p) {
	const at = p.value.replace(/^mailto:/i, "").trim();
	const email = (p.params.EMAIL?.[0] ?? at).trim();
	const name = (p.params.CN?.[0] ?? "").replace(/\^(['n^])/g, (_, x) => x === "n" ? " " : x === "'" ? "\"" : x).trim();
	const mail = email.includes("@") ? email : "";
	return {
		at,
		email: mail,
		name: (/^\/|\/principals?\//.test(name) ? "" : name) || mail.split("@")[0]
	};
}
function readPeople(c) {
	const line = prop(c, "ORGANIZER");
	const org = line && readPerson(line);
	const same = (a, b) => a.at.toLowerCase() === b.at.toLowerCase() || !!a.email && a.email.toLowerCase() === b.email.toLowerCase();
	const out = c.props.filter((p) => p.name === "ATTENDEE" && !/^(ROOM|RESOURCE)$/i.test(p.params.CUTYPE?.[0] ?? "")).map((p) => {
		const st = (p.params.PARTSTAT?.[0] ?? "").toUpperCase();
		const who = readPerson(p);
		return {
			...who,
			status: st === "ACCEPTED" ? "accepted" : st === "DECLINED" ? "declined" : st === "TENTATIVE" ? "tentative" : "waiting",
			organizer: !!org && same(who, org)
		};
	});
	if (!org || !out.length) return out;
	const own = out.find((p) => p.organizer);
	if (own) own.name ||= org.name;
	else out.unshift({
		...org,
		status: "accepted",
		organizer: true
	});
	return out;
}
/** Occurrences of one resource that touch any day in [from, to], in the display zone. */
function occurrences(p, from, to, zone) {
	const out = [];
	const push = (ev, start, end, rid, repeats) => {
		if (ev.status === "cancelled") return;
		const o = place(ev, start, end, rid, repeats, zone);
		if (o.day <= to && o.endDay >= from) out.push(o);
	};
	const moved = new Set(p.overrides.map((o) => o.recurrenceId));
	const series = isSeries(p);
	for (const o of p.overrides) push(o, o.startUtc, o.endUtc, o.recurrenceId ?? o.startUtc, series);
	const m = p.master;
	if (!m) return out;
	if (!m.rule && !m.rdates.length) {
		if (!moved.has(m.startUtc) && !m.exdates.has(m.startUtc)) push(m, m.startUtc, m.endUtc, m.startUtc, series);
		return out;
	}
	const plan = planOf(m, zonesIn(p.root));
	const reach = Math.ceil(m.span / DAY_MS) + 1;
	for (const s of /* @__PURE__ */ new Set([...plan.days(from - reach, to + 1).map(plan.at), ...m.rdates])) if (!m.exdates.has(s) && !moved.has(s)) push(m, s, plan.end(s), s, true);
	return out;
}
function planOf(m, vtz) {
	const zone = zoneOf$1(m.start, vtz);
	const first = wallDay(m.start.ms);
	const time = m.start.ms - first * DAY_MS;
	const at = (d) => m.allDay ? d * DAY_MS : wallToUtc(zone, d * DAY_MS + time);
	const until = m.rule?.until ? untilMs(m.rule.until, m, zone) : 1e400;
	return {
		zone,
		first,
		at,
		days: (from, to) => m.rule ? expandRule(m.rule, first, from, to, (d) => at(d) <= until) : first >= from && first <= to ? [first] : [],
		day: (utc) => wallDay(m.allDay ? utc : utcToWall(zone, utc)),
		end: (s) => m.allDay || m.start.tz === "UTC" ? s + m.span : Math.max(s, wallToUtc(zone, utcToWall(zone, s) + m.span))
	};
}
function untilMs(raw, m, zone) {
	const w = readWhen({
		name: "UNTIL",
		params: {},
		value: raw
	});
	if (!w) return 1e400;
	if (m.allDay) return Math.floor(w.ms / DAY_MS) * DAY_MS;
	if (w.allDay) return wallToUtc(zone, w.ms + DAY_MS - 1);
	return w.tz === "UTC" ? w.ms : wallToUtc(zone, w.ms);
}
function place(ev, start, end, rid, repeats, zone) {
	const id = `${ev.key}@${rid}`;
	if (ev.allDay) {
		const day = Math.floor(start / DAY_MS);
		return {
			id,
			ev,
			start,
			end,
			day,
			endDay: Math.max(day, Math.ceil(end / DAY_MS) - 1),
			startMin: 0,
			endMin: 1440,
			allDay: true,
			repeats,
			rid
		};
	}
	const ws = utcToWall(zone, start);
	const we = utcToWall(zone, end);
	const day = wallDay(ws);
	let endDay = wallDay(we);
	let endMin = wallMinutes(we);
	if (endMin === 0 && endDay > day) {
		endDay--;
		endMin = 1440;
	}
	return {
		id,
		ev,
		start,
		end,
		day,
		endDay,
		startMin: wallMinutes(ws),
		endMin,
		allDay: false,
		repeats,
		rid
	};
}
/** The same occurrence in the file as it is now, which may have changed since `o` was read; null when it is gone. */
function again(p, o, zone) {
	const m = p.master;
	const live = (ev, rid) => ev.status === "cancelled" || ev.exdates.has(rid) ? null : place(ev, ev.startUtc, ev.endUtc, rid, isSeries(p), zone);
	const own = p.overrides.find((x) => x.recurrenceId === o.rid);
	if (own) return live(own, o.rid);
	if (!m) return null;
	if (!m.rule && !m.rdates.length) {
		const x = live(m, m.startUtc);
		return x && o.repeats && x.rid !== o.rid && x.day !== o.day ? null : x;
	}
	const near = (d) => occurrences(p, d - 1, d + 1, zone);
	return near(wallDay(o.rid)).find((x) => x.rid === o.rid) ?? near(o.day).find((x) => x.day === o.day) ?? null;
}
var newUid = () => typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().toUpperCase() : "x-xxxx-xxxx-xxxx".replace(/x/g, () => Math.random().toString(16).slice(2, 10)).toUpperCase();
/** How often it repeats, whatever its end. */
var rhythm = (r) => r ? formatRule({
	...r,
	count: void 0,
	until: void 0
}) : "";
/** "example.com/tickets" is meant as an address on the web, whatever is left out in front of it. */
function asLink(s) {
	const t = s.trim();
	return /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/u.test(t) ? `https://${t}` : t;
}
// src/core/bundle.ts
/** Whole calendar files: split into one file per event, or joined back into a single backup. */
var STAMPS = /* @__PURE__ */ new Set([
	"DTSTAMP",
	"CREATED",
	"LAST-MODIFIED",
	"SEQUENCE"
]);
var says = (cs) => cs.map((c) => serialize({
	...c,
	props: c.props.filter((p) => !STAMPS.has(p.name))
})).join("");
var version = (c) => Number(prop(c, "SEQUENCE")?.value) || 0;
/** Some files give the same UID to several events. Each gets one of its own then, unless it is an older version or a copy of another. */
function tellApart(uid, comps, taken) {
	const sets = [];
	const early = [];
	for (const c of comps) if (!prop(c, "RECURRENCE-ID")) sets.push([c]);
	else (sets.at(-1) ?? early).push(c);
	if (sets.length < 2) return /* @__PURE__ */ new Map([[uid, comps]]);
	sets[0].push(...early);
	const newest = Math.max(...sets.map(([c]) => version(c)));
	const [first, ...others] = new Map(sets.filter(([c]) => version(c) === newest).map((s) => [says(s), s])).values();
	const out = /* @__PURE__ */ new Map([[uid, first]]);
	for (const set of others) {
		let own = `${uid}-${prop(set[0], "DTSTART")?.value}`;
		while (out.has(own) || taken(own)) own += "+";
		for (const c of set) setProp(c, "UID", own);
		out.set(own, set);
	}
	return out;
}
/** One file per UID, the way calendar servers keep them, each with only the zones it needs. */
function splitIcs(source, calId, fallback = "Imported") {
	const roots = parseICS(source).filter((c) => c.name === "VCALENDAR");
	const zones = /* @__PURE__ */ new Map();
	const groups = /* @__PURE__ */ new Map();
	let name = "";
	let color;
	for (const root of roots) {
		name ||= text(root, "X-WR-CALNAME").trim() || text(root, "NAME").trim();
		color ??= /^#[0-9a-f]{6}/i.exec(prop(root, "X-APPLE-CALENDAR-COLOR")?.value ?? prop(root, "COLOR")?.value ?? "")?.[0];
		for (const c of root.comps) {
			if (c.name === "VTIMEZONE") zones.set(prop(c, "TZID")?.value ?? "", c);
			if (c.name !== "VEVENT") continue;
			let uid = prop(c, "UID")?.value.trim();
			if (!uid) setProp(c, "UID", uid = newUid());
			const g = groups.get(uid);
			if (g) g.push(c);
			else groups.set(uid, [c]);
		}
	}
	const resources = [];
	let skipped = 0;
	for (const [uid, comps] of [...groups].flatMap(([uid, cs]) => [...tellApart(uid, cs, (x) => groups.has(x))])) {
		const root = {
			name: "VCALENDAR",
			props: [{
				name: "VERSION",
				params: {},
				value: "2.0"
			}, {
				name: "PRODID",
				params: {},
				value: "-//Eventide//Calendar 1.0//EN"
			}],
			comps: [...[...new Set(comps.flatMap((c) => c.props.flatMap((p) => p.params.TZID ?? [])))].map((z) => zones.get(z)).filter((z) => !!z), ...comps]
		};
		const res = {
			calId,
			href: `/${calId}/${encodeURIComponent(uid)}.ics`,
			ics: serialize(root)
		};
		const p = parseResource(calId, res.href, res.ics);
		if (p.master || p.overrides.length) resources.push(res);
		else skipped++;
	}
	return {
		name: name || fallback,
		color,
		resources,
		skipped
	};
}
// src/core/cards.ts
/** Birthdays from somebody's contacts: what is asked for, what a card says, and the yearly event that comes of it. */
var V = "urn:ietf:params:xml:ns:carddav";
var HEAD = "<?xml version=\"1.0\" encoding=\"utf-8\"?>";
var NS = `xmlns:d="DAV:" xmlns:v="${V}"`;
/** Of each card only what is needed here. iCloud is known to send all of it nevertheless; the rest is thrown away on arrival. */
var WANTED = "<d:prop><d:getetag/><v:address-data><v:prop name=\"VERSION\"/><v:prop name=\"FN\"/><v:prop name=\"N\"/><v:prop name=\"NICKNAME\"/><v:prop name=\"ORG\"/><v:prop name=\"BDAY\"/></v:address-data></d:prop>";
var asking = {
	home: `${HEAD}<d:propfind ${NS}><d:prop><v:addressbook-home-set/></d:prop></d:propfind>`,
	books: `${HEAD}<d:propfind ${NS}><d:prop><d:resourcetype/><d:sync-token/><s:getctag xmlns:s="${S}"/></d:prop></d:propfind>`,
	/** All who have a birthday. */
	born: `${HEAD}<v:addressbook-query ${NS}>${WANTED}<v:filter><v:prop-filter name="BDAY"/></v:filter></v:addressbook-query>`,
	list: `${HEAD}<d:propfind ${NS}><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>`,
	some: (hrefs) => `${HEAD}<v:addressbook-multiget ${NS}>${WANTED}${hrefs.map((h) => `<d:href>${h.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</d:href>`).join("")}</v:addressbook-multiget>`
};
var isBook = (i) => kids(i.prop("DAV:", "resourcetype"), V, "addressbook").length > 0;
/** Another one whenever something in the book has changed. */
var versionOf = (i) => (i.prop("http://calendarserver.org/ns/", "getctag") ?? i.prop("DAV:", "sync-token"))?.textContent?.trim() ?? "";
/** What the calendar made of them is called on a device. */
var BORN = "contacts";
var isBorn = (date) => /^(?:\d{4}-)?(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date);
/** The day that comes round every year. Without a year it begins in 1604, a leap year too long ago for anybody's age. */
function yearly(calId, title, date) {
	const day = date.slice(-5).replace("-", "");
	const year = date.length > 5 ? date.slice(0, 4) : "1604";
	const rule = day === "0229" ? "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" : "FREQ=YEARLY";
	const uid = `${date}-${title}`;
	return {
		calId,
		href: `/${calId}/${encodeURIComponent(uid)}.ics`,
		ics: [
			"BEGIN:VCALENDAR",
			"VERSION:2.0",
			"PRODID:-//Eventide//EN",
			"BEGIN:VEVENT",
			`UID:${escapeText(uid)}`,
			"DTSTAMP:19700101T000000Z",
			`DTSTART;VALUE=DATE:${year}${day}`,
			`RRULE:${rule}`,
			`SUMMARY:${escapeText(title)}`,
			"TRANSP:TRANSPARENT",
			"END:VEVENT",
			"END:VCALENDAR",
			""
		].join("\r\n")
	};
}
// src/core/types.ts
var resKey = (calId, href) => `${calId}\n${href}`;
// src/core/store.ts
/** The calendar in memory: parsed files, a per-year index, and undoable changes. */
var Store = class {
	calendars = a([]);
	/** Calendars switched off by the person. */
	hidden = a(/* @__PURE__ */ new Set());
	/** Events that are left out wherever they are, such as invitations one has said no to. The search still finds them. */
	skip = a(null);
	/** What stands in several calendars at the same time is shown once. */
	once = a(true);
	/** Bumped whenever events change. Every reader below reads it too, so whatever shows a day hears of changes to it. */
	version = a(0);
	zone = UTC;
	entries = /* @__PURE__ */ new Map();
	singles = /* @__PURE__ */ new Map();
	series = /* @__PURE__ */ new Set();
	years = /* @__PURE__ */ new Map();
	loads = /* @__PURE__ */ new Map();
	loadVersion = -1;
	get size() {
		return this.entries.size;
	}
	setZone(z) {
		this.zone = z;
		this.years.clear();
		this.reindexSingles();
		this.version.value = this.version.peek() + 1;
	}
	reset(calendars, resources) {
		n(() => {
			this.calendars.value = calendars;
			this.entries.clear();
			this.singles.clear();
			this.series.clear();
			this.years.clear();
			this.add(resources);
			this.version.value = this.version.peek() + 1;
		});
	}
	/** Insert or replace files, touching only what changed. */
	add(resources) {
		for (const res of resources) {
			const key = resKey(res.calId, res.href);
			this.drop(key);
			let p;
			try {
				p = parseResource(res.calId, res.href, res.ics);
			} catch {
				continue;
			}
			this.entries.set(key, {
				res,
				p
			});
			this.file(key, p);
			for (const [y, idx] of this.years) this.indexEntry(idx, y, key, p);
		}
		if (resources.length) this.version.value = this.version.peek() + 1;
	}
	remove(keys) {
		for (const k of keys) this.drop(k);
		if (keys.length) this.version.value = this.version.peek() + 1;
	}
	removeCalendar(calId) {
		this.remove([...this.entries.values()].filter((e) => e.res.calId === calId).map((e) => resKey(e.res.calId, e.res.href)));
	}
	get(key) {
		this.version.value;
		return this.entries.get(key)?.p;
	}
	resource(key) {
		this.version.value;
		return this.entries.get(key)?.res;
	}
	resources() {
		this.version.value;
		return [...this.entries.values()].map((e) => e.res);
	}
	calendar(id) {
		return this.calendars.value.find((c) => c.id === id);
	}
	/** Apply edits locally and return the changes that would undo them. */
	apply(changes) {
		const undo = [];
		for (const c of changes) {
			const was = this.entries.get(resKey(c.calId, c.href));
			undo.unshift({
				calId: c.calId,
				href: c.href,
				ics: was ? was.res.ics : null
			});
		}
		this.remove(changes.filter((c) => c.ics === null).map((c) => resKey(c.calId, c.href)));
		this.add(changes.filter((c) => c.ics !== null).map((c) => ({
			calId: c.calId,
			href: c.href,
			ics: c.ics,
			etag: this.entries.get(resKey(c.calId, c.href))?.res.etag
		})));
		return undo;
	}
	drop(key) {
		if (!this.entries.delete(key)) return;
		this.series.delete(key);
		for (const s of this.singles.values()) s.delete(key);
		for (const idx of this.years.values()) {
			const old = idx.byKey.get(key);
			if (!old) continue;
			idx.byKey.delete(key);
			for (const o of old) for (let d = o.day; d <= o.endDay; d++) {
				const list = idx.days.get(d);
				if (list) {
					const next = list.filter((x) => x.ev.key !== key);
					if (next.length) idx.days.set(d, next);
					else idx.days.delete(d);
				}
			}
		}
	}
	file(key, p) {
		const m = p.master;
		if (m && (m.rule || m.rdates.length)) {
			this.series.add(key);
			return;
		}
		for (const e of [...m ? [m] : [], ...p.overrides]) {
			const a = (/* @__PURE__ */ new Date(e.startUtc - 864e5)).getUTCFullYear();
			const b = new Date(e.endUtc + 864e5).getUTCFullYear();
			for (let y = a; y <= Math.min(b, a + 60); y++) {
				let s = this.singles.get(y);
				if (!s) this.singles.set(y, s = /* @__PURE__ */ new Set());
				s.add(key);
			}
		}
	}
	reindexSingles() {
		this.singles.clear();
		this.series.clear();
		for (const [k, e] of this.entries) this.file(k, e.p);
	}
	indexEntry(idx, year, key, p) {
		const from = toDay(year, 1, 1);
		const to = toDay(year + 1, 1, 1) - 1;
		const occ = occurrences(p, from, to, this.zone);
		if (!occ.length) return;
		idx.byKey.set(key, occ);
		for (const o of occ) for (let d = Math.max(from, o.day); d <= Math.min(to, o.endDay); d++) {
			const list = idx.days.get(d);
			if (list) {
				list.push(o);
				if (list.length > 1) list.sort(order);
			} else idx.days.set(d, [o]);
		}
	}
	year(y) {
		let idx = this.years.get(y);
		if (!idx) {
			idx = {
				days: /* @__PURE__ */ new Map(),
				byKey: /* @__PURE__ */ new Map()
			};
			for (const k of [...this.singles.get(y) ?? [], ...this.series]) {
				const e = this.entries.get(k);
				if (e) this.indexEntry(idx, y, k, e.p);
			}
			this.years.set(y, idx);
		}
		return idx;
	}
	hasYear(y) {
		return this.years.has(y);
	}
	/** Visible events on a day: all-day first, then by time. */
	day(d, only) {
		this.version.value;
		const hidden = this.hidden.value;
		const skip = this.skip.value;
		let list = this.year(fromDay(d).y).days.get(d);
		if (list && skip && list.some((o) => skip(o.ev))) list = list.filter((o) => !skip(o.ev));
		if (!list) return [];
		if (only) return list.filter((o) => o.ev.calId === only);
		const seen = hidden.size ? list.filter((o) => !hidden.has(o.ev.calId)) : list;
		if (!this.once.value || seen.length < 2) return seen;
		const lone = seen.filter((o) => !seen.some((x) => alike(o, x) && this.before(x, o)));
		return lone.length < seen.length ? lone : seen;
	}
	/** Which of two that are the same stands for both: an original before its copy, one that can be edited, the calendar further up. */
	before(a, b) {
		const rank = (o) => {
			const i = this.calendars.value.findIndex((c) => c.id === o.ev.calId);
			return (o.ev.copyOf ? 1e6 : 0) + (this.calendars.value[i]?.readOnly ? 1e3 : 0) + i;
		};
		const d = rank(a) - rank(b);
		return d < 0 || d === 0 && a.id < b.id;
	}
	/** The same thing in other calendars that are shown. */
	twins(o) {
		this.version.value;
		if (!this.once.value) return [];
		const hidden = this.hidden.value;
		const skip = this.skip.value;
		return (this.year(fromDay(o.day).y).days.get(o.day) ?? []).filter((x) => !hidden.has(x.ev.calId) && !skip?.(x.ev) && alike(o, x));
	}
	/** Each visible occurrence touching the range, once. */
	range(from, to) {
		const seen = /* @__PURE__ */ new Set();
		const out = [];
		for (let d = from; d <= to; d++) for (const o of this.day(d)) if (!seen.has(o.id)) {
			seen.add(o.id);
			out.push(o);
		}
		return out;
	}
	/** How full a day is, 0 (open) to 1 (packed). Drives wave height everywhere. */
	load(d, only) {
		if (this.loadVersion !== this.version.value) {
			this.loads.clear();
			this.loadVersion = this.version.value;
		}
		const key = `${d}|${only ?? [...this.hidden.value].join()}`;
		let v = this.loads.get(key);
		if (v === void 0) this.loads.set(key, v = loadOf(this.day(d, only), d));
		return v;
	}
	occurrence(id, near) {
		this.version.value;
		for (const d of [
			near,
			near - 1,
			near + 1
		]) {
			const o = this.year(fromDay(d).y).days.get(d)?.find((x) => x.id === id && !this.hidden.value.has(x.ev.calId));
			if (o) return o;
		}
	}
	/** The same occurrence as it is now: something may have come in since `o` was read. Undefined when it is gone. */
	current(o) {
		const p = this.get(o.ev.key);
		return p && again(p, o, this.zone) || void 0;
	}
	/** Every event definition, for search and suggestions. */
	*events() {
		this.version.value;
		for (const { p } of this.entries.values()) {
			if (p.master) yield {
				ev: p.master,
				p
			};
			for (const o of p.overrides) yield {
				ev: o,
				p
			};
		}
	}
};
var name = (o) => o.ev.title.trim().toLowerCase();
/** The same thing in two calendars: one a copy of the other, or by the same name at the same time. */
var alike = (a, b) => a.start === b.start && a.end === b.end && a.allDay === b.allDay && a.ev.calId !== b.ev.calId && (name(a) === name(b) || a.ev.copyOf === b.ev.uid || b.ev.copyOf === a.ev.uid);
var order = (a, b) => a.allDay !== b.allDay ? a.allDay ? -1 : 1 : a.allDay ? a.day - b.day || b.endDay - a.endDay || a.ev.title.localeCompare(b.ev.title) : a.start - b.start || b.end - a.end || a.ev.title.localeCompare(b.ev.title);
function loadOf(list, d) {
	const spans = [];
	let count = 0;
	let soft = 0;
	for (const o of list) {
		if (o.allDay) {
			soft += o.ev.free ? .03 : .08;
			continue;
		}
		if (o.ev.free) continue;
		count++;
		const a = o.day < d ? 0 : o.startMin;
		const b = o.endDay > d ? 1440 : o.endMin;
		spans.push([a, Math.max(b, a + 15)]);
	}
	spans.sort((x, y) => x[0] - y[0]);
	let busy = 0;
	let edge = 0;
	for (const [a, b] of spans) {
		if (b <= edge) continue;
		busy += b - Math.max(a, edge);
		edge = b;
	}
	return Math.min(1, busy / 60 / 9 * .62 + count / 6 * .5 + Math.min(.2, soft));
}
var TODO = /^\s*(☐|☑|✅|\[ ?\]|\[x\])\s*/i;
var todoState = (title) => {
	const m = TODO.exec(title);
	return m ? /☐|\[ ?\]/.test(m[1]) ? "open" : "done" : null;
};
var plainTitle = (title) => title.replace(TODO, "") || tr`Untitled`;
// src/core/news.ts
/** What is different between two versions of an event, in the parts a person would name. And a list of such changes, kept short. */
var glimpse = (o) => ({
	title: plainTitle(o.ev.title),
	day: o.day,
	endDay: o.endDay,
	startMin: o.startMin,
	endMin: o.endMin,
	allDay: o.allDay,
	end: o.end,
	place: o.ev.place.split("\n")[0].trim()
});
/** The one to speak of: the next from today, or the last there was. */
function example(p, zone, today) {
	if (!isSeries(p)) {
		const ev = p.master ?? p.overrides[0];
		return ev ? place(ev, ev.startUtc, ev.endUtc, ev.recurrenceId ?? ev.startUtc, false, zone) : null;
	}
	const ahead = occurrences(p, today, today + 400, zone).sort((a, b) => a.start - b.start);
	if (ahead.length) return ahead[0];
	const past = occurrences(p, today - 800, today, zone).sort((a, b) => b.start - a.start);
	const ev = p.master ?? p.overrides[0];
	return past[0] ?? (ev ? place(ev, ev.startUtc, ev.endUtc, ev.startUtc, true, zone) : null);
}
var guests = (e) => e.people.map((x) => `${x.email || x.name} ${x.status}`).sort().join();
var when = (e) => `${e.allDay} ${e.startUtc} ${e.endUtc}`;
/** `one`: a single date of a series. Its times are compared elsewhere, and how it repeats is not up to it. */
function between(a, b, one = false) {
	const out = [];
	if (b.status === "cancelled" && a.status !== "cancelled") return ["cancelled"];
	if (!one && when(a) !== when(b)) out.push("time");
	if (plainTitle(a.title) !== plainTitle(b.title)) out.push("title");
	if (a.place !== b.place) out.push("place");
	if (!one && (rhythm(a.rule) !== rhythm(b.rule) || a.rule?.until !== b.rule?.until || a.rule?.count !== b.rule?.count)) out.push("repeat");
	if (a.notes.trim() !== b.notes.trim() || a.url !== b.url) out.push("notes");
	if (guests(a) !== guests(b)) out.push("people");
	return out;
}
var read$1 = (key, ics) => {
	try {
		const at = key.indexOf("\n");
		const p = ics === null ? null : parseResource(key.slice(0, at), key.slice(at + 1), ics);
		return p && (p.master || p.overrides.length) ? p : null;
	} catch {
		return null;
	}
};
var uidOf = (p) => (p.master ?? p.overrides[0]).uid;
var at = (p, rid, zone) => {
	const o = again(p, {
		rid,
		day: Math.floor(rid / DAY_MS),
		repeats: true
	}, zone);
	return o?.rid === rid ? o : null;
};
/** Null when nothing changed that anybody would call a change: an alert of one's own, or how the server writes it. */
function difference(key, before, after, zone, today) {
	const [a, b] = [read$1(key, before), read$1(key, after)];
	if (!a || !b) {
		const p = b ?? a;
		const o = p && example(p, zone, today);
		return o && {
			kind: b ? "added" : "deleted",
			uid: uidOf(p),
			now: glimpse(o),
			parts: [],
			series: isSeries(p)
		};
	}
	if (sameEvent(before, after)) return null;
	const all = a.master && b.master ? between(a.master, b.master) : [];
	const [x, y] = [example(a, zone, today), example(b, zone, today)];
	if (!y) return x && {
		kind: "deleted",
		uid: uidOf(a),
		now: glimpse(x),
		parts: [],
		series: true
	};
	if (all.length) return {
		kind: "changed",
		uid: uidOf(b),
		now: glimpse(y),
		was: x ? glimpse(x) : void 0,
		parts: all,
		series: isSeries(b)
	};
	const rids = new Set([...a.overrides, ...b.overrides].map((e) => e.recurrenceId).filter((r) => r !== null));
	const [out, back] = [a.master?.exdates ?? /* @__PURE__ */ new Set(), b.master?.exdates ?? /* @__PURE__ */ new Set()];
	for (const r of [...out, ...back]) if (!out.has(r) || !back.has(r)) rids.add(r);
	for (const rid of [...rids].sort((p, q) => p - q)) {
		const [was, now] = [at(a, rid, zone), at(b, rid, zone)];
		if (was && !now) return {
			kind: "changed",
			uid: uidOf(b),
			now: glimpse(was),
			parts: ["skipped"],
			series: false
		};
		if (!now) continue;
		const parts = was ? between(was.ev, now.ev, true) : [];
		if (was && (was.start !== now.start || was.end !== now.end || was.allDay !== now.allDay)) parts.unshift("time");
		if (parts.length || !was) return {
			kind: was ? "changed" : "added",
			uid: uidOf(b),
			now: glimpse(now),
			was: was ? glimpse(was) : void 0,
			parts,
			series: false
		};
	}
	return null;
}
/**
* What is different after a whole calendar was read again. One behind a link often covers some months only, and that stretch moves on
* by itself: what comes into it at the far end is not new, and what falls out of it has not been deleted.
*/
function steps(was, now) {
	if (!was.size) return [];
	const all = [.../* @__PURE__ */ new Set([...was.keys(), ...now.keys()])].map((href) => ({
		href,
		before: was.get(href) ?? null,
		after: now.get(href) ?? null
	})).filter((x) => x.before !== x.after);
	if (all.filter((x) => x.after === null).length > Math.max(10, was.size / 2)) return [];
	const starts = (m) => [...m].flatMap(([href, ics]) => [...ics.matchAll(/BEGIN:VEVENT[^]*?^DTSTART[^:]*:(\d{8})/gm)].map((x) => ({
		href,
		day: x[1]
	})));
	const [a, b] = [starts(was), starts(now)];
	const last = a.reduce((x, y) => y.day > x ? y.day : x, "");
	const far = b.reduce((x, y) => y.day > x ? y.day : x, "");
	const first = new Map([...a, ...b].map((x) => [x.href, x.day]));
	return all.filter((x) => x.before === null ? first.get(x.href) <= last : x.after === null ? first.get(x.href) <= far : true);
}
// src/core/notify.ts
var WISHES = {
	usual: 15,
	whole: null,
	leave: true,
	news: true,
	morning: 420,
	evening: null
};
/** The way from a notification to an event. `rid` says which date of a series. */
var linkTo = (key, day, rid) => `/?${new URLSearchParams({
	event: key,
	day,
	...rid !== void 0 && { at: rid.toString(36) }
})}`;
// src/core/astro.ts
/** Sun and moon, computed on the device. Good to about a minute for the sun. */
var RAD = Math.PI / 180;
var J1970 = 2440587.5;
var mod = (a, b) => (a % b + b) % b;
function solar(jd) {
	const t = (jd - 2451545) / 36525;
	const L0 = mod(280.46646 + t * (36000.76983 + t * 3032e-7), 360);
	const M = 357.52911 + t * (35999.05029 - 1537e-7 * t);
	const e = .016708634 - t * (42037e-9 + 1.267e-7 * t);
	const C = Math.sin(M * RAD) * (1.914602 - t * (.004817 + 14e-6 * t)) + Math.sin(2 * M * RAD) * (.019993 - 101e-6 * t) + Math.sin(3 * M * RAD) * 289e-6;
	const om = 125.04 - 1934.136 * t;
	const lambda = L0 + C - .00569 - .00478 * Math.sin(om * RAD);
	const eps = 23 + (26 + (21.448 - t * (46.815 + t * (59e-5 - t * .001813))) / 60) / 60 + .00256 * Math.cos(om * RAD);
	const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD)) / RAD;
	const y = Math.tan(eps / 2 * RAD) ** 2;
	return {
		decl,
		eqt: 4 / RAD * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - .5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD)),
		lambda: mod(lambda, 360)
	};
}
/** `day` is the local calendar day; `lon` positions its noon. */
function sunTimes(day, lat, lon) {
	const noonGuess = day * DAY_MS + (720 - 4 * lon) * 6e4;
	const at = (alt, sign) => {
		let t = noonGuess;
		for (let i = 0; i < 4; i++) {
			const { decl, eqt } = solar(t / DAY_MS + J1970);
			const cosH = (Math.sin(alt * RAD) - Math.sin(lat * RAD) * Math.sin(decl * RAD)) / (Math.cos(lat * RAD) * Math.cos(decl * RAD));
			if (cosH > 1 || cosH < -1) return null;
			const H = Math.acos(cosH) / RAD;
			t = day * DAY_MS + (720 - 4 * (lon - sign * H) - eqt) * 6e4;
		}
		return t;
	};
	const { decl, eqt } = solar(noonGuess / DAY_MS + J1970);
	const rise = at(-.833, -1);
	const set = at(-.833, 1);
	const noonAlt = 90 - Math.abs(lat - decl);
	const polar = rise === null || set === null ? noonAlt > -.833 && Math.sign(lat) === Math.sign(decl) ? "up" : "down" : null;
	return {
		rise,
		set,
		dawn: at(-6, -1),
		dusk: at(-6, 1),
		noon: day * DAY_MS + (720 - 4 * lon - eqt) * 6e4,
		polar,
		hours: rise !== null && set !== null ? (set - rise) / 36e5 : polar === "up" ? 24 : 0
	};
}
// src/core/weather.ts
function skyFromCode(code) {
	if (code <= 1) return "clear";
	if (code === 2) return "partly";
	if (code === 3) return "cloud";
	if (code <= 48) return "fog";
	if (code <= 55) return "drizzle";
	if (code === 56 || code === 57 || code === 66 || code === 67) return "sleet";
	if (code <= 65 || code >= 80 && code <= 82) return "rain";
	if (code >= 71 && code <= 77 || code === 85 || code === 86) return "snow";
	return "storm";
}
var SKY_NAME = {
	clear: "Clear",
	partly: "Partly cloudy",
	cloud: "Overcast",
	fog: "Fog",
	drizzle: "Drizzle",
	rain: "Rain",
	sleet: "Sleet",
	snow: "Snow",
	storm: "Thunder"
};
async function fetchForecast(lat, lon, tz, signal) {
	const q = new URLSearchParams({
		latitude: lat.toFixed(3),
		longitude: lon.toFixed(3),
		hourly: "temperature_2m,apparent_temperature,precipitation,precipitation_probability,weather_code,wind_speed_10m,relative_humidity_2m,cloud_cover",
		daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,uv_index_max",
		wind_speed_unit: "ms",
		timeformat: "unixtime",
		timezone: tz,
		past_days: "1",
		forecast_days: "15"
	});
	const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal });
	if (!r.ok) throw new Error(`Weather service answered ${r.status}`);
	return {
		...readForecast(await r.json(), lat, lon),
		tz
	};
}
function readForecast(j, lat, lon) {
	const h = j.hourly;
	const d = j.daily;
	const n = (a, i) => a?.[i] ?? 0;
	const known = (t, i, ...all) => t !== null && all.every((a) => typeof a?.[i] === "number");
	return {
		lat,
		lon,
		fetched: Date.now(),
		sample: false,
		hours: h.time.map((t, i) => known(t, i, h.temperature_2m, h.weather_code) && {
			t: t * 1e3,
			temp: n(h.temperature_2m, i),
			feels: h.apparent_temperature?.[i] ?? n(h.temperature_2m, i),
			rain: n(h.precipitation, i),
			prob: n(h.precipitation_probability, i),
			sky: skyFromCode(n(h.weather_code, i)),
			wind: n(h.wind_speed_10m, i),
			humidity: n(h.relative_humidity_2m, i),
			cloud: n(h.cloud_cover, i)
		}).filter((x) => !!x),
		days: d.time.map((t, i) => known(t, i, d.temperature_2m_max, d.temperature_2m_min, d.weather_code) && {
			day: Math.floor((t + j.utc_offset_seconds) / 86400),
			sky: skyFromCode(n(d.weather_code, i)),
			hi: n(d.temperature_2m_max, i),
			lo: n(d.temperature_2m_min, i),
			rain: n(d.precipitation_sum, i),
			prob: n(d.precipitation_probability_max, i),
			wind: n(d.wind_speed_10m_max, i),
			uv: n(d.uv_index_max, i)
		}).filter((x) => !!x)
	};
}
/** A sensible starting place from the clock, so nothing has to ask for location. */
var CITIES = {
	"Europe/Oslo": [
		"Oslo",
		59.91,
		10.75
	],
	"Europe/Stockholm": [
		"Stockholm",
		59.33,
		18.07
	],
	"Europe/Copenhagen": [
		"Copenhagen",
		55.68,
		12.57
	],
	"Europe/Helsinki": [
		"Helsinki",
		60.17,
		24.94
	],
	"Atlantic/Reykjavik": [
		"Reykjavík",
		64.15,
		-21.94
	],
	"Europe/London": [
		"London",
		51.51,
		-.13
	],
	"Europe/Dublin": [
		"Dublin",
		53.35,
		-6.26
	],
	"Europe/Amsterdam": [
		"Amsterdam",
		52.37,
		4.9
	],
	"Europe/Brussels": [
		"Brussels",
		50.85,
		4.35
	],
	"Europe/Paris": [
		"Paris",
		48.86,
		2.35
	],
	"Europe/Berlin": [
		"Berlin",
		52.52,
		13.4
	],
	"Europe/Zurich": [
		"Zürich",
		47.37,
		8.54
	],
	"Europe/Vienna": [
		"Vienna",
		48.21,
		16.37
	],
	"Europe/Prague": [
		"Prague",
		50.08,
		14.44
	],
	"Europe/Warsaw": [
		"Warsaw",
		52.23,
		21.01
	],
	"Europe/Budapest": [
		"Budapest",
		47.5,
		19.04
	],
	"Europe/Madrid": [
		"Madrid",
		40.42,
		-3.7
	],
	"Europe/Lisbon": [
		"Lisbon",
		38.72,
		-9.14
	],
	"Europe/Rome": [
		"Rome",
		41.9,
		12.5
	],
	"Europe/Athens": [
		"Athens",
		37.98,
		23.73
	],
	"Europe/Bucharest": [
		"Bucharest",
		44.43,
		26.1
	],
	"Europe/Sofia": [
		"Sofia",
		42.7,
		23.32
	],
	"Europe/Kiev": [
		"Kyiv",
		50.45,
		30.52
	],
	"Europe/Kyiv": [
		"Kyiv",
		50.45,
		30.52
	],
	"Europe/Istanbul": [
		"Istanbul",
		41.01,
		28.98
	],
	"Europe/Riga": [
		"Riga",
		56.95,
		24.11
	],
	"Europe/Tallinn": [
		"Tallinn",
		59.44,
		24.75
	],
	"Europe/Vilnius": [
		"Vilnius",
		54.69,
		25.28
	],
	"Europe/Moscow": [
		"Moscow",
		55.76,
		37.62
	],
	"America/New_York": [
		"New York",
		40.71,
		-74.01
	],
	"America/Detroit": [
		"Detroit",
		42.33,
		-83.05
	],
	"America/Chicago": [
		"Chicago",
		41.88,
		-87.63
	],
	"America/Denver": [
		"Denver",
		39.74,
		-104.99
	],
	"America/Phoenix": [
		"Phoenix",
		33.45,
		-112.07
	],
	"America/Los_Angeles": [
		"Los Angeles",
		34.05,
		-118.24
	],
	"America/Anchorage": [
		"Anchorage",
		61.22,
		-149.9
	],
	"Pacific/Honolulu": [
		"Honolulu",
		21.31,
		-157.86
	],
	"America/Toronto": [
		"Toronto",
		43.65,
		-79.38
	],
	"America/Vancouver": [
		"Vancouver",
		49.28,
		-123.12
	],
	"America/Halifax": [
		"Halifax",
		44.65,
		-63.58
	],
	"America/Edmonton": [
		"Edmonton",
		53.55,
		-113.49
	],
	"America/Mexico_City": [
		"Mexico City",
		19.43,
		-99.13
	],
	"America/Bogota": [
		"Bogotá",
		4.71,
		-74.07
	],
	"America/Lima": [
		"Lima",
		-12.05,
		-77.04
	],
	"America/Santiago": [
		"Santiago",
		-33.45,
		-70.67
	],
	"America/Sao_Paulo": [
		"São Paulo",
		-23.55,
		-46.63
	],
	"America/Argentina/Buenos_Aires": [
		"Buenos Aires",
		-34.6,
		-58.38
	],
	"Africa/Johannesburg": [
		"Johannesburg",
		-26.2,
		28.05
	],
	"Africa/Cairo": [
		"Cairo",
		30.04,
		31.24
	],
	"Africa/Lagos": [
		"Lagos",
		6.52,
		3.38
	],
	"Africa/Nairobi": [
		"Nairobi",
		-1.29,
		36.82
	],
	"Asia/Dubai": [
		"Dubai",
		25.2,
		55.27
	],
	"Asia/Jerusalem": [
		"Jerusalem",
		31.77,
		35.21
	],
	"Asia/Kolkata": [
		"Mumbai",
		19.08,
		72.88
	],
	"Asia/Calcutta": [
		"Mumbai",
		19.08,
		72.88
	],
	"Asia/Bangkok": [
		"Bangkok",
		13.76,
		100.5
	],
	"Asia/Singapore": [
		"Singapore",
		1.35,
		103.82
	],
	"Asia/Hong_Kong": [
		"Hong Kong",
		22.32,
		114.17
	],
	"Asia/Shanghai": [
		"Shanghai",
		31.23,
		121.47
	],
	"Asia/Taipei": [
		"Taipei",
		25.03,
		121.57
	],
	"Asia/Seoul": [
		"Seoul",
		37.57,
		126.98
	],
	"Asia/Tokyo": [
		"Tokyo",
		35.68,
		139.69
	],
	"Asia/Jakarta": [
		"Jakarta",
		-6.21,
		106.85
	],
	"Asia/Manila": [
		"Manila",
		14.6,
		120.98
	],
	"Australia/Perth": [
		"Perth",
		-31.95,
		115.86
	],
	"Australia/Adelaide": [
		"Adelaide",
		-34.93,
		138.6
	],
	"Australia/Melbourne": [
		"Melbourne",
		-37.81,
		144.96
	],
	"Australia/Sydney": [
		"Sydney",
		-33.87,
		151.21
	],
	"Australia/Brisbane": [
		"Brisbane",
		-27.47,
		153.03
	],
	"Pacific/Auckland": [
		"Auckland",
		-36.85,
		174.76
	]
};
function placeForZone(tz) {
	const c = CITIES[tz] ?? CITIES["Europe/London"];
	return {
		name: tr(c[0]),
		lat: c[1],
		lon: c[2]
	};
}
new Set("US CA MX BR JP KR TW HK IN ID PH TH IL ZA CO PE VE AU SA".split(" "));
new Set("EG AE IQ IR AF DZ JO KW LY OM QA SD SY YE BH".split(" "));
var cache = /* @__PURE__ */ new Map();
function fmt(tag, o) {
	const key = tag + JSON.stringify(o);
	let f = cache.get(key);
	if (!f) cache.set(key, f = new Intl.DateTimeFormat(tag, {
		...o,
		timeZone: "UTC"
	}));
	return f;
}
/** As the first words of a line. */
var cap = (s) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
var Names = class {
	tag;
	h12;
	constructor(tag, h12) {
		this.tag = tag;
		this.h12 = h12;
	}
	day(d, o) {
		return fmt(this.tag, o).format(d * DAY_MS);
	}
	weekday(d, width = "long") {
		return cap(this.day(d, { weekday: width })).replace(/\.$/, "");
	}
	/** Weekday name by index, Monday = 0. */
	wd(i, width = "short") {
		return this.weekday(4 + i, width);
	}
	month(d, width = "long") {
		return cap(this.day(d, { month: width })).replace(/\.$/, "");
	}
	/** "22 December" or "December 22", as the language prefers. */
	dayMonth(d, width = "long", year = false) {
		return this.day(d, {
			day: "numeric",
			month: width,
			...year ? { year: "numeric" } : {}
		});
	}
	full(d, year = false) {
		return cap(this.day(d, {
			weekday: "long",
			day: "numeric",
			month: "long",
			...year ? { year: "numeric" } : {}
		}));
	}
	/** "Tue 28 Mar", with its year if that is not the next one. */
	date(d, today, weekday = "short") {
		return this.day(d, {
			weekday,
			day: "numeric",
			month: "short",
			...distant(d, today) ? { year: "numeric" } : {}
		});
	}
	/** "21–27 Dec", in the language's own style. */
	days(a, b, year = false) {
		const f = fmt(this.tag, {
			day: "numeric",
			month: "short",
			...year ? { year: "numeric" } : {}
		});
		if (!year && fromDay(a).y !== fromDay(b).y) return `${f.format(a * DAY_MS)} – ${f.format(b * DAY_MS)}`;
		return a === b ? f.format(a * DAY_MS) : f.formatRange(a * DAY_MS, b * DAY_MS).replace(/\s–\s/g, "–");
	}
	time(min) {
		const m = (Math.round(min) % 1440 + 1440) % 1440;
		const h = Math.floor(m / 60);
		const mm = String(m % 60).padStart(2, "0");
		if (!this.h12) return `${String(h).padStart(2, "0")}:${mm}`;
		const s = h < 12 ? "am" : "pm";
		return `${h % 12 || 12}${mm === "00" ? "" : ":" + mm}\u202f${s}`;
	}
	hour(h) {
		if (!this.h12) return String(h % 24).padStart(2, "0");
		return `${h % 12 || 12}\u202f${h % 24 < 12 ? "am" : "pm"}`;
	}
	range(a, b) {
		return a === b ? this.time(a) : `${this.time(a)} – ${this.time(b)}`;
	}
	/** The same where there is little room: "10:00–11:30", or "10–11:30 am". Half a day and more would need "am" and "pm", and there is no room for both. */
	tight(a, b) {
		const from = this.time(a);
		if (!this.h12) return `${from}–${this.time(b)}`;
		return (b - a + 1440) % 1440 < 720 ? `${from.replace(/\u202f[ap]m$/, "")}–${this.time(b)}` : from;
	}
};
/** "1 calendar", "2 calendars", in English here as everywhere. */
var many = (n, one, more = `${one}s`) => `${n} ${tr(n === 1 ? one : more)}`;
/** "2 h 15 min", used for lengths and gaps. */
function span(min) {
	min = Math.round(min);
	if (min < 60) return tr`${min} min`;
	const d = Math.floor(min / 1440);
	const h = Math.floor(min % 1440 / 60);
	const m = min % 60;
	if (d) return `${many(d, "day")}${h ? ` ${tr`${h} h`}` : ""}`;
	return `${tr`${h} h`}${m ? ` ${tr`${m} min`}` : ""}`;
}
/** "28 March" is the one that comes next, or was not long ago. Any other needs its year. */
var distant = (d, today) => d < today - 180 || d > today + 330;
function relativeDay(d, today) {
	const n = d - today;
	if (n === 0) return tr`Today`;
	if (n === 1) return tr`Tomorrow`;
	if (n === -1) return tr`Yesterday`;
	const a = Math.abs(n);
	const s = a < 14 ? many(a, "day") : a < 60 ? many(Math.round(a / 7), "week") : a < 700 ? many(Math.round(a / 30.44), "month") : many(Math.round(a / 365.25), "year");
	return n > 0 ? tr`In ${s}` : tr`${s} ago`;
}
// src/core/briefing.ts
/** The day in a sentence or two. Written to be read, not decoded. */
function hoursOf(wx, day, zone) {
	if (!wx) return [];
	const out = [];
	for (const h of wx.hours) {
		const wall = utcToWall(zone, h.t);
		if (Math.floor(wall / 864e5) === day) out.push({
			...h,
			min: wallMinutes(wall)
		});
	}
	return out;
}
var WET = /* @__PURE__ */ new Set([
	"drizzle",
	"rain",
	"sleet",
	"snow",
	"storm"
]);
function weatherLine(b) {
	const hrs = hoursOf(b.wx, b.day, b.zone);
	if (!hrs.length || b.day < b.today) return "";
	const nowMin = b.day === b.today ? wallMinutes(utcToWall(b.zone, b.now)) : -1;
	const rest = hrs.filter((h) => h.min >= nowMin - 30 && h.min < 1380);
	const wet = (h) => WET.has(h.sky) && (h.rain >= .1 || h.prob >= 50);
	const first = rest.findIndex(wet);
	if (first >= 0) {
		const kind = tr(SKY_NAME[rest[first].sky]);
		const dry = rest.findIndex((h, i) => i > first && !wet(h));
		if (first === 0 && b.day === b.today) return dry > 0 ? tr`${kind} until ${b.names.time(rest[dry].min)}.` : tr`${kind} for the rest of the day.`;
		return tr`${kind} from ${b.names.time(rest[first].min)}.`;
	}
	const s = sunTimes(b.day, b.place.lat, b.place.lon);
	const day = b.wx.days.find((d) => d.day === b.day);
	if (b.day === b.today && s.set && s.set > b.now && s.set - b.now < 144e5) return tr`Dry. Sunset at ${b.names.time(wallMinutes(utcToWall(b.zone, s.set)))}.`;
	if (!day) return "";
	return day.sky === "clear" ? tr`Clear skies.` : day.sky === "partly" ? tr`Some sun.` : day.sky === "fog" ? tr`Foggy.` : tr`Dry and grey.`;
}
// src/core/notes.ts
/** The text of an invitation, as Outlook and others send it: what to show of it, and the address of the call. */
/** Only what joins: an invitation has addresses for its settings and for help at the same places. */
var CALL = new RegExp(`https?://(?:[\\w-]+\\.)*(?:${[
	"teams\\.(?:microsoft\\.com|cloud\\.microsoft|live\\.com)/(?=[^\\s<>\")\\]]*(?:meetup-join|meet/|l/call/))",
	"zoom\\.us/(?:j|s|w|my|wc)/",
	"(?<!help\\.)webex\\.com/",
	"(?:meet\\.google\\.com|meet\\.example\\.com|whereby\\.com|facetime\\.apple\\.com|gotomeet\\.me|meet\\.jit\\.si)/"
].join("|")})[^\\s<>")\\]]+`, "i");
var WRAPPED = /https?:\/\/(?:[\w-]+\.)*safelinks\.protection\.outlook\.com\/[^\s<>"]*?[?&]url=([^&\s<>"]+)[^\s<>"]*/gi;
/** Firms have Outlook lead every address by way of one of its own, which looks at it first. This is the one that was meant. */
var meant = (s) => s.replace(WRAPPED, (all, inner) => {
	try {
		return decodeURIComponent(inner);
	} catch {
		return all;
	}
});
/** The address of a call in a text. */
var callIn = (text) => CALL.exec(text)?.[0] ?? CALL.exec(meant(text))?.[0];
/** That of an event. Some calendars have a field of its own for it. */
function callOf(ev) {
	const own = ev.comp.props.filter((p) => /^(?:CONFERENCE|X-GOOGLE-CONFERENCE|X-MICROSOFT-SKYPETEAMSMEETINGURL)$/.test(p.name)).map((p) => p.value);
	return callIn(asLink(ev.url)) ?? callIn(ev.place) ?? callIn(own.join(" ")) ?? callIn(ev.notes);
}
/** A place on one line. An address on the web is no place to go to: it says what it is instead. */
function placeLine(place) {
	const line = meant(place.split("\n")[0]).trim();
	const web = /https?:\/\/(?:www\.)?([^\s/]+)\S*/i.exec(line);
	return web ? line.replace(web[0], "").replace(/[\s:,;|()–-]+$/, "").trim() || (callIn(line) ? tr`Video call` : web[1]) : line;
}
// src/core/talk.ts
var w = (s) => s.split(" ");
var BIRTHDAY = "birthday|anniversary|bursdag(?:en)?|fødselsdag(?:en)?|födelsedag(?:en)?|geburtstag|hochzeitstag|verjaardag|anniversaire|cumpleaños|compleanno|fyll?er år|fylder år|is jarig";
/** What stands before the name of someone you meet. */
var WITH = "with|call|meet|see|visit|med|ring|møte?|møt|träffa|hos|mit|bei|treffen|anrufen|avec|chez|voir|con|da|met|bij|bellen";
var TALK = {
	en: {
		at: "at|around|about|circa|ca\\.?|by",
		from: "from|starting(?: on| from)?|beginning",
		to: "to|until|till|til|through|thru|ending(?: on)?",
		between: "between",
		and: "and",
		on: "on|the|this|coming",
		next: "next",
		last: "last",
		every: "every|each",
		often: [
			"daily",
			"weekly",
			"fortnightly|bi-?weekly",
			"monthly",
			"yearly|annually"
		],
		units: [
			"days?",
			"weeks?",
			"months?",
			"years?"
		],
		nights: "nights?",
		hour: "h|hrs?|hours?",
		min: "m|mins?|minutes?",
		span: "for",
		of: "(?<!quarters? )of",
		wait: "in",
		tonight: "tonight",
		parts: [
			"morning",
			"afternoon",
			"evening|night"
		],
		weekend: "weekend",
		allday: "all[ -]day",
		workday: "week ?days?|work(?:ing)? ?days?",
		many: "s",
		noon: "noon|midday",
		midnight: "midnight",
		times: "times",
		num: w("one two three four five six seven eight nine ten eleven twelve"),
		ord: [
			"first|1st",
			"second|2nd",
			"third|3rd",
			"fourth|4th",
			"last"
		],
		monthly: "(?:of|in)?\\s*(?:the|each|every)\\s+month",
		before: "before(?:hand)?",
		ere: "before",
		after: "after",
		quarters: ["(?:a )?quarter(?: of an |[- ])hour", "three[- ]quarters? (?:of an )?hour"],
		halfhour: "half(?: an?)? hour",
		half: "half",
		ofday: [
			"in the (?:early )?morning|in the am",
			"in the afternoon|in the pm",
			"in the evening|at night"
		],
		eve: "(?:the|a|one) day before",
		oclock: "o’?\\s?clock",
		joint: [[
			"this morning",
			0,
			0
		], [
			"this afternoon",
			0,
			1
		]]
	},
	nb: {
		at: "kl\\.?|klokk[ea]n?|ca\\.?|rundt",
		from: "fra(?: og med)?|f\\.?o\\.?m\\.?",
		to: "til(?: og med)?|t\\.?o\\.?m\\.?",
		between: "mellom",
		and: "og",
		on: "på|den|førstkommende",
		next: "neste",
		last: "forrige|sist",
		every: "hver|hvert",
		often: [
			"daglige?n?",
			"ukentlige?",
			"",
			"månedlige?",
			"årlige?n?"
		],
		other: "annenhver|annethvert",
		units: [
			"dag(?:er)?|døgn",
			"uk[ea]r?",
			"måned(?:er)?",
			"år"
		],
		nights: "netter|natt",
		hour: "t|timer?",
		min: "min|minutt(?:er)?",
		span: "i",
		of: "på",
		wait: "om",
		tonight: "i kveld",
		night: ["natt(?:en|a)?", "i natt"],
		parts: [
			"morgen(?:en)?|formiddag(?:en)?|tidlig",
			"ettermiddag(?:en)?",
			"kveld(?:en)?"
		],
		weekend: "helg(?:en|a)?",
		allday: "hele dagen",
		workday: "hverdag(?:er)?|ukedag(?:er)?|virkedag(?:er)?",
		many: "er|ene",
		half: "halv",
		midnight: "midnatt",
		times: "ganger",
		num: w("ett to tre fire fem seks sju åtte ni ti elleve tolv"),
		ord: [
			"første|fyrste",
			"andre|annen",
			"tredje",
			"fjerde",
			"siste"
		],
		monthly: "(?:i|hver)\\s+(?:hver\\s+)?måned(?:en)?",
		before: "før(?:e)?|i forveien",
		ere: "før",
		after: "etter",
		quarters: ["kvarter", "tre ?kvarter"],
		minutes: ["over", "på"],
		halfhour: "halvtime|halv time",
		quarter: ["kvart over", "kvart på"],
		ofday: [
			"(?:om|på) (?:morgenen|morran|formiddagen)",
			"(?:om|på) ettermiddagen",
			"(?:om|på) (?:kvelden|natt(?:en|a))"
		],
		eve: "(?:dagen|en dag) før(?:e)?",
		joint: [[
			"i formiddag",
			0,
			0
		], [
			"i ettermiddag",
			0,
			1
		]]
	},
	da: {
		at: "kl\\.?|klokken|ca\\.?|omkring",
		from: "fra(?: og med)?",
		to: "til(?: og med)?",
		between: "mellem",
		and: "og",
		on: "på|den|d\\.",
		next: "næste",
		last: "sidste",
		every: "hver|hvert",
		often: [
			"dagligt?",
			"ugentligt?",
			"",
			"månedligt?",
			"årligt?"
		],
		other: "hver anden|hvert andet",
		units: [
			"dage?|døgn",
			"uger?",
			"måned(?:er)?",
			"år"
		],
		nights: "nætter|nat",
		hour: "t|timer?",
		min: "min|minut(?:ter)?",
		span: "i",
		of: "på",
		wait: "om",
		tonight: "i aften",
		night: ["nat(?:ten)?", "i nat"],
		parts: [
			"morgen(?:en)?|formiddag(?:en)?|tidlig",
			"eftermiddag(?:en)?",
			"aften(?:en)?"
		],
		weekend: "weekend(?:en)?",
		allday: "hele dagen",
		workday: "hverdage?",
		many: "e|ene",
		half: "halv",
		midnight: "midnat",
		times: "gange",
		num: w("et to tre fire fem seks syv otte ni ti elleve tolv"),
		ord: [
			"første",
			"anden",
			"tredje",
			"fjerde",
			"sidste"
		],
		monthly: "(?:i|hver)\\s+(?:hver\\s+)?måned(?:en)?",
		before: "før|i forvejen",
		ere: "før",
		after: "efter",
		quarters: ["kvarter", "tre ?kvarter"],
		minutes: ["over", "i"],
		halfhour: "halv time|halve time",
		quarter: ["kvart over", "kvart i"],
		ofday: [
			"om (?:morgenen|formiddagen)",
			"om eftermiddagen",
			"om (?:aftenen|natten)"
		],
		eve: "(?:dagen|en dag) før",
		joint: [[
			"i formiddag",
			0,
			0
		], [
			"i eftermiddag",
			0,
			1
		]]
	},
	sv: {
		at: "kl\\.?|klockan|ca\\.?|runt",
		from: "från(?: och med)?|fr\\.?o\\.?m\\.?",
		to: "till(?: och med)?|t\\.?o\\.?m\\.?",
		between: "mellan",
		and: "och",
		on: "på|den",
		next: "nästa",
		last: "förra",
		every: "varje|vart?",
		often: [
			"dagligen|dagligt",
			"veckovis|veckovisa",
			"",
			"månadsvis|månatligen",
			"årligen|årligt|årsvis"
		],
		other: "varannan|vartannat",
		units: [
			"dag(?:ar)?|dygn",
			"veck(?:a|or)",
			"månad(?:er)?",
			"år"
		],
		nights: "nätter|natt",
		hour: "h|tim|timm(?:e|ar)",
		min: "min|minut(?:er)?",
		span: "i",
		of: "på",
		wait: "om",
		tonight: "i ?kväll",
		night: ["natt(?:en)?", "i natt"],
		parts: [
			"morgon(?:en)?|förmiddag(?:en)?|bitti",
			"eftermiddag(?:en)?",
			"kväll(?:en)?"
		],
		weekend: "helg(?:en)?",
		allday: "hela dagen|heldag",
		workday: "vardag(?:ar)?",
		many: "ar|arna",
		half: "halv",
		midnight: "midnatt",
		times: "gånger",
		num: w("ett två tre fyra fem sex sju åtta nio tio elva tolv"),
		ord: [
			"första",
			"andra",
			"tredje",
			"fjärde",
			"sista"
		],
		monthly: "(?:i|varje)\\s+(?:varje\\s+)?månad(?:en)?",
		before: "innan|före|i förväg",
		ere: "före|innan",
		after: "efter",
		quarters: ["kvart(?! (?:över|i) )", "tre ?kvart"],
		minutes: ["över", "i"],
		halfhour: "halvtimme|halv timme",
		quarter: ["kvart över", "kvart i"],
		ofday: [
			"på (?:morgonen|förmiddagen)|på fm",
			"på eftermiddagen|på em",
			"på (?:kvällen|natten)"
		],
		eve: "(?:dagen|en dag) (?:före|innan)",
		joint: [[
			"i förmiddag",
			0,
			0
		], [
			"i eftermiddag",
			0,
			1
		]]
	},
	de: {
		at: "um|gegen|ca\\.?",
		from: "vo[nm]|ab",
		to: "bis(?: zum)?",
		between: "zwischen",
		and: "und",
		on: "am|den|dem|der|diese[nrsm]?|kommende[nrsm]?",
		next: "nächste[nrsm]?",
		last: "letzte[nrsm]?",
		every: "jede[nrsm]?|alle",
		often: [
			"täglich(?:e[nrsm]?)?",
			"wöchentlich(?:e[nrsm]?)?",
			"(?:zweiwöchentlich|vierzehntägig|14-tägig)(?:e[nrsm]?)?",
			"monatlich(?:e[nrsm]?)?",
			"jährlich(?:e[nrsm]?)?"
		],
		other: "jede[nrsm]? zweite[nrsm]?",
		units: [
			"tag(?:e[ns]?)?",
			"wochen?",
			"monat(?:e[ns]?|s)?",
			"jahr(?:e[ns]?)?"
		],
		nights: "nächten?|nacht",
		hour: "h|std\\.?|stunden?",
		min: "min\\.?|minuten?",
		span: "für",
		of: "von",
		wait: "in",
		tonight: "heute abend",
		night: ["nachts?", "heute nacht"],
		parts: [
			"früh|morgens|vormittags?",
			"nachmittags?",
			"abends?"
		],
		weekend: "wochenende",
		allday: "ganztägig|ganztags|den ganzen tag",
		workday: "werktage?s?|wochentage?s?",
		many: "s",
		half: "halb",
		noon: "mittags?",
		midnight: "mitternacht",
		times: "mal",
		num: w("eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf"),
		ord: [
			"erste[nrs]?",
			"zweite[nrs]?",
			"dritte[nrs]?",
			"vierte[nrs]?",
			"letzte[nrs]?"
		],
		monthly: "(?:im|des|jede[nms]?)\\s+monats?",
		before: "vorher|davor|zuvor",
		ere: "vor",
		after: "(?<!(?:viertel|minuten|min|fünf|zehn|zwanzig|\\d) )nach",
		quarters: ["viertelstunde", "dreiviertelstunde"],
		minutes: ["nach", "vor"],
		halfhour: "halbe[nr]? stunde",
		quarter: ["viertel nach", "viertel vor"],
		ofday: [
			"morgens|früh|vormittags|(?:am|in der) (?:morgen|vormittag|früh)",
			"mittags|nachmittags|am (?:nach)?mittag",
			"abends|nachts|am abend|in der nacht"
		],
		eve: "(?:am|einen) tag (?:vorher|davor|zuvor)|am vortag|tags zuvor",
		oclock: "uhr|h",
		joint: [[
			"heute (?:morgen|früh|vormittag)",
			0,
			0
		], [
			"heute (?:nach)?mittag",
			0,
			1
		]]
	},
	nl: {
		at: "om|rond|ca\\.?",
		from: "van(?:af)?",
		to: "tot(?: en met)?|t/m",
		between: "tussen",
		and: "en",
		on: "op|de|deze|aanstaande",
		next: "volgende",
		last: "vorige|afgelopen",
		every: "elke?|iedere?",
		often: [
			"dagelijkse?",
			"wekelijkse?",
			"tweewekelijkse?",
			"maandelijkse?",
			"jaarlijkse?"
		],
		other: "om de",
		units: [
			"dag(?:en)?",
			"week|weken",
			"maand(?:en)?",
			"jaar|jaren"
		],
		nights: "nacht(?:en)?",
		hour: "u|uur|uren",
		min: "min|minuut|minuten",
		span: "voor",
		of: "van",
		wait: "over",
		tonight: "vanavond",
		night: ["nacht", "vannacht"],
		parts: [
			"ochtend",
			"middag",
			"avond"
		],
		weekend: "weekend",
		allday: "(?:de )?hele dag",
		workday: "werkdag(?:en)?",
		many: "en|s",
		half: "half",
		midnight: "middernacht",
		times: "keer",
		num: w("een twee drie vier vijf zes zeven acht negen tien elf twaalf"),
		ord: [
			"eerste",
			"tweede",
			"derde",
			"vierde",
			"laatste"
		],
		monthly: "(?:van de|van elke|elke)\\s+maand",
		before: "van tevoren|vooraf|ervoor",
		ere: "vóór",
		after: "(?<!(?:kwart|minuten|min|vijf|tien|twintig|\\d) )na",
		quarters: ["kwartier(?:tje)?", "drie ?kwartier"],
		minutes: ["over", "voor"],
		halfhour: "half ?uur(?:tje)?",
		quarter: ["kwart (?:over|na)", "kwart voor"],
		ofday: [
			"(?:’s|in de) (?:ochtends?|morgens?)",
			"(?:’s|in de) middags?",
			"(?:’s|in de) (?:avonds?|nachts?)"
		],
		eve: "(?:de|een) dag (?:ervoor|tevoren|van tevoren|vooraf)",
		oclock: "uur|u",
		mark: "u",
		joint: [
			[
				"vanochtend|vanmorgen",
				0,
				0
			],
			[
				"vanmiddag",
				0,
				1
			],
			[
				"morgen(?:ochtend|morgen|vroeg)",
				1,
				0
			],
			[
				"morgenmiddag",
				1,
				1
			],
			[
				"morgenavond",
				1,
				2
			],
			[
				"overmorgenavond",
				2,
				2
			]
		]
	},
	fr: {
		at: "à|vers",
		from: "du|de|dès(?: le)?|à partir d[ue]",
		to: "à|au|jusqu[’']?(?:à|au)",
		between: "entre",
		and: "et",
		on: "le|ce|cette",
		next: "prochaine?",
		last: "derni(?:er|ère)",
		every: "chaque|tous les|toutes les",
		often: [
			"quotidien(?:ne)?",
			"hebdomadaire|hebdo",
			"bimensuel(?:le)?",
			"mensuel(?:le)?",
			"annuel(?:le)?"
		],
		units: [
			"jours?",
			"semaines?",
			"mois",
			"ans?|années?"
		],
		nights: "nuits?",
		hour: "h|heures?",
		min: "mn|min|minutes?",
		span: "pendant",
		of: "(?<!partir )de|d[’']",
		wait: "dans",
		tonight: "ce soir",
		night: ["nuit", "cette nuit"],
		parts: [
			"matin",
			"après[- ]midi",
			"soir"
		],
		weekend: "week-?end",
		allday: "toute la journée",
		workday: "jours? ouvrables?",
		many: "s",
		noon: "(?<!apr[èe]s[- ])midi",
		midnight: "minuit",
		times: "fois",
		num: w("une deux trois quatre cinq six sept huit neuf dix onze douze"),
		ord: [
			"premi(?:er|ère)",
			"deuxième",
			"troisième",
			"quatrième",
			"derni(?:er|ère)"
		],
		monthly: "(?:du|de chaque|chaque)\\s+mois",
		before: "avant",
		ere: "avant",
		after: "après",
		quarters: ["quart d’heure", "trois quarts d’heure"],
		halfhour: "demi-heure",
		ofday: [
			"(?:du|le) matin",
			"(?:de )?l’après[- ]midi",
			"(?:du|le) soir|(?:de )?la nuit"
		],
		eve: "la veille|le jour (?:d’)?avant|un jour avant",
		oclock: "h|heures?",
		mark: "h",
		joint: [[
			"ce matin",
			0,
			0
		], [
			"cet(?:te)? après[- ]midi",
			0,
			1
		]],
		past: [
			"et demie?",
			"et quart",
			"moins (?:le )?quart"
		]
	},
	es: {
		at: "a las?|sobre las?|al(?=\\s+mediod)|a(?=\\s+medianoche)",
		from: "del?|de las?|desde(?: el| las?)?|a partir del?(?: las?)?",
		to: "al?|hasta(?: el| las?)?",
		between: "entre(?: las?)?",
		the: "las?",
		and: "y",
		on: "el|este",
		next: "pr[óo]xim[oa]|que viene",
		last: "pasado",
		every: "cada|todos los|todas las",
		often: [
			"diari[oa]|a diario|diariamente",
			"semanal(?:mente)?",
			"quincenal(?:mente)?",
			"mensual(?:mente)?",
			"anual(?:mente)?"
		],
		units: [
			"d[íi]as?",
			"semanas?",
			"mes(?:es)?",
			"años?"
		],
		nights: "noches?",
		hour: "h|horas?",
		min: "min|minutos?",
		span: "durante",
		of: "(?<!partir )de",
		wait: "en|dentro de",
		tonight: "esta noche",
		parts: [
			"mañana",
			"tarde",
			"noche"
		],
		weekend: "fin de semana|finde",
		allday: "todo el d[íi]a",
		workday: "d[íi]as? laborables?",
		many: "s",
		noon: "mediod[íi]a",
		midnight: "medianoche",
		times: "veces",
		num: w("una dos tres cuatro cinco seis siete ocho nueve diez once doce"),
		ord: [
			"primer",
			"segundo",
			"tercer",
			"cuarto",
			"último"
		],
		monthly: "(?:del|de cada|cada)\\s+mes",
		before: "antes",
		ere: "antes(?: de(?:l| las?)?)?",
		after: "después(?: de(?:l| las?)?)?",
		quarters: ["cuarto de hora", "tres cuartos de hora"],
		halfhour: "media hora",
		ofday: [
			"(?:de|por) la (?:mañana|madrugada)",
			"(?:de|por) la tarde",
			"(?:de|por) la noche"
		],
		eve: "(?:el|un) día (?:antes|anterior)",
		oclock: "h|hrs?|horas?",
		mark: "h",
		joint: [[
			"esta mañana",
			0,
			0
		], [
			"esta tarde",
			0,
			1
		]],
		past: [
			"y media",
			"y cuarto",
			"menos cuarto"
		]
	},
	it: {
		at: "alle(?: ore)?|all[’']|ore|verso le|a(?=\\s+mezz)",
		from: "dal(?:le)?|da|a partire da(?:l(?:le)?)?",
		to: "al|alle|a|fino al(?:le)?|fino a",
		the: "le",
		between: "tra(?: le)?|fra(?: le)?",
		and: "e",
		on: "il|questo|questa",
		next: "prossim[oa]",
		last: "scors[oa]",
		every: "ogni|tutti i|tutte le",
		often: [
			"giornalier[oa]|quotidian[oa]",
			"settimanale?",
			"quindicinale|bisettimanale",
			"mensile?",
			"annuale?"
		],
		units: [
			"giorn[oi]",
			"settiman[ae]",
			"mes[ei]",
			"ann[oi]"
		],
		nights: "nott[ei]",
		hour: "h|or[ae]",
		min: "min|minut[oi]",
		span: "per",
		of: "di",
		wait: "tra|fra",
		tonight: "stasera",
		night: ["notte", "stanotte|questa notte"],
		parts: [
			"mattina",
			"pomeriggio",
			"sera"
		],
		weekend: "fine settimana|weekend",
		allday: "tutto il giorno",
		workday: "giorn[oi] ferial[ei]",
		many: "",
		noon: "mezzogiorno",
		midnight: "mezzanotte",
		times: "volte",
		num: w("una due tre quattro cinque sei sette otto nove dieci undici dodici"),
		ord: [
			"prim[oa]",
			"second[oa]",
			"terz[oa]",
			"quart[oa]",
			"ultim[oa]"
		],
		monthly: "(?:del|di ogni|ogni)\\s+mese",
		before: "prima",
		ere: "prima d(?:i|el(?:la)?|elle)",
		after: "dopo(?: le)?",
		quarters: ["quarto d’ora", "tre quarti d’ora"],
		halfhour: "mezz[’']ora",
		ofday: [
			"(?:di|della|la) mattina|(?:di|del) mattino",
			"(?:di|del|nel) pomeriggio",
			"(?:di|della|la) sera|di notte"
		],
		eve: "(?:il|un) giorno prima",
		oclock: "h",
		joint: [[
			"stamattina|stamani|questa mattina",
			0,
			0
		], [
			"questo pomeriggio",
			0,
			1
		]],
		past: [
			"e mezz[ao]",
			"e un quarto",
			"meno un quarto"
		]
	}
};
/** Without accents, as many people type: "manana", "venerdi", "fevrier". */
var bare = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/ø/g, "o");
/** … and with the two letters that stand for one in German: "uebermorgen". */
var spelled = (s) => s.replace(/[äöü]/g, (c) => `${bare(c)}e`);
var loose = (x) => typeof x === "string" ? x.replace(/\[’'\]|’/g, "[’']") : Array.isArray(x) ? x.map(loose) : x;
var eased = (x, other) => typeof x === "string" ? x.replace(/\[[^\]]*\]|[à-ÿ]/g, (c) => c.length > 1 || other(c) === c ? c : `(?:${c}|${other(c)})`) : Array.isArray(x) ? x.map((y) => eased(y, other)) : x;
for (const [k, t] of Object.entries(TALK)) for (const f of Object.keys(t)) Object.assign(t, { [f]: loose(k === "de" ? eased(t[f], spelled) : /^(?:fr|es|it)$/.test(k) ? eased(t[f], bare) : t[f]) });
TALK.nn = TALK.no = TALK.nb;
// src/core/people.ts
/** Who you have seen lately, worked out from event titles and invitations. */
/** Names with an s of their own at the end: in the north and in German, all others get it when something is theirs. */
var OWN_S = /(?:^|[\s-])(?:agnes|alexis|anders|andr[eé]as|aris|barnabas|boris|carlos|charles|chris|claus|cornelius|denn?is|doris|elias|esaias|frans|hann?es|hans|ines|iris|james|janis|jens|jeremias|johannes|jonas|joris|julius|klaus|kornelius|kris|lars|laurits|linus|lis|louis|lu[ck]as|luis|mads|magnus|mar[ck]us|marius|mat[th]?ias|matt?h?ias|mats|nic?k?las|nikolas|nicholas|niels|nils|rasmus|sakarias|silas|thomas|titus|tob[iy]as|tomas|zacharias)$/i;
/** "Mia’s birthday", "Mias bursdag" and "Bursdag Mia" are all about Mia. */
var whose = (title) => {
	const m = new RegExp(`^(.+?)([’']s?)?\\s+(${BIRTHDAY})$`, "i").exec(title);
	if (m) return !m[2] && /s$/.test(m[1]) && /^(?:bursdag|fødselsdag|födelsedag|geburtstag)/i.test(m[3]) && !OWN_S.test(m[1]) ? m[1].slice(0, -1) : m[1];
	return title.replace(new RegExp(`^(?:${BIRTHDAY})\\s+(?:(?:of|de|di|van|von|til|for)\\s+)?(?=\\S)`, "i"), "");
};
var NAMED$1 = new RegExp(`(?<!\\p{L})(?:${BIRTHDAY})(?!\\p{L})`, "iu");
var fromContacts = (store, o) => store.calendar(o.ev.calId)?.source === "birthdays";
/** From the contacts, or written down as an event of its own. */
var isBirthday = (store, o) => fromContacts(store, o) || o.ev.allDay && NAMED$1.test(o.ev.title);
/** Age on this occurrence, when the series began in the birth year. */
function ageOf(store, o) {
	const p = store.get(o.ev.key);
	if (!p?.master?.rule || p.master.rule.freq !== "YEARLY") return null;
	const n = fromDay(o.day).y - fromDay(Math.floor(p.master.startUtc / DAY_MS)).y;
	return n > 0 && n < 120 ? n : null;
}
/** "Mia’s birthday, 8". Everything else as it is called. `cake`: that stands beside it, and a name from the contacts is enough. */
function titled(store, o, cake = false) {
	const age = o.allDay && isBirthday(store, o) ? ageOf(store, o) : null;
	const title = plainTitle(o.ev.title);
	return (cake && fromContacts(store, o) ? whose(title) : title) + (age ? `, ${age}` : "");
}
new Set("the a an my our family team work client office school kids everyone friends mum dad mom granny grandma grandpa january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday".split(" "));
var NAME = "(\\p{Lu}[\\p{L}’'-]+)";
new RegExp(`(?<![\\p{L}\\p{N}])(?:${WITH.split("|").map((x) => `[${x[0]}${x[0].toUpperCase()}]${x.slice(1)}`).join("|")})\\s+${NAME}(?:\\s*(?:&|,|and|og|och|und|et|y|e|en)\\s*${NAME})?`, "u");
new Set("dag mai juni august april may june bjørn stein liv sol storm saga even vår jan my odd ask grace faith hope joy will mark rose art bill".split(" "));
new RegExp(`(?<!\\p{L})(?:${WITH}|i|på|til|fra|ved|in|at|to|from|on|near|im|am|nach|zu|en|à|a|de)\\s+$`, "iu");
new RegExp(`^(?:${BIRTHDAY})$`, "i");
// src/core/find.ts
/** Search, and the small facts worth knowing about what was found. */
var yearOf = (d) => fromDay(d).y;
// src/core/telling.ts
/** An evening may end after midnight. What goes on for longer than that only says when it begins. */
var hours = (g, n) => g.endDay > g.day && (g.endDay - g.day) * 1440 + g.endMin - g.startMin >= 720 ? n.time(g.startMin) : n.range(g.startMin, g.endMin);
/** "Fri 8 Jan, 18:00 – 19:00". `brief`: the date is beside it already. */
function whenOf(g, n, today, brief = false) {
	const d = (x) => n.date(x, today);
	if (g.allDay && g.endDay > g.day) return `${d(g.day)} – ${d(g.endDay)}`;
	if (brief && yearOf(g.day) === yearOf(today)) return `${n.weekday(g.day, "short")}${g.allDay ? "" : ` ${hours(g, n)}`}`;
	return g.allDay ? d(g.day) : `${d(g.day)}, ${hours(g, n)}`;
}
/** The same for a notification, where most things are near: "Today 14:00 – 15:00", "Tomorrow", "Fri 8 Jan, 18:00 – 19:00". */
function dueOf(g, n, today) {
	if (g.day !== today && g.day !== today + 1) return cap(whenOf(g, n, today));
	const day = relativeDay(g.day, today);
	return g.allDay ? g.endDay > g.day ? `${day} – ${n.date(g.endDay, today)}` : day : `${day} ${hours(g, n)}`;
}
/** What happened, in as few words as it takes. The day is said beside it. */
function toldOf(e, n, today) {
	const { was, now: g, parts } = e;
	if (e.kind === "deleted") return e.series ? tr`Deleted, with all its dates` : tr`Deleted`;
	if (e.kind === "added") return e.series ? tr`New, and it repeats` : tr`New`;
	if (parts.includes("cancelled")) return tr`Cancelled`;
	if (parts.includes("skipped")) return tr`Left out this once`;
	const out = [];
	if (parts.includes("time") && was) out.push(was.day !== g.day ? tr`moved from ${whenOf(was, n, today)}` : was.allDay !== g.allDay ? g.allDay ? tr`now all day` : tr`now has a time` : was.startMin !== g.startMin ? tr`moved from ${n.time(was.startMin)}` : tr`now until ${g.endDay > g.day ? n.date(g.endDay, today) : n.time(g.endMin)}`);
	if (parts.includes("title") && was) out.push(tr`was called ${was.title}`);
	if (parts.includes("place")) out.push(g.place ? tr`now at ${placeLine(g.place)}` : tr`no place any more`);
	if (parts.includes("repeat")) out.push(tr`repeats differently`);
	if (parts.includes("notes")) out.push(tr`new notes`);
	if (parts.includes("people")) out.push(tr`an answer to the invitation`);
	const s = out.join(", ") || tr`changed`;
	return s.charAt(0).toUpperCase() + s.slice(1);
}
// server/plan.ts
/** What to notify of and when, worked out from the calendars. Nothing here waits for anything: language and time zone are set for one device at a time. */
var MIN$1 = 6e4;
var HOUR$2 = 60 * MIN$1;
var zoneOf = (d) => zoneFor(d.tz) ?? UTC;
var dayIn = (z, now) => wallDay(utcToWall(z, now));
/** Whose language and clock hold from here on. Everything after it has to be done in one go. */
function speak(d) {
	lang.value = d.lang;
	setHomeZone(d.tz);
	return {
		zone: zoneOf(d),
		names: new Names(d.tag, d.h12)
	};
}
/** The calendars as this device has them. */
function shelfOf(d, calendars, resources) {
	speak(d);
	const s = new Store();
	s.zone = zoneOf(d);
	s.hidden.value = new Set(d.off);
	const born = d.born.length ? [{
		id: BORN,
		name: "",
		color: "#888888",
		source: "birthdays",
		readOnly: true,
		shared: false,
		order: 99
	}] : [];
	s.reset([...calendars, ...born], [...resources, ...d.born.map(([title, date]) => yearly(BORN, title, date))].filter((r) => r.ics && !d.off.includes(r.calId)));
	return s;
}
var spot = (e) => placeLine(e.place);
var lines = (...l) => l.filter(Boolean).join("\n");
/** Somebody who said no, or a thing that is done, wants no reminder. */
var matters = (o, me) => o.ev.status !== "cancelled" && todoState(o.ev.title) !== "done" && !o.ev.people.some((p) => p.status === "declined" && !p.organizer && isMe(p, me));
/** Everything that rings after `from` and until `to`. */
function plan(d, store, me, from, to) {
	const { zone, names } = speak(d);
	const w = d.wishes;
	const out = [];
	const add = (n) => n.at > from && n.at <= to && out.push(n);
	let ahead = 1;
	for (const { ev } of store.events()) for (const a of ev.alarms) if (a.min < 0) ahead = Math.max(ahead, Math.ceil(-a.min / 1440) + 1);
	const seen = /* @__PURE__ */ new Set();
	for (const o of store.range(dayIn(zone, from) - 1, dayIn(zone, to) + Math.min(ahead, 60))) {
		if (!matters(o, me)) continue;
		const twins = store.twins(o);
		const { alarms } = (o.ev.alarms.length ? o : twins.find((t) => t.ev.alarms.length) ?? o).ev;
		if (!alarms.length && (o.ev.mute || twins.some((t) => t.ev.mute))) continue;
		const start = o.allDay ? wallToUtc(zone, o.day * DAY_MS) : o.start;
		const end = o.allDay ? wallToUtc(zone, (o.endDay + 1) * DAY_MS) : o.end;
		/** That many minutes after it begins, on the clock for whole days. */
		const at = (min, base = o.day) => o.allDay ? wallToUtc(zone, base * DAY_MS + min * MIN$1) : start + min * MIN$1;
		const to = linkTo(o.ev.key, isoDate(o.day), o.rid);
		const leave = !o.allDay && w.leave && o.ev.travel > 0 ? o.start - o.ev.travel * MIN$1 : null;
		const times = new Set(alarms.length ? alarms.map((a) => a.at ?? (a.related === "END" ? o.allDay ? at(a.min, o.endDay + 1) : o.end + a.min * MIN$1 : at(a.min))) : o.allDay ? w.whole === null ? [] : [at(w.whole)] : w.usual === null ? [] : [(leave ?? o.start) - w.usual * MIN$1]);
		for (const t of times) {
			if (seen.has(`${o.ev.key} ${o.start} ${t}`) || t === leave) continue;
			seen.add(`${o.ev.key} ${o.start} ${t}`);
			if (alarms.some((a) => a.at === t) && o.repeats && seen.has(`${o.ev.key} ${t}`)) continue;
			seen.add(`${o.ev.key} ${t}`);
			const call = callOf(o.ev);
			add({
				kind: "event",
				at: t,
				until: Math.max(t + 15 * MIN$1, o.allDay ? end : Math.min(end, start + 30 * MIN$1)),
				title: titled(store, o),
				to,
				...call && { call: {
					to: call,
					say: tr`Join the call`
				} },
				body: lines(dueOf(o, names, dayIn(zone, t)), leave !== null && t < leave && tr`Leave by ${names.time(wallMinutes(utcToWall(zone, leave)))}.`, spot(o.ev))
			});
		}
		if (leave !== null) add({
			kind: "leave",
			at: leave,
			until: Math.max(leave + 10 * MIN$1, o.start),
			title: tr`Time to leave: ${plainTitle(o.ev.title)}`,
			body: lines(dueOf(o, names, dayIn(zone, leave)), [spot(o.ev), tr`${span(o.ev.travel)} away`].filter(Boolean).join(", ")),
			to
		});
	}
	for (const [kind, min] of [["morning", w.morning], ["evening", w.evening]]) if (min !== null) for (let day = dayIn(zone, from); day <= dayIn(zone, to); day++) {
		const t = wallToUtc(zone, day * DAY_MS + min * MIN$1);
		add({
			kind,
			at: t,
			until: t + 3 * HOUR$2,
			title: "",
			body: "",
			to: `/?day=${isoDate(kind === "morning" ? day : day + 1)}`
		});
	}
	return out.sort((a, b) => a.at - b.at);
}
var SHOWN = 6;
/** The day at a glance: what the weather does, and what is on. Written when it is sent. */
function summary(d, store, me, kind, now, wx) {
	const { zone, names } = speak(d);
	const today = dayIn(zone, now);
	const day = kind === "morning" ? today : today + 1;
	const list = store.day(day).filter((o) => o.ev.status !== "cancelled" && todoState(o.ev.title) !== "done" && !(o.ev.people.length && !matters(o, me)));
	const whole = list.filter((o) => o.allDay);
	const timed = list.filter((o) => !o.allDay && (o.end > now || o.start === o.end));
	const sky = weatherLine({
		day,
		today,
		now,
		store,
		zone,
		names,
		wx,
		place: d.place ?? placeForZone(d.tz)
	});
	const items = [...whole.length ? [whole.map((o) => titled(store, o)).join(", ")] : [], ...timed.map((o) => `${o.day < day ? `– ${names.time(o.endMin)}` : names.time(o.startMin)} ${plainTitle(o.ev.title)}${spot(o.ev) ? `, ${spot(o.ev)}` : ""}`)];
	const shown = items.length > SHOWN ? items.slice(0, 5) : items;
	return {
		title: kind === "morning" ? names.full(day) : tr`Tomorrow, ${names.day(day, {
			weekday: "long",
			day: "numeric",
			month: "long"
		})}`,
		body: lines(!items.length && (kind === "morning" ? tr`Nothing planned today.` : tr`Nothing planned yet.`), ...shown, items.length > shown.length && tr`and ${items.length - shown.length} more`, sky)
	};
}
/** Whether somebody asks me to come and waits for my answer. */
function asked(key, ics, me) {
	if (!ics) return null;
	try {
		const p = parseResource(key.slice(0, key.indexOf("\n")), key.slice(key.indexOf("\n") + 1), ics);
		const ev = p.master ?? p.overrides[0];
		const host = ev && partyOf(ev, me)?.host;
		return host && ev.status !== "cancelled" && ev.people.some((x) => isMe(x, me) && x.status === "waiting") ? { host: host.name || host.email } : null;
	} catch {
		return null;
	}
}
function newsOf(d, h, me, now) {
	const { zone, names } = speak(d);
	const today = dayIn(zone, now);
	const g = h.d.now;
	const invited = h.d.kind !== "deleted" ? asked(h.key, h.after, me) : null;
	const what = invited ? tr`Invitation from ${invited.host}` : toldOf(h.d, names, today);
	return {
		kind: "news",
		at: now,
		until: now + 2 * DAY_MS,
		title: g.title,
		body: lines(`${what}. ${dueOf(g, names, today)}`.replace(/\.\. /, ". "), g.place && h.d.kind !== "deleted" && !h.d.parts.includes("place") && spot(g), [h.cal.name, !invited && h.by].filter(Boolean).join(", ")),
		to: h.d.kind === "deleted" ? "/?news" : linkTo(h.key, isoDate(g.day))
	};
}
/** Many at once are told as one. */
function together(d, list) {
	speak(d);
	const names = [...new Set(list.map((n) => n.title))];
	return {
		...list[0],
		title: tr`${list.length} changes in your calendars`,
		body: lines(...names.slice(0, 5), names.length > 5 && tr`and ${names.length - 5} more`),
		to: "/?news"
	};
}
/** Whether anything of it is still to come, so that it is worth keeping. */
function lasts(calId, href, ics, zone, now) {
	setHomeZone(zone.id);
	try {
		const p = parseResource(calId, href, ics);
		const today = dayIn(zone, now);
		return ((p.master ?? p.overrides[0])?.startUtc ?? 0) > now || occurrences(p, today - 1, today + 400, zone).length > 0;
	} catch {
		return false;
	}
}
// server/push.ts
/**
* Sends a notification to one device: encrypted so that only that device can read it (RFC 8291), signed so that
* the maker of the phone knows which server it comes from (RFC 8292).
*/
var joined = (...parts) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
};
async function hkdf(salt, secret, info, length) {
	const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
	return new Uint8Array(await crypto.subtle.deriveBits({
		name: "HKDF",
		hash: "SHA-256",
		salt,
		info
	}, key, length * 8));
}
var ORDER = 115792089210356248762697446949407573529996955224135760342422259061068512044369n;
/** A private key for P-256, up to the number itself. */
var PKCS8 = Uint8Array.from("3041020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420".match(/../g), (x) => parseInt(x, 16));
var known = null;
/** The key pair of this installation. It follows from the secret, so there is nothing to set up and nothing to lose. */
function keys(env) {
	const secret = secretOf(env);
	if (known?.secret !== secret) known = {
		secret,
		keys: make(secret)
	};
	return known.keys;
}
async function make(secret) {
	const number = (await hkdf(/* @__PURE__ */ new Uint8Array(0), enc$1.encode(secret), enc$1.encode("eventide-push-1"), 48)).reduce((n, b) => n << 8n | BigInt(b), 0n) % (ORDER - 1n) + 1n;
	const raw = Uint8Array.from(number.toString(16).padStart(64, "0").match(/../g), (x) => parseInt(x, 16));
	const sign = await crypto.subtle.importKey("pkcs8", joined(PKCS8, raw), {
		name: "ECDSA",
		namedCurve: "P-256"
	}, true, ["sign"]);
	const { x, y } = await crypto.subtle.exportKey("jwk", sign);
	return {
		sign,
		open: b64(joined(new Uint8Array([4]), unb64(x), unb64(y)))
	};
}
/** What a device is shown when it signs up, so that nobody else can send to it. */
var publicKey = async (env) => (await keys(env)).open;
var HOUR$1 = 36e5;
async function stamp(office, from, now, stamps, env) {
	const { sign, open } = await keys(env);
	const have = stamps[office];
	let t = have && have.until > now ? have.t : "";
	if (!t) {
		const part = (o) => b64(enc$1.encode(JSON.stringify(o)));
		const said = `${part({
			typ: "JWT",
			alg: "ES256"
		})}.${part({
			aud: office,
			exp: Math.floor((now + 12 * HOUR$1) / 1e3),
			sub: from.startsWith("https:") ? from : "https://localhost"
		})}`;
		t = `${said}.${b64(new Uint8Array(await crypto.subtle.sign({
			name: "ECDSA",
			hash: "SHA-256"
		}, sign, enc$1.encode(said))))}`;
		stamps[office] = {
			t,
			until: now + 11 * HOUR$1
		};
	}
	return `vapid t=${t}, k=${open}`;
}
/** `salt` and `own` are only given to check it against the example in the standard. */
async function encrypt(data, box, salt = crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(16)), own) {
	const curve = {
		name: "ECDH",
		namedCurve: "P-256"
	};
	const pair = own ?? await crypto.subtle.generateKey(curve, true, ["deriveBits"]);
	const device = unb64(box.p256dh);
	const mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
	const theirs = await crypto.subtle.importKey("raw", device, curve, false, []);
	const shared = new Uint8Array(await crypto.subtle.deriveBits({
		name: "ECDH",
		public: theirs
	}, pair.privateKey, 256));
	const secret = await hkdf(unb64(box.auth), shared, joined(enc$1.encode("WebPush: info\0"), device, mine), 32);
	const key = await crypto.subtle.importKey("raw", await hkdf(salt, secret, enc$1.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
	const iv = await hkdf(salt, secret, enc$1.encode("Content-Encoding: nonce\0"), 12);
	const sealed = new Uint8Array(await crypto.subtle.encrypt({
		name: "AES-GCM",
		iv
	}, key, joined(data, new Uint8Array([2]))));
	return joined(salt, new Uint8Array([
		0,
		0,
		16,
		0,
		mine.length
	]), mine, sealed);
}
/** The makers of phones and browsers, and what the owner of this installation added. The address comes from the app: it must not lead anywhere else. */
function deliverable(endpoint, env) {
	if (!URL.canParse(endpoint) || endpoint.length > 2e3) return false;
	const u = new URL(endpoint);
	if (postOffices(env).includes(u.origin)) return true;
	return u.protocol === "https:" && !u.port && !u.username && /(?:^|\.)(?:push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(u.hostname);
}
/** No more than this fits in one message, encryption and all taken off. */
var ROOM = 3900;
/** iPhones from iOS 18.4 on show it by themselves, without starting anything. Others leave it to the service worker. */
function message(p, origin) {
	const say = (body) => enc$1.encode(JSON.stringify({
		web_push: 8030,
		notification: {
			title: p.title.slice(0, 200) || "Eventide",
			body,
			navigate: new URL(p.to, origin).href,
			lang: p.lang,
			dir: "auto",
			...p.tag && { tag: p.tag },
			silent: false
		},
		...p.badge !== void 0 && { app_badge: p.badge },
		...p.call && p.call.to.length < 1500 && { call: p.call },
		mutable: false
	}));
	let body = p.body;
	let out = say(body);
	while (out.length > ROOM && body) {
		body = `${[...body].slice(0, Math.floor([...body].length * .8) - 1).join("").trimEnd()}…`;
		out = say(body.length > 1 ? body : body = "");
	}
	return out;
}
async function send(box, p, origin, stamps, env, now = Date.now()) {
	if (!deliverable(box.endpoint, env)) return "refused";
	const headers = {
		authorization: await stamp(new URL(box.endpoint).origin, origin, now, stamps, env),
		"content-encoding": "aes128gcm",
		"content-type": "application/octet-stream",
		ttl: String(Math.max(0, Math.round(p.ttl))),
		urgency: "high"
	};
	if (p.tag) headers.topic = p.tag;
	let res;
	try {
		res = await fetch(box.endpoint, {
			method: "POST",
			headers,
			body: await encrypt(message(p, origin), box),
			redirect: "manual",
			signal: AbortSignal.timeout(15e3)
		});
	} catch {
		return "later";
	}
	await res.body?.cancel();
	if (res.status >= 200 && res.status < 300) return "sent";
	if (res.status === 404 || res.status === 410) return "gone";
	if (res.status === 401 || res.status === 403) delete stamps[new URL(box.endpoint).origin];
	return res.status === 429 || res.status >= 500 ? "later" : "refused";
}
/** Whether these are keys at all. */
function mailbox(v, env) {
	const m = v ?? {};
	const good = (s, bytes) => {
		try {
			return typeof s === "string" && unb64(s).length === bytes;
		} catch {
			return false;
		}
	};
	if (typeof m.endpoint !== "string" || !deliverable(m.endpoint, env) || !good(m.p256dh, 65) || !good(m.auth, 16)) throw new Problem(400, "mailbox", "This server cannot send notifications to this device.");
	return {
		endpoint: m.endpoint,
		p256dh: m.p256dh,
		auth: m.auth
	};
}
// server/xml.ts
var Element = class {
	localName;
	namespaceURI;
	children = [];
	parts = [];
	attributes;
	constructor(localName, namespaceURI, attributes) {
		this.localName = localName;
		this.namespaceURI = namespaceURI;
		this.attributes = attributes;
	}
	get textContent() {
		return this.parts.map((p) => typeof p === "string" ? p : p.textContent).join("");
	}
	getAttribute(name) {
		return this.attributes.get(name) ?? null;
	}
};
var NAMED = {
	lt: "<",
	gt: ">",
	quot: "\"",
	apos: "'",
	amp: "&"
};
/** &amp;lt; and the like. */
var plain = (s) => s.includes("&") ? s.replace(/&(?:(lt|gt|quot|apos|amp)|#(\d{1,7})|#x([\da-f]{1,6}));/gi, (whole, name, dec, hex) => {
	if (name) return NAMED[name.toLowerCase()];
	const n = dec ? Number(dec) : parseInt(hex, 16);
	return n && n <= 1114111 ? String.fromCodePoint(n) : whole;
}) : s;
var TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s<>/]+)\s*>|<([^\s<>/!?]+)((?:\s+[^\s<>/=]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/gy;
var ATTRIBUTE = /([^\s<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** Null for what is no well-formed XML: half an answer is no answer. */
function parseXml(source) {
	const text = source.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
	let root = null;
	const open = [];
	let at = 0;
	while (at < text.length) {
		TOKEN.lastIndex = at;
		const m = TOKEN.exec(text);
		if (!m) return null;
		at = TOKEN.lastIndex;
		const top = open.at(-1);
		const words = m[1] ?? (m[6] === void 0 ? void 0 : plain(m[6]));
		if (words !== void 0) {
			if (top) top.el.parts.push(words);
			else if (words.trim()) return null;
		} else if (m[2]) {
			if (top?.name !== m[2]) return null;
			open.pop();
		} else if (m[3]) {
			if (!top && root) return null;
			const attributes = /* @__PURE__ */ new Map();
			let ns = top?.ns ?? /* @__PURE__ */ new Map();
			for (const [, name, a, b] of m[4].matchAll(ATTRIBUTE)) {
				const value = plain(a ?? b);
				if (name === "xmlns" || name.startsWith("xmlns:")) ns = new Map(ns).set(name.slice(6), value);
				else attributes.set(name, value);
			}
			const colon = m[3].indexOf(":");
			const el = new Element(m[3].slice(colon + 1), ns.get(m[3].slice(0, Math.max(0, colon))) || null, attributes);
			if (top) {
				top.el.children.push(el);
				top.el.parts.push(el);
			} else root = el;
			if (!m[5]) open.push({
				el,
				name: m[3],
				ns
			});
		}
	}
	return open.length ? null : root;
}
// server/bell.ts
/**
* Watches the calendars of one account while the app is closed, and sends notifications to its devices.
*
* It exists only for those who turn notifications on. What it needs for that it keeps in its box, sealed with SESSION_SECRET: the
* sign-in to the calendar server, a copy of what is still to come, and where the devices are. When the last device turns them
* off or signs out, or when the secret is another one, the box is emptied.
*/
var MIN = 6e4;
var HOUR = 60 * MIN;
/** So many requests may be made each time it wakes up. Cloudflare's free plan allows 50. */
var BUDGET = 40;
var MANY = 40;
var AHEAD = 36 * HOUR;
var Enough = class extends Error {};
var list = (v, max) => Array.isArray(v) ? v.slice(0, max) : [];
var words = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
/** Only what makes sense is taken from what the app says. */
function signup(m, env) {
	const device = words(m.device, 64);
	if (!/^[\w-]{8,64}$/.test(device)) throw new Problem(400, "form", "That request could not be read.");
	const w = m.wishes ?? {};
	const minutes = (v, usual, from, to) => v === null ? null : typeof v === "number" && v >= from && v <= to ? Math.round(v) : usual;
	let tag = words(m.tag, 40);
	try {
		new Intl.DateTimeFormat(tag);
	} catch {
		tag = "en-GB";
	}
	const p = m.place;
	return {
		device,
		box: mailbox(m.box, env),
		wishes: {
			usual: minutes(w.usual, WISHES.usual, 0, 40320),
			whole: minutes(w.whole, WISHES.whole, -40320, 1439),
			leave: w.leave !== false,
			news: w.news !== false,
			morning: minutes(w.morning, WISHES.morning, 0, 1439),
			evening: minutes(w.evening, WISHES.evening, 0, 1439)
		},
		lang: m.lang === "nb" ? "nb" : "en",
		tag,
		h12: m.h12 === true,
		tz: zoneFor(words(m.tz, 60)) ? words(m.tz, 60) : "UTC",
		fahrenheit: m.fahrenheit === true,
		place: p && typeof p.lat === "number" && typeof p.lon === "number" ? {
			name: words(p.name, 100),
			lat: p.lat,
			lon: p.lon
		} : null,
		off: list(m.off, 300).map((x) => words(x, 600)).filter(Boolean),
		names: Object.fromEntries(Object.entries(m.names ?? {}).filter((e) => typeof e[1] === "string" && e[1]).slice(0, 300).map(([id, name]) => [id, words(name, 200)])),
		told: Object.fromEntries(Object.entries(m.told ?? {}).filter((e) => typeof e[1] === "boolean").slice(0, 300)),
		links: list(m.links, 30).flatMap((x) => {
			const { id, url, name } = x ?? {};
			const at = words(url, 2e3).trim().replace(/^webcals?:\/\//i, "https://");
			return typeof id === "string" && URL.canParse(at) && publicHost(new URL(at)) ? [{
				id: id.slice(0, 600),
				url: at,
				name: words(name, 200)
			}] : [];
		}),
		born: list(m.born, 2e3).flatMap((x) => Array.isArray(x) && words(x[0], 300) && isBorn(words(x[1], 10)) ? [[words(x[0], 300), x[1]]] : [])
	};
}
var Bell = class {
	box;
	env;
	clock;
	opened = null;
	books = /* @__PURE__ */ new Map();
	touched = /* @__PURE__ */ new Set();
	busy = false;
	left = 0;
	constructor(box, env, clock = Date.now) {
		this.box = box;
		this.env = env;
		this.clock = clock;
	}
	async store(key, value) {
		await this.box.put(key, await pack(value, `eventide-bell-1 ${key}`, this.env));
	}
	/** Undefined: there is nothing. Null: it cannot be read, which means that the secret is another one. */
	async fetch(key) {
		const sealed = await this.box.get(key);
		return sealed && unpack(sealed, `eventide-bell-1 ${key}`, this.env);
	}
	open() {
		return this.opened ??= (async () => {
			secretOf(this.env);
			const a = await this.fetch("account");
			if (a === null) await this.box.empty();
			return a ?? null;
		})().catch((e) => {
			this.opened = null;
			throw e;
		});
	}
	async close() {
		this.opened = Promise.resolve(null);
		this.books.clear();
		this.touched.clear();
		await this.box.empty();
	}
	async book(slot) {
		let b = this.books.get(slot);
		if (!b) this.books.set(slot, b = new Map((await this.fetch(slot))?.map(([href, etag, ics]) => [href, {
			etag,
			ics
		}]) ?? []));
		return b;
	}
	/** Writes down where things stand, and when to go on. */
	async save(a) {
		for (const slot of this.touched) {
			const b = this.books.get(slot);
			this.touched.delete(slot);
			if (b && a.kept.some((k) => k.slot === slot)) await this.store(slot, [...b].map(([href, v]) => [
				href,
				v.etag,
				v.ics
			]));
			else await this.box.drop(slot);
		}
		await this.store("account", a);
		await this.box.wake(Math.max(this.clock() + 50, Math.min(a.next, a.planned - AHEAD / 3, a.mine.length ? 0 : 1e400, ...a.post.map((l) => l.at), ...a.due.map((l) => l.at))));
	}
	async tell(m) {
		let a = await this.open();
		const now = this.clock();
		if (m.do === "on") {
			const s = signup(m, this.env);
			const was = a?.devices.find((d) => d.device === s.device);
			a ??= {
				session: m.session,
				origin: m.origin,
				devices: [],
				stamps: {},
				kept: [],
				slots: 0,
				due: [],
				planned: 0,
				rung: now,
				post: [],
				found: [],
				mine: [],
				again: [],
				next: 0,
				checked: null,
				refused: 0,
				since: 0,
				warned: false,
				shy: 0,
				wx: {}
			};
			this.opened = Promise.resolve(a);
			if (m.session.t >= a.session.t) a.session = m.session;
			a.origin = m.origin;
			a.devices = [...a.devices.filter((d) => d.device !== s.device && d.box.endpoint !== s.box.endpoint), {
				...s,
				seen: now,
				badge: was?.badge ?? 0
			}].sort((x, y) => y.seen - x.seen).slice(0, 12);
			a.planned = 0;
			if (!was || s.links.some((l) => !was.links.some((x) => x.url === l.url))) a.next = 0;
			if (a.kept.some((k) => k.read)) await this.replan(a);
			await this.save(a);
			return this.standing(a, s.device);
		}
		if (!a) return {
			on: false,
			checked: null
		};
		const device = a.devices.find((d) => d.device === m.device);
		switch (m.do) {
			case "off":
				a.devices = a.devices.filter((d) => d !== device);
				if (!a.devices.length) await this.close();
				else await this.save(a);
				return {
					on: false,
					checked: null
				};
			case "seen":
				if (device) {
					Object.assign(device, {
						seen: now,
						badge: Math.max(0, Math.min(999, Math.round(Number(m.badge)) || 0))
					});
					await this.save(a);
				}
				return this.standing(a, device?.device);
			case "test": {
				if (!device) return { fate: "gone" };
				const { names } = speak(device);
				const next = this.standing(a, device.device).next;
				const today = dayIn(zoneOf(device), now);
				const wall = next && utcToWall(zoneOf(device), next.at);
				const body = next ? tr`This is how it looks. Next up: ${next.title}, ${names.date(Math.floor(wall / DAY_MS), today)} ${names.time(wallMinutes(wall))}.` : tr`This is how it looks.`;
				const fate = await this.deliver(a, device, {
					kind: "word",
					at: now,
					until: now + 5 * MIN,
					title: tr`Notifications work`,
					body,
					to: "/"
				});
				if (a.devices.length) await this.save(a);
				else await this.close();
				return { fate };
			}
			case "later": {
				const at = Number(m.at);
				const to = words(m.to, 2e3);
				if (device && at > now && at < now + 2592e6 && to.startsWith("/?")) {
					a.post.push({
						kind: "word",
						device: device.device,
						at,
						until: at + HOUR,
						title: words(m.title, 300),
						body: words(m.body, 1e3),
						to
					});
					await this.save(a);
				}
				return { on: !!device };
			}
			case "signed":
				Object.assign(a, {
					session: m.session,
					refused: 0,
					warned: false,
					next: 0
				});
				await this.save(a);
				return {};
			case "mine":
				a.mine.push({
					href: pathOf(words(m.href, 4e3)),
					ics: typeof m.ics === "string" ? m.ics : null
				});
				await this.save(a);
				return {};
			case "again": {
				const href = pathOf(words(m.href, 4e3));
				a.mine = a.mine.filter((x) => x.href !== href);
				a.again.push(href);
				a.next = 0;
				await this.save(a);
				return {};
			}
			default: return this.standing(a, device?.device);
		}
	}
	standing(a, device) {
		const on = a.devices.some((d) => d.device === device);
		const next = [...a.due, ...a.post].filter((l) => l.device === device && (l.kind === "event" || l.kind === "leave") && l.at > this.clock()).sort((x, y) => x.at - y.at)[0];
		return {
			on,
			checked: a.checked,
			...(!a.checked || a.kept.some((k) => k.cal.source === "icloud" && !k.read)) && !a.refused && { reading: true },
			...a.refused > 2 ? { trouble: "signin" } : a.checked && this.clock() - a.checked > 3 * HOUR && { trouble: "away" },
			...next && { next: {
				title: next.title,
				at: next.at
			} }
		};
	}
	/** Sends what is due, then has a look at the calendars if it is time for that. Never fails: it always sets the alarm for the next time. */
	async wake() {
		if (this.busy) return;
		this.busy = true;
		this.left = BUDGET;
		let a = null;
		let locked = true;
		try {
			a = await this.open();
			locked = false;
			if (!a) return;
			await this.handOver(a);
			await this.ring(a);
			if (this.clock() >= a.next) {
				a.next = this.clock() + this.every(a);
				await this.check(a);
			}
			this.report(a);
			if (a.planned - this.clock() < AHEAD / 2) await this.replan(a);
			await this.ring(a);
		} catch (e) {
			if (a && e instanceof Enough) a.next = Math.min(a.next, this.clock() + 200);
		} finally {
			this.busy = false;
			try {
				if (a && await this.opened === a) {
					if (a.devices.length) await this.save(a);
					else await this.close();
				} else if (locked) await this.box.wake(this.clock() + HOUR);
			} catch {
				await this.box.wake(this.clock() + 10 * MIN).catch(() => void 0);
			}
			this.books.clear();
			this.touched.clear();
		}
	}
	spend = () => {
		if (this.left-- <= 0) throw new Enough();
	};
	/** Often enough by day, seldom at night, and hardly at all while nobody has signed in again. */
	every(a) {
		const own = Number(this.env.CHECK_EVERY);
		if (a.warned) return 6 * HOUR;
		if (own > 0) return own * MIN;
		const h = wallMinutes(utcToWall(a.devices[0] ? zoneOf(a.devices[0]) : UTC, this.clock())) / 60;
		return h >= 23 || h < 6 ? 20 * MIN : 5 * MIN;
	}
	/** Edits made in the app are in the copy at once: their alerts may be due before the calendars are read again, and they are no news. */
	async handOver(a) {
		if (!a.mine.length) return;
		const zone = a.devices[0] ? zoneOf(a.devices[0]) : UTC;
		for (const m of a.mine.splice(0)) {
			const k = a.kept.find((x) => x.cal.source === "icloud" && m.href.startsWith(x.cal.url));
			if (!k?.whole) continue;
			const book = await this.book(k.slot);
			if (m.ics === null) book.delete(m.href);
			else book.set(m.href, {
				etag: "",
				ics: lasts(k.cal.id, m.href, m.ics, zone, this.clock()) ? m.ics : ""
			});
			this.touched.add(k.slot);
		}
		await this.replan(a);
	}
	me = (a) => ({
		user: a.session.u,
		home: a.session.h
	});
	/** Sends everything that is due by now. */
	async ring(a) {
		const now = this.clock() + 250;
		a.rung = Math.max(a.rung, now);
		const [ready, wait] = [[...a.post, ...a.due].filter((l) => l.at <= now), a.post.filter((l) => l.at > now)];
		a.due = a.due.filter((l) => l.at > now);
		a.post = [...ready, ...wait];
		for (const d of [...a.devices]) {
			const all = ready.filter((l) => l.device === d.device);
			const news = all.filter((l) => l.kind === "news" && l.until > now);
			const groups = [...news.length > 3 ? [news] : news.map((l) => [l]), ...all.filter((l) => !news.includes(l)).map((l) => [l])];
			for (const g of groups) {
				const l = g[0];
				const done = () => a.post = a.post.filter((x) => !g.includes(x));
				if (l.until <= now) {
					done();
					continue;
				}
				this.spend();
				let n = g.length > 1 ? together(d, g) : l;
				if (l.kind === "morning" || l.kind === "evening") {
					const store = shelfOf(d, this.calendars(a, d), await this.resources(a, d));
					n = {
						...l,
						...summary(d, store, this.me(a), l.kind, this.clock(), await this.weather(a, d))
					};
				}
				if (l.kind === "news") d.badge += g.length;
				const fate = await this.deliver(a, d, n);
				done();
				if (fate === "later") {
					if (l.kind === "news") d.badge -= g.length;
					const tries = (l.tries ?? 0) + 1;
					a.post.push(...g.map((x) => ({
						...x,
						tries,
						at: this.clock() + Math.min(2 ** tries, 30) * MIN
					})));
				}
				if (fate === "gone") break;
			}
		}
		a.post = a.post.filter((l) => a.devices.some((d) => d.device === l.device));
	}
	async deliver(a, d, n) {
		const now = this.clock();
		const fate = await send(d.box, {
			title: n.title,
			body: n.body,
			to: n.to,
			lang: d.lang,
			ttl: Math.max(60, (n.until - now) / 1e3),
			...n.kind === "news" && { badge: d.badge },
			...n.call && { call: n.call }
		}, a.origin, a.stamps, this.env, now);
		if (fate === "gone") a.devices = a.devices.filter((x) => x !== d);
		return fate;
	}
	/** The last good forecast will do for a day: who gives it does not always answer a server. */
	async weather(a, d) {
		const p = d.place ?? placeForZone(d.tz);
		const key = `${p.lat.toFixed(2)} ${p.lon.toFixed(2)}`;
		const have = a.wx[key];
		if (have && this.clock() - have.at < 2 * HOUR) return have.f;
		try {
			this.spend();
			a.wx = { [key]: {
				at: this.clock(),
				f: await fetchForecast(p.lat, p.lon, d.tz, AbortSignal.timeout(8e3))
			} };
		} catch (e) {
			if (e instanceof Enough) throw e;
		}
		const f = a.wx[key];
		return f && this.clock() - f.at < 864e5 ? f.f : null;
	}
	/** The calendars of the account and those behind the links of this device, by the names it has for them. */
	calendars(a, d) {
		return a.kept.flatMap((k) => k.cal.id.startsWith("link:") ? d.links.filter((l) => l.url === k.cal.url).map((l) => ({
			...k.cal,
			id: l.id,
			name: l.name || k.cal.name
		})) : [{
			...k.cal,
			name: d.names[k.cal.id] ?? k.cal.name
		}]);
	}
	async resources(a, d) {
		const out = [];
		for (const k of a.kept) {
			const ids = k.cal.id.startsWith("link:") ? d.links.filter((l) => l.url === k.cal.url).map((l) => l.id) : [k.cal.id];
			const book = ids.length ? await this.book(k.slot) : /* @__PURE__ */ new Map();
			for (const calId of ids) for (const [href, v] of book) if (v.ics) out.push({
				calId,
				href: this.hrefFor(k, calId, href),
				etag: v.etag,
				ics: v.ics
			});
		}
		return out;
	}
	/** Events behind a link are named after the calendar they are shown in. */
	hrefFor = (k, calId, href) => k.cal.id.startsWith("link:") ? href.replace(`/${k.cal.id}/`, `/${calId}/`) : href;
	async replan(a) {
		const to = this.clock() + AHEAD;
		const due = [];
		for (const d of a.devices) {
			const res = await this.resources(a, d);
			due.push(...plan(d, shelfOf(d, this.calendars(a, d), res), this.me(a), a.rung, to).map((n) => ({
				...n,
				device: d.device
			})));
		}
		a.due = due;
		a.planned = to;
	}
	/** Tells each device what others did. */
	report(a) {
		const found = a.found.splice(0);
		if (!found.length) return;
		a.planned = 0;
		const me = this.me(a);
		const now = this.clock();
		const uid = (ics) => /^UID[^:]*:(.+?)\r?$/m.exec(ics ?? "")?.[1];
		const alive = new Set(found.map((f) => uid(f.after)));
		for (const d of a.devices) {
			if (!d.wishes.news) continue;
			const zone = zoneOf(d);
			for (const f of found) {
				const k = a.kept.find((x) => x.slot === f.slot);
				if (!k) continue;
				for (const cal of this.calendars({
					...a,
					kept: [k]
				}, d)) {
					if (d.off.includes(cal.id)) continue;
					const key = `${cal.id}\n${this.hrefFor(k, cal.id, f.href)}`;
					speak(d);
					if (!(!!asked(key, f.after, me) && !asked(key, f.before, me)) && !(d.told[cal.id] ?? (cal.shared || cal.source === "feed"))) continue;
					if (f.by && isMe({
						email: f.by.at,
						at: f.by.at
					}, me)) continue;
					let diff = difference(key, f.before || null, f.after, zone, dayIn(zone, now));
					if (diff && f.before === "") diff = {
						...diff,
						kind: "changed",
						parts: []
					};
					if (!diff || diff.now.end <= now && !(diff.was && diff.was.end > now)) continue;
					if (diff.kind === "deleted" && alive.has(uid(f.before))) continue;
					const h = {
						d: diff,
						key,
						cal,
						by: f.by?.name ?? "",
						after: f.after
					};
					a.post.push({
						...newsOf(d, h, me, now),
						device: d.device
					});
				}
			}
		}
	}
	async ask(a, method, path, body, depth = "1") {
		const s = a.session;
		const headers = body ? {
			"content-type": "application/xml; charset=utf-8",
			depth
		} : {};
		const { res, url } = await dav(new URL(path, s.o), basic(s.u, s.p), {
			method,
			headers,
			body
		}, this.env, Date.now() + 3e4, this.spend);
		if (res.status === 401) {
			await res.body?.cancel();
			throw new Problem(401, "signin", "The calendar server no longer accepts this password.");
		}
		if (url.origin !== s.o) a.session = {
			...s,
			o: url.origin
		};
		return {
			status: res.status,
			etag: res.headers.get("etag") ?? "",
			text: await res.text()
		};
	}
	async many(a, method, path, body, depth) {
		const r = await this.ask(a, method, path, body, depth);
		return {
			status: r.status,
			m: r.status === 207 ? answers(parseXml(r.text)) : null
		};
	}
	async check(a) {
		const now = this.clock();
		let shelf;
		try {
			const { m } = await this.many(a, "PROPFIND", a.session.h, question.calendars);
			if (!m) return;
			shelf = readCalendars(m.items, a.session.h, () => "#888888");
		} catch (e) {
			if (e instanceof Problem && e.code === "signin") this.refuse(a);
			throw e;
		}
		Object.assign(a, {
			refused: 0,
			warned: false,
			checked: now
		});
		const links = [...new Map(a.devices.flatMap((d) => d.links).map((l) => [l.url, l])).values()];
		const there = new Map([...shelf.list.map((l) => [l.cal.id, l]), ...links.map((l) => [`link:${l.url}`, { cal: {
			id: `link:${l.url}`,
			name: l.name,
			color: "#888888",
			source: "feed",
			url: l.url,
			readOnly: true,
			shared: false,
			order: 99
		} }])]);
		const unclear = new Set(shelf.unclear.map((h) => `ic:${h}`));
		for (const k of a.kept) if (!there.has(k.cal.id) && !unclear.has(k.cal.id)) this.touched.add(k.slot);
		const before = a.kept.length;
		a.kept = a.kept.filter((k) => there.has(k.cal.id) || unclear.has(k.cal.id));
		if (a.kept.length < before) a.planned = 0;
		for (const l of there.values()) {
			const k = a.kept.find((x) => x.cal.id === l.cal.id);
			if (k) k.cal = l.cal;
			else a.kept.push({
				slot: `c${++a.slots}`,
				cal: l.cal,
				read: 0,
				whole: 0,
				todo: []
			});
		}
		for (const href of a.again) {
			const k = a.kept.find((x) => x.cal.source === "icloud" && href.startsWith(x.cal.url));
			if (k && !k.todo.includes(href)) k.todo.push(href);
		}
		for (const k of [...a.kept]) {
			const l = there.get(k.cal.id);
			if (!l) continue;
			try {
				if (k.cal.source === "feed") {
					if (now - k.read >= Math.min(30 * MIN, this.every(a) * 6)) await this.readFeed(a, k);
				} else if (!k.whole || k.todo.length || now - k.whole > 2592e6 || (l.ctag ? l.ctag !== k.ctag : l.token ? l.token !== k.token : now - k.read > 30 * MIN)) await this.readCalendar(a, k, l);
			} catch (e) {
				if (e instanceof Enough || e instanceof Problem && e.code === "signin") throw e;
				k.read ||= now;
			}
		}
		a.again = [];
	}
	/** One refusal can be a hiccup. After three, over a quarter of an hour, somebody has to sign in again, and is told so once. */
	refuse(a) {
		const now = this.clock();
		if (!a.refused++) a.since = now;
		if (a.refused < 3 || now - a.since < Math.min(15 * MIN, this.every(a) * 2) || a.warned) return;
		a.warned = true;
		a.next = now + this.every(a);
		for (const d of a.devices) {
			speak(d);
			a.post.push({
				kind: "word",
				device: d.device,
				at: now,
				until: now + 3 * DAY_MS,
				title: tr`Sign in again`,
				body: tr`Your calendars can no longer be read. Open Eventide and sign in, or alerts for new events will not come.`,
				to: "/"
			});
		}
	}
	async readCalendar(a, k, l) {
		const url = k.cal.url;
		const now = this.clock();
		const zone = a.devices[0] ? zoneOf(a.devices[0]) : UTC;
		const book = await this.book(k.slot);
		const hush = new Set(a.again);
		const keep = (href, etag, ics, by) => {
			const was = book.get(href);
			book.set(href, {
				etag,
				ics: lasts(k.cal.id, href, ics, zone, now) ? ics : ""
			});
			this.touched.add(k.slot);
			if (k.whole && !hush.has(href) && was?.ics !== ics) a.found.push({
				slot: k.slot,
				href,
				before: was ? was.ics : null,
				after: ics,
				by
			});
			else a.planned = 0;
		};
		const lose = (href) => {
			const was = book.get(href);
			if (!book.delete(href)) return;
			this.touched.add(k.slot);
			if (k.whole && was.ics && !hush.has(href)) a.found.push({
				slot: k.slot,
				href,
				before: was.ics,
				after: null
			});
			else a.planned = 0;
		};
		let token = k.whole && now - k.whole < 2592e6 ? k.token : void 0;
		if (token) k.goal = l.ctag;
		for (let page = 0; token && page < 20; page++) {
			const { m } = await this.many(a, "REPORT", url, question.changes(token), "0");
			const c = m && changesIn(m.items, url);
			if (!c || !m.token) {
				token = void 0;
				break;
			}
			c.gone.forEach(lose);
			k.todo = [.../* @__PURE__ */ new Set([...k.todo.filter((h) => !c.gone.includes(h)), ...c.changed.filter(([href, etag]) => book.get(href)?.etag !== etag).map(([href]) => href)])];
			const last = !c.more || m.token === token;
			k.token = token = m.token;
			if (last) break;
		}
		if (!token && !(k.todo.length && !k.whole)) {
			const { m, status } = await this.many(a, "PROPFIND", url, question.versions);
			if (!m) throw new Problem(502, "upstream", `The calendar server would not list the events (${status}).`);
			const all = versionsIn(m.items);
			const { m: near } = await this.many(a, "REPORT", url, question.between(now - 2 * DAY_MS, now + 400 * DAY_MS));
			const got = new Map((near ? eventsIn(near.items) : []).map((e) => [e.href, e]));
			const gone = [...book.keys()].filter((h) => !all.has(h) && !got.has(h));
			if (k.whole > 0 && gone.length > Math.max(10, book.size / 2)) k.whole = 0;
			gone.forEach(lose);
			for (const e of got.values()) {
				const had = book.get(e.href);
				if (had?.etag !== e.etag) keep(e.href, e.etag, e.ics);
				else if (!had.ics) book.set(e.href, {
					etag: e.etag,
					ics: lasts(k.cal.id, e.href, e.ics, zone, now) ? e.ics : ""
				});
			}
			k.todo = [];
			for (const [href, etag] of all) {
				if (got.has(href)) continue;
				const had = book.get(href);
				if (had ? !etag || had.etag !== etag : !got.size) k.todo.push(href);
				else if (!had) book.set(href, {
					etag,
					ics: ""
				});
			}
			this.touched.add(k.slot);
			a.planned = 0;
			k.token = l.token;
			k.goal = l.ctag;
		}
		while (k.todo.length) {
			const some = k.todo.slice(0, MANY);
			const got = /* @__PURE__ */ new Set();
			if (now >= (k.single ?? 0)) {
				const who = k.cal.shared && k.whole > 0 && now >= a.shy;
				let r = await this.many(a, "REPORT", url, question.events(some, who));
				if (!r.m && who) {
					r = await this.many(a, "REPORT", url, question.events(some));
					if (r.m) a.shy = now + 7 * DAY_MS;
				}
				for (const e of r.m ? eventsIn(r.m.items) : []) {
					got.add(e.href);
					keep(e.href, e.etag, e.ics, e.by);
				}
				k.todo = k.todo.filter((h) => !got.has(h));
			}
			let alone = 0;
			for (const href of some.filter((h) => !got.has(h))) {
				const r = await this.ask(a, "GET", href);
				if (r.status === 429 || r.status === 503) throw new Problem(503, "busy", "The calendar server is busy. Wait a minute and try again.");
				if (r.status === 404 || r.status === 410) lose(href);
				else if (r.status === 200 && r.etag && /BEGIN:VCALENDAR/i.test(r.text)) {
					keep(href, r.etag.trim().replace(/^W\//, ""), r.text.replace(/\r\n/g, "\n"));
					alone++;
				}
				k.todo = k.todo.filter((h) => h !== href);
			}
			if (!got.size && alone > 1) k.single = now + 6 * HOUR;
		}
		if (!k.whole || !token) k.whole = now;
		k.read = now;
		k.ctag = k.goal;
	}
	async readFeed(a, k) {
		const now = this.clock();
		k.read = now;
		const { file, charset, etag } = await readLink(k.cal.url, k.etag ?? "", this.env, this.spend);
		if (!file) return;
		const zone = a.devices[0] ? zoneOf(a.devices[0]) : UTC;
		const book = await this.book(k.slot);
		const was = new Map([...book].filter(([, v]) => v.ics).map(([href, v]) => [href, v.ics]));
		const fresh = new Map(splitIcs(decodeIcs(file, charset), k.cal.id, k.cal.name || tr`Calendar`).resources.filter((r) => lasts(r.calId, r.href, r.ics, zone, now)).map((r) => [r.href, r.ics]));
		if (k.whole) a.found.push(...steps(was, fresh).map((s) => ({
			...s,
			slot: k.slot
		})));
		this.books.set(k.slot, new Map([...fresh].map(([href, ics]) => [href, {
			etag: "",
			ics
		}])));
		this.touched.add(k.slot);
		a.planned = 0;
		k.etag = etag;
		k.whole = now;
	}
};
// server/boxes.ts
/** Where the server keeps things on a computer of one's own: a folder for each account, and a timer. */
function boxes(dir, make) {
	const all = /* @__PURE__ */ new Map();
	const open = (name) => {
		let one = all.get(name);
		if (!one) {
			const folder = join(dir, name);
			let timer;
			one = make({
				async get(key) {
					const file = await readFile(join(folder, key)).catch(() => null);
					return file ? new Uint8Array(file) : void 0;
				},
				async put(key, value) {
					await mkdir(folder, {
						recursive: true,
						mode: 448
					});
					await writeFile(join(folder, `${key}.new`), value, { mode: 384 });
					await rename(join(folder, `${key}.new`), join(folder, key));
				},
				drop: (key) => rm(join(folder, key), { force: true }),
				async empty() {
					clearTimeout(timer);
					await rm(folder, {
						recursive: true,
						force: true
					});
				},
				async wake(at) {
					clearTimeout(timer);
					timer = setTimeout(() => void one.wake(), Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1));
					timer.unref();
				}
			});
			all.set(name, one);
		}
		return one;
	};
	if (existsSync(dir)) {
		for (const f of readdirSync(dir, { withFileTypes: true })) if (f.isDirectory()) open(f.name).wake();
	}
	return open;
}
function bells(dir, env) {
	const open = boxes(dir, (box) => new Bell(box, env));
	return (name, message) => open(name).tell(message);
}
function bags(dir, env) {
	const open = boxes(dir, (box) => new Bag(box, env));
	return async (name, pass, proven, body) => {
		const heard = await open(name).answer(pass, proven, body);
		return heard ? Response.json(heard) : new Response(null, { status: 428 });
	};
}
// server/drive.ts
/** How long it takes to drive somewhere. Free services on top of OpenStreetMap know that. They are asked from here, so they see two places and which server asks, and no more. */
/** They speak the same language (OSRM), and the second stands in for the first. */
var USUAL = ["https://routing.openstreetmap.de/routed-car", "https://router.project-osrm.org"];
var PATIENCE = 6e3;
/** Farther from a road than this, one does not get there by car: an island, a mountain. */
var OFF = 1500;
var MOST = 3;
var isPoint = (x) => Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === "number" && Number.isFinite(n)) && Math.abs(x[0]) <= 90 && Math.abs(x[1]) <= 180;
/** In seconds, one for each of `from`: -1 when no road leads there, null when that could not be said. */
async function ask$1(from, to, services) {
	const way = from.flatMap((p) => [p, to]).map(([lat, lon]) => `${lon.toFixed(5)},${lat.toFixed(5)}`).join(";");
	for (const at of services) try {
		const r = await fetch(`${at}/route/v1/driving/${way}?overview=false&continue_straight=false`, {
			headers: {
				"user-agent": "Eventide/1.0",
				accept: "application/json"
			},
			signal: AbortSignal.timeout(PATIENCE)
		});
		const a = JSON.parse(new TextDecoder().decode(await capped(r, 2e5)));
		if (a.code === "NoRoute" || a.code === "NoSegment") return from.length > 1 ? [...await ask$1(from.slice(0, 1), to, [at]), ...from.slice(1).map(() => null)] : [-1];
		const legs = a.routes?.[0]?.legs;
		if (a.code !== "Ok" || legs?.length !== from.length * 2 - 1) continue;
		const far = (i) => (a.waypoints?.[i]?.distance ?? 0) > OFF;
		return from.map((_, i) => far(2 * i) || far(2 * i + 1) ? -1 : Math.round(legs[2 * i].duration));
	} catch {}
	return from.map(() => null);
}
async function drives(m, env) {
	const { from, to } = m;
	if (!Array.isArray(from) || !from.length || from.length > MOST || !from.every(isPoint) || !isPoint(to)) throw new Problem(400, "form", "That request could not be read.");
	const own = env.ROUTE_SERVERS?.split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
	const secs = await ask$1(from, to, own?.length ? own : USUAL);
	if (secs.every((s) => s === null || !Number.isFinite(s))) throw new Problem(502, "drive", "The driving time could not be looked up.");
	return { secs };
}
// server/gateway.ts
/**
* The one part that talks to Apple for the app.
*
* Browsers may not call caldav.icloud.com themselves, so this turns a request from the app into a
* CalDAV request and hands the answer back. It is a plain (Request) => Response function, so the same
* file runs in Node and as a Cloudflare Worker.
*
* It stores nothing itself. The app-specific password travels inside a cookie that is encrypted with
* SESSION_SECRET, cannot be read by scripts, and is only ever sent back to this server. Only for those who
* turn notifications on, a copy is handed to bell.ts, which has to ask the calendar server while the app is closed.
* What is to be the same on every device of an account is kept by bag.ts.
*/
var METHODS = /* @__PURE__ */ new Set([
	"PROPFIND",
	"REPORT",
	"GET",
	"PUT",
	"DELETE"
]);
var MAX_BODY = 2e6;
var json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
	status,
	headers: {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
		...headers
	}
});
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
var XML = {
	"content-type": "application/xml; charset=utf-8",
	depth: "0"
};
/** The address inside one property. That is all that is needed here. */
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
var who = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:current-user-principal/></d:prop></d:propfind>";
/** Who is this, and on which of Apple's machines are the calendars? */
async function discover(start, auth, env) {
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
async function read(req, max = 2e4) {
	try {
		const v = JSON.parse(await limited(req, max));
		if (v && typeof v === "object") return v;
	} catch (e) {
		if (e instanceof Problem) throw e;
	}
	throw new Problem(400, "form", "That request could not be read.");
}
var fields = async (req) => Object.fromEntries(Object.entries(await read(req)).filter((e) => typeof e[1] === "string"));
/** The accounts this installation is for. None: whoever has one. */
var listed = (env) => (env.ALLOWED_USERS ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
async function login(req, env, secure, before) {
	secretOf(env);
	const f = await fields(req);
	const user = (f.user ?? "").trim();
	let password = (f.password ?? "").trim();
	if (!user || !password || user.length > 200 || password.length > 200 || /[\r\n:]/.test(user)) throw new Problem(400, "form", "Fill in both the email address and the password.");
	const only = listed(env);
	if (only.length && !only.includes(user.toLowerCase())) throw new Problem(403, "user", "This installation only accepts the accounts its owner listed.");
	const start = f.server && f.server !== "https://caldav.icloud.com" ? URL.canParse(f.server) ? new URL(f.server) : null : new URL(`${APPLE}/`);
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
	await ring(s, env, {
		do: "signed",
		session: s
	});
	if (before && f.device && env.bell && await bellOf(before, env) !== await bellOf(s, env)) await ring(before, env, {
		do: "off",
		device: f.device
	});
	return json(200, {
		user,
		home: s.h
	}, { "set-cookie": cookie(secure, await seal(s, env), YEAR) });
}
/** Stands for something without telling what it is. */
async function markOf(what, env) {
	const key = await crypto.subtle.importKey("raw", enc$1.encode(secretOf(env)), {
		name: "HMAC",
		hash: "SHA-256"
	}, false, ["sign"]);
	return b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc$1.encode(what))));
}
/** The one who watches this account's calendars. Apple's machines count as one: accounts move between them. */
var bellOf = (s, env) => markOf(`eventide-bell-1\n${servers(env).includes(s.o) ? s.o : APPLE}\n${s.u.toLowerCase()}`, env);
/** In passing: whatever comes of it, the app gets its answer. */
var ring = async (s, env, message) => {
	if (env.bell) await env.bell(await bellOf(s, env), message).catch(() => void 0);
};
/** What the app has to say about notifications goes straight to the one who sends them. */
async function talk(req, s, env) {
	if (!env.bell) throw new Problem(501, "nobell", "This server cannot send notifications.");
	const m = await read(req, 2e5);
	if (![
		"on",
		"off",
		"look",
		"test",
		"seen",
		"later"
	].includes(String(m.do))) throw new Problem(400, "form", "That request could not be read.");
	const say = {
		...m,
		session: s,
		origin: new URL(req.url).origin
	};
	return json(200, await env.bell(await bellOf(s, env), say));
}
/** An Apple Account has several addresses to sign in with, but only one folder. Elsewhere several people may share one. */
var bagOf = (s, env) => markOf(`eventide-bag-1\n${servers(env).includes(s.o) ? `${s.o}\n${s.u.toLowerCase()}` : APPLE}\n${s.h}`, env);
var keysOf = (s, env) => Promise.all([bagOf(s, env), markOf(`eventide-pass-1\n${s.p}`, env)]);
/** This device takes no part any more. In passing: the others only see it for a while longer if that does not work. */
async function leave(s, env, device) {
	if (env.bag) await env.bag(...await keysOf(s, env), false, JSON.stringify({ bye: device })).then((r) => r.body?.cancel()).catch(() => void 0);
}
/**
* The cookie alone is not enough for this: it goes on being valid when its password was taken back at Apple's. So once a day the
* calendar server is asked whether the password is still good.
*/
async function bag(req, s, env) {
	if (!env.bag) throw new Problem(501, "nobag", "This server cannot keep anything.");
	const body = await limited(req, MAX_BODY);
	const [name, pass] = await keysOf(s, env);
	let r = await env.bag(name, pass, false, body);
	if (r.status === 428) {
		const until = Date.now() + TIMEOUT;
		const good = (at) => ask(at, basic(s.u, s.p), "current-user-principal", who, env, until);
		await good(new URL(s.h, s.o)).catch((e) => {
			if (e instanceof Problem && e.code === "refused") return good(new URL("/", servers(env).includes(s.o) ? s.o : APPLE));
			throw e;
		}).catch((e) => {
			throw e instanceof Problem && e.code === "denied" ? new Problem(401, "signin", "The calendar server no longer accepts this password.") : e;
		});
		r = await env.bag(name, pass, true, body);
	}
	return new Response(r.body, {
		status: r.status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
			"x-content-type-options": "nosniff"
		}
	});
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
	const auth = basic(s.u, s.p);
	const edit = method === "PUT" || method === "DELETE";
	const told = edit ? ring(s, env, {
		do: "mine",
		href: u.pathname,
		ics: body ?? null
	}) : null;
	const { res, url } = await dav(u, auth, {
		method,
		headers,
		body
	}, env).catch(async (e) => {
		if (edit) await told.then(() => ring(s, env, {
			do: "again",
			href: u.pathname
		}));
		throw e;
	});
	if (edit) await told.then(() => res.ok ? void 0 : ring(s, env, {
		do: "again",
		href: u.pathname
	}));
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
/** Reads a public calendar link. Handed on as it is: the app finds out how it is written. */
async function feed(req, env) {
	const f = await fields(req);
	const { file, charset, etag } = await readLink(f.url ?? "", f.etag ?? "", env);
	if (!file) return new Response(null, {
		status: 304,
		headers: { "cache-control": "no-store" }
	});
	const h = {
		"content-type": `text/calendar${charset ? `; charset=${charset}` : ""}`,
		"cache-control": "no-store",
		"x-content-type-options": "nosniff"
	};
	if (etag) h["x-feed-etag"] = etag;
	return new Response(file, { headers: h });
}
/**
* The contacts of this account, for the birthdays in them. The app asks for them only when somebody wants that. First it hears where
* the address books are, then it asks each for its cards. They are passed on as they come: nothing of them is read or kept here.
*/
async function contacts(req, s, env) {
	const f = await read(req, 4e5);
	const until = Date.now() + WHOLE;
	const get = async (url, body, depth = "0", method = "PROPFIND") => {
		const r = await dav(url, basic(s.u, s.p), {
			method,
			headers: {
				...XML,
				depth
			},
			body
		}, env, until);
		if (r.res.status === 401 || r.res.status === 403) throw new Problem(502, "contacts", "This sign-in may not read your contacts.");
		return r;
	};
	if (typeof f.book === "string") {
		const book = URL.canParse(f.book) ? new URL(f.book) : null;
		if (!book || !allowed(book, env)) throw new Problem(403, "path", "That address is outside your contacts.");
		const some = Array.isArray(f.some) ? f.some.filter((h) => typeof h === "string") : [];
		const { res } = await (f.list === true ? get(book, asking.list, "1") : get(book, some.length ? asking.some(some) : asking.born, "1", "REPORT"));
		return new Response(res.body, {
			status: res.status,
			headers: {
				"content-type": "application/xml; charset=utf-8",
				"cache-control": "no-store",
				"x-content-type-options": "nosniff"
			}
		});
	}
	const step = async (url, body, prop) => {
		const { res, url: at } = await get(url, body);
		const href = res.status < 300 ? hrefIn(await res.text(), prop) : null;
		if (!href) throw new Problem(502, "contacts", `No contacts were found for this account (${res.status}).`);
		return new URL(href, at);
	};
	const { res, url } = await get(await step(await step(servers(env).includes(s.o) ? new URL("/.well-known/carddav", s.o) : new URL(`https://contacts.icloud.com${s.o.endsWith(".cn") ? ".cn" : ""}/`), who, "current-user-principal"), asking.home, "addressbook-home-set"), asking.books, "1");
	return json(200, { books: (answers(parseXml(await res.text()))?.items.filter(isBook) ?? []).map((b) => ({
		at: new URL(b.href, url).href,
		version: versionOf(b)
	})) });
}
async function gateway(req, env) {
	const url = new URL(req.url);
	const secure = url.protocol === "https:";
	try {
		fromApp(req);
		const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
		if (!secure && !local && env.ALLOW_HTTP !== "1") throw new Problem(403, "insecure", "Open the app over https. Over plain http the password could be read on the network.");
		const route = `${req.method} ${url.pathname}`;
		const token = readCookie(req, cookieName(secure));
		if (route === "POST /api/login") return await login(req, env, secure, token && env.bell ? await unseal(token, env).catch(() => null) : null);
		const s = token && (route !== "POST /api/logout" || env.bell || env.bag) ? await unseal(token, env) : null;
		if (route === "POST /api/logout") {
			const { device } = await fields(req).catch(() => ({ device: "" }));
			if (s && device) await Promise.all([ring(s, env, {
				do: "off",
				device
			}), leave(s, env, device)]);
			return json(200, {}, { "set-cookie": cookie(secure, "", 0) });
		}
		if (route === "GET /api/me") {
			secretOf(env);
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
			const bell = env.bell ? await publicKey(env).catch(() => void 0) : void 0;
			return json(200, {
				user: s.u,
				home: s.h,
				server: servers(env).includes(s.o) ? s.o : void 0,
				servers: servers(env),
				open,
				bell,
				bag: !!env.bag
			}, renew);
		}
		if (!s) throw new Problem(401, "signin", "Sign in again to keep syncing.");
		if (route === "POST /api/dav") return await passDav(req, s, env, secure);
		if (route === "POST /api/feed") return await feed(req, env);
		if (route === "POST /api/contacts") return await contacts(req, s, env);
		if (route === "POST /api/drive") return json(200, await drives(await read(req), env));
		if (route === "POST /api/bell") return await talk(req, s, env);
		if (route === "POST /api/bag") return await bag(req, s, env);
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
var secretFile = process.env.SECRET_FILE ?? join(root, ".data", "session-secret");
/** Without a secret of its own, the server makes one and keeps it next to the app. */
function secret() {
	if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
	const file = secretFile;
	if (!existsSync(file)) {
		mkdirSync(dirname(file), {
			recursive: true,
			mode: 448
		});
		writeFileSync(file, randomBytes(32).toString("base64url"), { mode: 384 });
	}
	return readFileSync(file, "utf8").trim();
}
var { ALLOWED_USERS, CALDAV_SERVERS, ALLOW_HTTP, CHECK_EVERY, PUSH_SERVERS, ROUTE_SERVERS } = process.env;
var env = {
	SESSION_SECRET: secret(),
	ALLOWED_USERS,
	CALDAV_SERVERS,
	ALLOW_HTTP,
	CHECK_EVERY,
	PUSH_SERVERS,
	ROUTE_SERVERS,
	fetchPublic
};
env.bell = bells(join(dirname(secretFile), "bell"), env);
env.bag = bags(join(dirname(secretFile), "bag"), env);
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
