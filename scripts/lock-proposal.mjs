// Password-protect a standalone HTML page.
//
// The page is encrypted with the password (PBKDF2 + AES-GCM), so the readable
// version is never published or committed. The output is a small gate page with
// one password field that decrypts the real page in the visitor's browser.
//
// Usage:
//   PROPOSAL_PASSWORD='...' node scripts/lock-proposal.mjs psyft
//
// Reads  private/proposals/<name>/**/index.html  (git-ignored, the readable source)
// Writes public/proposals/<name>/**/index.html   (safe to commit)
//
// If private/proposals/<name>/tracker.js exists it is added to every page, inside
// the encrypted part, with TWC_PROPOSAL and TWC_PAGE set for it.
//
// Every page under one name shares the password, and a visitor who unlocks one
// page is not asked again on the others. Re-run after every edit to a source.
// Re-running with the same password keeps existing visitors unlocked; a new
// password asks everyone again.

import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { webcrypto as crypto } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ITERATIONS = 600000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const name = process.argv[2];
const password = process.env.PROPOSAL_PASSWORD;

if (!name || !/^[a-z0-9-]+$/.test(name)) {
  console.error("Usage: PROPOSAL_PASSWORD='...' node scripts/lock-proposal.mjs <name>");
  process.exit(1);
}
if (!password) {
  console.error("Set PROPOSAL_PASSWORD to the password visitors will type.");
  process.exit(1);
}

const srcDir = path.join(root, "private", "proposals", name);
const outDir = path.join(root, "public", "proposals", name);
const pages = (await readdir(srcDir, { recursive: true })).filter((f) => path.basename(f) === "index.html").sort();
if (!pages.length) {
  console.error(`No index.html found under ${path.relative(root, srcDir)}`);
  process.exit(1);
}

const b64 = (buf) => Buffer.from(buf).toString("base64");

// Reuse the salt of an earlier run so the same password gives the same key.
let salt = crypto.getRandomValues(new Uint8Array(16));
try {
  const prev = (await readFile(path.join(outDir, "index.html"), "utf8")).match(/salt:"([A-Za-z0-9+/=]+)"/);
  if (prev) salt = new Uint8Array(Buffer.from(prev[1], "base64"));
} catch {}

const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
const key = await crypto.subtle.deriveKey(
  { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
  base,
  { name: "AES-GCM", length: 256 },
  false,
  ["encrypt"],
);

let tracker = "";
try {
  tracker = await readFile(path.join(srcDir, "tracker.js"), "utf8");
} catch {}

for (const rel of pages) {
let html = await readFile(path.join(srcDir, rel), "utf8");
if (tracker) {
  const pageName = path.dirname(rel) === "." ? "main" : path.dirname(rel);
  const tag = `<script>var TWC_PROPOSAL=${JSON.stringify(name)},TWC_PAGE=${JSON.stringify(pageName)};\n${tracker}</script>\n`;
  if (!html.includes("</body>")) throw new Error(`${rel} has no </body> to place the tracker before`);
  html = html.replace("</body>", () => tag + "</body>");
}
html = new TextEncoder().encode(html);
const iv = crypto.getRandomValues(new Uint8Array(12));
const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, html);
const out = path.join(outDir, rel);

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Private page · That Works Co</title>
<meta name="robots" content="noindex, nofollow">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700&family=Instrument+Sans:wght@400;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#f4f6f5;--surface:#fff;--ink:#14211f;--muted:#5a6b68;--line:#d9e0de;--accent:#e2572b}
@media (prefers-color-scheme: dark){:root{--bg:#0f1716;--surface:#172221;--ink:#e9f0ee;--muted:#9bb0ac;--line:#2a3937;--accent:#ff7a4d;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font-family:"Instrument Sans","Segoe UI",system-ui,sans-serif;font-size:16px;line-height:1.5}
form{width:100%;max-width:380px;background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:28px;display:flex;flex-direction:column;gap:14px}
.eyebrow{font-size:.8rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:600;margin:0}
h1{font-family:"Bricolage Grotesque","Avenir Next","Segoe UI",sans-serif;font-size:1.7rem;line-height:1.15;letter-spacing:-.01em;margin:0}
label{font-size:.95rem;color:var(--muted)}
input{width:100%;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:11px 12px}
button{font:inherit;font-weight:600;cursor:pointer;border:0;border-radius:10px;padding:11px 14px;background:var(--accent);color:#fff}
button:disabled{opacity:.6;cursor:default}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
#msg{font-size:.9rem;color:var(--accent);min-height:1.4em;margin:0}
</style>
</head>
<body>
<form id="gate" hidden>
  <p class="eyebrow">That Works Co</p>
  <h1>This page is private</h1>
  <label for="pw">Enter the password to open it.</label>
  <input id="pw" type="password" autocomplete="current-password" autofocus required>
  <button id="go" type="submit">Open</button>
  <p id="msg" role="alert"></p>
</form>
<noscript>This page needs JavaScript to open.</noscript>
<script>
(function(){
  var P={salt:"${b64(salt)}",iv:"${b64(iv)}",data:"${b64(data)}",iter:${ITERATIONS}};
  var STORE="twc-unlock:${name}";
  var bytes=function(s){return Uint8Array.from(atob(s),function(c){return c.charCodeAt(0)})};
  var gate=document.getElementById("gate"),pw=document.getElementById("pw"),go=document.getElementById("go"),msg=document.getElementById("msg");
  function importKey(raw){return crypto.subtle.importKey("raw",raw,"AES-GCM",false,["decrypt"])}
  function derive(password){
    return crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"])
      .then(function(b){return crypto.subtle.deriveBits({name:"PBKDF2",salt:bytes(P.salt),iterations:P.iter,hash:"SHA-256"},b,256)});
  }
  function open(raw){
    return importKey(raw).then(function(k){return crypto.subtle.decrypt({name:"AES-GCM",iv:bytes(P.iv)},k,bytes(P.data))})
      .then(function(buf){
        var html=new TextDecoder().decode(buf);
        try{localStorage.setItem(STORE,btoa(String.fromCharCode.apply(null,new Uint8Array(raw))))}catch(e){}
        // Replacing the document only works once the gate page has finished parsing.
        var swap=function(){document.open();document.write(html);document.close()};
        if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",swap);else swap();
      });
  }
  function show(){gate.hidden=false;pw.focus()}
  if(!window.crypto||!crypto.subtle){gate.hidden=false;pw.disabled=go.disabled=true;msg.textContent="This page needs a secure (https) connection to open.";return}
  var saved=null;try{saved=localStorage.getItem(STORE)}catch(e){}
  if(saved){open(bytes(saved).buffer).catch(function(){try{localStorage.removeItem(STORE)}catch(e){}show()})}else show();
  gate.addEventListener("submit",function(e){
    e.preventDefault();go.disabled=true;msg.textContent="";
    derive(pw.value).then(function(raw){try{sessionStorage.setItem("twc-entered:${name}","1")}catch(e){}return open(raw)}).catch(function(){go.disabled=false;msg.textContent="That password didn't work. Try again.";pw.select()});
  });
})();
</script>
</body>
</html>
`;

await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, page);
console.log(`Locked ${path.relative(root, path.join(srcDir, rel))} -> ${path.relative(root, out)} (${page.length} bytes)`);
}
