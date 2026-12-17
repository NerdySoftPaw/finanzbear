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
})(globalThis);
