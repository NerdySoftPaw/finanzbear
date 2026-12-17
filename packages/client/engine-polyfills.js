// Polyfills for Apple's JavaScriptCore (no TextEncoder/TextDecoder/crypto there).
// Loaded before the engine bundle (esbuild banner), because fflate checks at module init.
(function (g) {
  if (typeof g.TextEncoder === "undefined") {
    g.TextEncoder = function TextEncoder() {};
    g.TextEncoder.prototype.encode = function (s) {
      s = String(s);
      var out = [];
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
          var d = s.charCodeAt(i + 1);
          if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
        }
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
      return new Uint8Array(out);
    };
  }
  if (typeof g.TextDecoder === "undefined") {
    g.TextDecoder = function TextDecoder(label) { this.encoding = (label || "utf-8").toLowerCase(); };
    g.TextDecoder.prototype.decode = function (bytes) {
      var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      if (this.encoding !== "utf-8" && this.encoding !== "utf8") { var r = ""; for (var j = 0; j < b.length; j++) r += String.fromCharCode(b[j]); return r; }
      var s = "", i = 0;
      while (i < b.length) {
        var c = b[i++];
        if (c < 0x80) s += String.fromCharCode(c);
        else if (c < 0xe0) s += String.fromCharCode(((c & 31) << 6) | (b[i++] & 63));
        else if (c < 0xf0) s += String.fromCharCode(((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63));
        else { var cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63); cp -= 0x10000; s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023)); }
      }
      return s;
    };
  }
  if (typeof g.crypto === "undefined") g.crypto = {};
  if (typeof g.crypto.randomUUID === "undefined") {
    // The host may inject real randomness as __fbRandomBytes(n) → number[].
    var bytes = function (n) {
      if (typeof g.__fbRandomBytes === "function") return g.__fbRandomBytes(n);
      var a = []; for (var i = 0; i < n; i++) a.push(Math.floor(Math.random() * 256)); return a;
    };
    g.crypto.getRandomValues = function (arr) { var r = bytes(arr.length); for (var i = 0; i < arr.length; i++) arr[i] = r[i]; return arr; };
    g.crypto.randomUUID = function () {
      var b = bytes(16); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
      var h = b.map(function (x) { return (x + 256).toString(16).slice(1); }).join("");
      return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
    };
  }

  // ---------- for lib-fints (FinTS) ----------
  if (typeof g.console === "undefined") g.console = { log: function () {}, warn: function () {}, error: function () {}, info: function () {}, debug: function () {} };
  if (typeof g.AbortSignal === "undefined") g.AbortSignal = { timeout: function () { return undefined; } };
  // Minimal Buffer: latin1 / binary / base64 / utf8 – all lib-fints needs.
  if (typeof g.Buffer === "undefined") {
    var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var b64index = {};
    for (var k = 0; k < 64; k++) b64index[B64.charAt(k)] = k;
    var Buf = function (arr) { var u = new Uint8Array(arr); Object.setPrototypeOf(u, Buf.prototype); return u; };
    Buf.prototype = Object.create(Uint8Array.prototype);
    Buf.prototype.constructor = Buf;
    Buf.from = function (v, enc) {
      enc = (enc || "utf8").toLowerCase();
      if (typeof v !== "string") return Buf(v);
      var out = [], i;
      if (enc === "latin1" || enc === "binary") { for (i = 0; i < v.length; i++) out.push(v.charCodeAt(i) & 255); return Buf(out); }
      if (enc === "base64") {
        var clean = v.replace(/[^A-Za-z0-9+/]/g, ""), bits = 0, val = 0;
        for (i = 0; i < clean.length; i++) { val = (val << 6) | b64index[clean.charAt(i)]; bits += 6; if (bits >= 8) { bits -= 8; out.push((val >> bits) & 255); } }
        return Buf(out);
      }
      return Buf(new g.TextEncoder().encode(v));
    };
    Buf.isBuffer = function (x) { return x instanceof Buf; };
    Buf.prototype.toString = function (enc) {
      enc = (enc || "utf8").toLowerCase();
      var i, s = "";
      if (enc === "latin1" || enc === "binary") { for (i = 0; i < this.length; i++) s += String.fromCharCode(this[i]); return s; }
      if (enc === "base64") {
        for (i = 0; i < this.length; i += 3) {
          var n = (this[i] << 16) | ((this[i + 1] || 0) << 8) | (this[i + 2] || 0);
          s += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63) + (i + 1 < this.length ? B64.charAt((n >> 6) & 63) : "=") + (i + 2 < this.length ? B64.charAt(n & 63) : "=");
        }
        return s;
      }
      return new g.TextDecoder("utf-8").decode(this);
    };
    g.Buffer = Buf;
  }
  // fetch over the native bridge (Swift URLSession): __fbHttp(id, url, method, headersJson, body)
  // answers later with FB.httpDone(id, status, text, error).
  if (typeof g.fetch === "undefined" && typeof g.__fbHttp === "function") {
    g.__fbPendingHttp = {};
    var nextHttp = 1;
    g.fetch = function (url, init) {
      init = init || {};
      return new Promise(function (resolve, reject) {
        var id = nextHttp++;
        g.__fbPendingHttp[id] = { resolve: resolve, reject: reject };
        g.__fbHttp(id, String(url), init.method || "GET", JSON.stringify(init.headers || {}), init.body == null ? "" : String(init.body));
      });
    };
  }
})(globalThis);
