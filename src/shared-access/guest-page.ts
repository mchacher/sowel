// ============================================================
// Spec 181 R5 — the page a visitor opens in front of the gate.
//
// A few kilobytes of its own, served from strings: not the SPA, no framework,
// nothing fetched from elsewhere. It talks to its API by a RELATIVE path
// (`api/...` under `/access/`), so an alias host that rewrites everything to
// `/access/` works without a second rule.
//
// What it shows of a command is the echo of this phone's own presses, never
// the gate's state (R4.16, R5.22). When the core could follow the press from
// the gate's own contact (spec 188 O8), the echo includes its outcome — read
// from that press's own journal row in the session, never from another
// equipment. The control is a movement: the disc is pulled upward out of its
// socket (R5.20); the keyboard confirms with a second
// Enter instead (R5.21). The screen never scrolls: the phone's journal and the
// QR code to bring another phone in live behind the gear (R5.22).
//
// Put on the home screen, it must still know its phone (R5.24): an iOS
// home-screen app starts with storage of its own, empty, so the token also
// rides in the address bar's fragment, which the installed app is started on.
// ============================================================

export const GUEST_PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
  "img-src 'self' data:; manifest-src 'self'; base-uri 'none'; form-action 'none'; " +
  "frame-ancestors 'none'";

const escapeHtml = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface GuestBranding {
  name: string;
  version: string;
}

/**
 * The page. No `<link rel="manifest">` in it: the script adds one once the
 * phone's token is in the address bar, so the manifest's start URL — the
 * document's URL, since the manifest names none — carries it (R5.24).
 */
export const guestHtml = (b: GuestBranding) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0a0705">
<meta name="referrer" content="no-referrer">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="${escapeHtml(b.name)}">
<meta name="sowel-app-version" content="${escapeHtml(b.version)}">
<title>${escapeHtml(b.name)}</title>
<link rel="icon" href="icon-192.png?v=${escapeHtml(b.version)}" type="image/png">
<link rel="apple-touch-icon" href="apple-touch-icon.png?v=${escapeHtml(b.version)}">
<link rel="stylesheet" href="style.css">
</head>
<body>
<main class="screen" id="screen">
  <section class="codescreen" id="codescreen" hidden>
    <h1 id="codeTitle">Accès</h1>
    <p id="codeHint">Entrez le code qu'on vous a communiqué.</p>
    <form id="codeForm" autocomplete="off">
      <input id="codeInput" inputmode="text" autocapitalize="characters" autocomplete="one-time-code"
             spellcheck="false" placeholder="XXXX-XXXX" aria-label="Code">
      <button type="submit" id="codeGo">Valider</button>
    </form>
    <p class="err" id="codeErr" role="alert"></p>
  </section>

  <section class="main" id="main" hidden>
    <header class="top">
      <div class="brand" id="brand"></div>
      <span class="pill idle" id="pill"><span class="dot"></span><span id="pillText"></span></span>
      <button class="gear sharebtn" id="shareBtn" type="button" aria-controls="sheet">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"></path></svg>
      </button>
      <button class="gear" id="gear" type="button" aria-controls="sheet" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
      </button>
    </header>
    <div class="discs" id="discs"></div>
    <footer class="foot">
      <div class="install" id="install" hidden>
        <p id="installText"></p>
        <button class="btn" id="installGo" type="button" hidden></button>
        <button class="x" id="installClose" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
      </div>
      <p class="msg" id="msg" role="status"></p>
      <div class="prog" id="prog">
        <div class="bar"><i id="barFill"></i></div>
        <div class="row"><span id="progLeft"></span><span id="progRight"></span></div>
      </div>
      <p class="last" id="last"></p>
    </footer>
  </section>

  <section class="sheet" id="sheet" role="dialog" aria-modal="true" aria-labelledby="shTitle">
    <div class="shtop">
      <h2 id="shTitle">Réglages</h2>
      <button class="x" id="shClose" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>
    </div>
    <div class="shbody">
      <div class="card">
        <h3 id="shareTitle">Partager cet accès</h3>
        <div class="share" id="share" hidden>
          <p id="shareHint"></p>
          <img class="qr" id="qr" alt="">
          <div class="acts">
            <button class="btn" id="send" type="button" hidden></button>
            <button class="btn" id="copy" type="button"></button>
          </div>
        </div>
        <p class="refuse" id="shareErr" role="status"></p>
      </div>
      <div class="card">
        <h3 id="jTitle">Vos commandes</h3>
        <div id="jRows"></div>
      </div>
    </div>
  </section>
  <p class="loading" id="loading">…</p>
</main>
<script src="app.js"></script>
</body>
</html>
`;

export const GUEST_CSS = `:root{--night:#0a0705;--ink:#f3ece4;--muted:#8d8177;--glow:#e8963c;--glow2:#f5b164;--bad:#f0a79d}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
html,body{height:100%}
body{margin:0;background:var(--night);color:var(--ink);overflow:hidden;
  font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
[hidden]{display:none!important}
.screen{position:relative;height:100vh;height:100dvh;max-width:480px;margin:0 auto;display:flex;flex-direction:column;overflow:hidden;
  padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
.screen::before{content:"";position:absolute;inset:-30% -20% auto -20%;height:70%;
  background:radial-gradient(60% 60% at 50% 40%,rgba(232,150,60,.20),transparent 70%);pointer-events:none}
.loading{margin:auto;color:var(--muted)}
.main{flex:1;min-height:0;display:flex;flex-direction:column;position:relative}
.top{position:relative;padding:22px 56px 0;text-align:center}
.gear,.x{width:44px;height:44px;border-radius:50%;border:0;background:transparent;color:var(--muted);
  display:grid;place-items:center;cursor:pointer;padding:0}
.gear{position:absolute;top:12px;right:8px}
.sharebtn{right:auto;left:8px}
.gear svg,.x svg{width:22px;height:22px}
.gear:hover,.gear:focus-visible,.x:hover,.x:focus-visible{color:var(--ink);background:rgba(255,255,255,.06);outline:none}
.brand{font-size:24px;font-weight:600;margin:0 0 12px;letter-spacing:-.01em;overflow-wrap:anywhere}
.pill{display:inline-flex;align-items:center;gap:7px;border:1px solid rgba(232,150,60,.35);
  background:rgba(232,150,60,.10);color:var(--glow2);border-radius:999px;padding:5px 12px;font-size:13px;min-height:27px}
.pill .dot{width:7px;height:7px;border-radius:50%;background:var(--glow2);animation:blink 1.4s ease-in-out infinite}
.pill.idle{border-color:rgba(255,255,255,.10);background:rgba(255,255,255,.04);color:var(--muted)}
.pill.idle .dot{background:var(--muted);animation:none}
.pill.bad{border-color:rgba(226,104,91,.45);background:rgba(226,104,91,.12);color:var(--bad)}
.pill.bad .dot{background:var(--bad);animation:none}
@keyframes blink{0%,100%{opacity:1}50%{opacity:.25}}
.discs{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:8px 0}
.arena{position:relative;width:100%;flex:1 1 0;min-height:0;max-height:330px;display:flex;align-items:center;justify-content:center}
.discs.many .arena{max-height:270px}
.gname{position:absolute;bottom:4px;left:0;right:0;text-align:center;font-size:14px;color:var(--muted)}
.halo{position:absolute;border-radius:50%;border:1px solid rgba(255,255,255,.05);pointer-events:none;width:300px;height:300px}
.halo.h2{width:240px;height:240px;border-color:rgba(232,150,60,.10)}
.discs.many .halo{width:230px;height:230px}.discs.many .halo.h2{width:190px;height:190px}
.orb{position:relative;width:170px;height:170px;border-radius:50%;border:0;cursor:grab;
  background:radial-gradient(120% 120% at 35% 28%,#f7c07e,#e8963c 46%,#c9701f 100%);color:#2a1704;
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;
  box-shadow:0 0 0 1px rgba(255,255,255,.18) inset,0 14px 40px rgba(232,150,60,.35),0 0 90px rgba(232,150,60,.22);
  touch-action:none;-webkit-user-select:none;user-select:none;font-family:inherit;
  transition:transform .16s ease,box-shadow .16s ease,filter .16s ease}
.discs.many .orb{width:140px;height:140px}
.orb:focus-visible{outline:3px solid #fff;outline-offset:6px}
.orb .verb{font-size:18px;font-weight:700;letter-spacing:.06em}
.orb .hint{font-size:11.5px;opacity:.72;max-width:120px;text-align:center;line-height:1.25}
.orb .hint.lit{opacity:1;font-weight:700}
/* R5.25 — the translucent fingertip of the demonstration, inside the disc. */
.finger{position:absolute;width:46px;height:46px;border-radius:50%;left:50%;top:50%;margin:-23px 0 0 -23px;pointer-events:none;
  background:radial-gradient(circle,rgba(255,255,255,.55),rgba(255,255,255,.18) 60%,transparent 72%);
  box-shadow:0 0 0 2px rgba(255,255,255,.35);opacity:0}
.orb svg{width:36px;height:36px;margin-bottom:2px}
.orb.busy,.orb:disabled{filter:saturate(.7) brightness(.7);cursor:default}
.socket{position:absolute;width:170px;height:170px;border-radius:50%;pointer-events:none;
  border:1px dashed rgba(232,150,60,.30);opacity:0;transition:opacity .18s}
.discs.many .socket{width:140px;height:140px}
.socket.on{opacity:1}
.guide{position:absolute;bottom:calc(50% + 96px);left:50%;transform:translateX(-50%);display:flex;flex-direction:column;
  align-items:center;pointer-events:none;opacity:0;transition:opacity .22s}
.discs.many .guide{bottom:calc(50% + 80px)}
.guide.on{opacity:1}
.guide svg{width:20px;height:20px;color:var(--glow2);margin-bottom:-7px}
.guide svg:nth-child(1){opacity:.28;animation:rise 1.9s ease-in-out infinite}
.guide svg:nth-child(2){opacity:.55;animation:rise 1.9s ease-in-out .18s infinite}
@keyframes rise{0%,100%{transform:translateY(2px)}50%{transform:translateY(-3px)}}
.guide.lit svg:nth-child(1){opacity:.7;animation-duration:.7s}
.guide.lit svg:nth-child(2){opacity:1;animation-duration:.7s}
.foot{padding:0 24px 18px;display:flex;flex-direction:column;gap:6px}
.last{margin:0;min-height:19px;font-size:12.5px;color:var(--muted);text-align:center}
.prog{opacity:0;transition:opacity .25s}
.prog.on{opacity:1}
.bar{height:3px;border-radius:2px;background:rgba(255,255,255,.08);overflow:hidden}
.bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--glow),var(--glow2))}
.prog .row{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:7px}
/* R5.24 — how to put the page on the home screen, while it is not there. */
.install{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:8px;
  background:rgba(232,150,60,.08);border:1px solid rgba(232,150,60,.25);border-radius:14px;padding:10px 44px 10px 14px}
.install p{margin:0;font-size:13px;line-height:1.45;color:var(--ink)}
.install .k{display:inline-block;width:16px;height:16px;vertical-align:-3px;margin:0 2px;color:var(--glow2)}
.install .btn{padding:6px 14px;min-height:36px}
.install .x{position:absolute;top:0;right:0}
.msg{margin:0;min-height:21px;font-size:14px;color:var(--bad);text-align:center}
.msg.help{color:var(--glow2)}
/* R5.22 — a short screen shrinks the disc rather than scroll. */
@media (max-height:680px){
  .top{padding-top:14px}.brand{font-size:21px;margin-bottom:8px}
  .orb,.socket{width:140px;height:140px}.orb svg{width:30px;height:30px}
  .halo{width:240px;height:240px}.halo.h2{width:196px;height:196px}
  .guide{bottom:calc(50% + 80px)}
}
.sheet{position:absolute;inset:0;z-index:2;background:var(--night);display:flex;flex-direction:column;
  padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
  transform:translateY(100%);visibility:hidden;transition:transform .26s cubic-bezier(.2,.8,.2,1),visibility 0s .26s}
.sheet.open{transform:none;visibility:visible;transition:transform .26s cubic-bezier(.2,.8,.2,1)}
.shtop{display:flex;align-items:center;padding:14px 8px 6px 22px}
.shtop h2{flex:1;margin:0;font-size:18px;font-weight:600}
.shbody{flex:1;min-height:0;overflow-y:auto;padding:4px 12px 18px;display:flex;flex-direction:column;gap:12px}
.card{background:rgba(255,255,255,.035);border-radius:18px;padding:14px}
.card h3{margin:0 0 10px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);font-weight:600}
.share{display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center}
.share p{margin:0;font-size:14px;color:var(--muted)}
.qr{width:190px;height:190px;background:#fff;border-radius:12px;display:block}
.btn{border:1px solid rgba(232,150,60,.45);background:rgba(232,150,60,.10);color:var(--glow2);border-radius:12px;
  padding:10px 18px;min-height:44px;font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.acts{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
.btn .k{display:inline-block;width:16px;height:16px;vertical-align:-3px;margin-right:6px}
.btn:focus-visible{outline:2px solid var(--glow2);outline-offset:2px}
.refuse{margin:0;font-size:14px;color:var(--bad);text-align:center}
.refuse:empty{display:none}
.empty{margin:0;font-size:14px;color:var(--muted)}
.jrow{display:flex;align-items:center;gap:10px;padding:8px 2px;font-size:14px;border-top:1px solid rgba(255,255,255,.05)}
.jrow:first-child{border-top:0}
.jrow .d{width:6px;height:6px;border-radius:50%;background:var(--glow);flex:0 0 auto;opacity:.8}
.jrow.bad .d{background:var(--bad)}
.jrow .t{margin-left:auto;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.sheet,.sheet.open{transition:none}.guide.lit svg{animation:none}}
.codescreen{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 34px;text-align:center;position:relative}
.codescreen h1{font-size:22px;margin:0 0 8px;font-weight:600}
.codescreen p{color:var(--muted);font-size:14px;margin:0 0 26px}
.codescreen form{width:100%}
.codescreen input{width:100%;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:14px;
  color:var(--ink);font-size:22px;letter-spacing:.18em;text-align:center;padding:15px 12px;font-family:inherit;text-transform:uppercase}
.codescreen input:focus{outline:2px solid var(--glow);border-color:transparent}
.codescreen button{margin-top:14px;width:100%;border:0;border-radius:14px;padding:15px;background:var(--glow);color:#2a1704;
  font-size:16px;font-weight:700;font-family:inherit;cursor:pointer}
.codescreen button:disabled{opacity:.6}
.codescreen .err{color:var(--bad);font-size:14px;margin:14px 0 0;min-height:21px}
`;

/**
 * No `start_url` on purpose: it defaults to the URL of the document that links
 * the manifest, token fragment included (R5.24). A fixed `id` keeps one app
 * whatever that URL is.
 */
export const guestManifest = (b: GuestBranding) =>
  JSON.stringify({
    id: "./",
    name: b.name,
    short_name: b.name,
    scope: "./",
    display: "standalone",
    background_color: "#0a0705",
    theme_color: "#0a0705",
    icons: [
      { src: `icon-192.png?v=${b.version}`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `icon-512.png?v=${b.version}`, sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  });

export const GUEST_JS = `(function () {
  "use strict";
  var TOKEN_KEY = "sowel-shared-access";
  var $ = function (id) { return document.getElementById(id); };
  var langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || "fr"]);
  // R5.23 — French on a phone set to French, English on every other phone.
  var EN = !/^fr/i.test(langs[0] || "");
  if (EN) document.documentElement.lang = "en";

  var T = EN ? {
    access: "Access", enterCode: "Enter the code you were given.", validate: "Confirm",
    unknown: "This code opens nothing.", tooMany: "Too many attempts. Try again in a moment.",
    ended: "This access has ended.", phones: "Too many phones on this access. Ask the person who gave it to you.", network: "The house cannot be reached. Try again.",
    open: "OPEN", pull: "pull upward", release: "release", sent: "SENT", enterAgain: "Enter again to open",
    ready: "Ready", commandSent: "Command sent", refused: "Command refused", journal: "Your commands",
    settings: "Settings", close: "Close", share: "Share this access", shareHint: "For the person coming with you to scan.",
    qr: "QR code of this access", send: "Share", sendText: "Open this link on your phone to get this access.", copyLink: "Copy the link", copied: "Link copied", shareEnded: "This access has ended: there is nothing left to share.",
    shareNoUrl: "The house has no public address yet: ask your host.", noCommands: "No command from this phone yet.",
    lastAt: "Last opening requested at ", lastOn: "Last opening requested ", today: "today", yesterday: "yesterday",
    asked: "Opening requested", askedClose: "Closing requested", notYet: "Opens on ", nextAt: "Next opening: ", suspended: "Access on hold",
    revoked: "This access was revoked.", endedLong: "This access has ended.", noGate: "No gate on this access.",
    installIos: "Put this access on your home screen: tap Share ~SHARE~ (under ⋯ if you do not see it), then “Add to Home Screen”.", installIosOther: " If the option is missing, open this page in Safari.",
    installAndroid: "Put this access on your home screen: open the menu ⋮, then “Add to Home screen” or “Install app”.",
    installSamsung: "Put this access on your home screen: open the menu ≡, then “Add page to” → “Home screen”.",
    installPrompt: "Put this access on your home screen.", install: "Install",
    installAfter: " It will open straight away, with no code to type.",
    reasons: {
      revoked: "This access was revoked.", suspended: "This access is on hold.",
      not_yet: "Not yet.", expired: "This access has ended.", outside_hours: "Outside the allowed hours.",
      no_gate: "No gate on this access.", not_this_gate: "This access does not open this gate.",
      refused_by_house: "The house refused the command.", too_many_opens: "Too many openings in the last hour.",
      busy: "The gate is busy. Try again in a moment.",
      gate_error: "No answer from the gate: look at it before trying again, it may have moved."
    },
    // Spec 188 O8 — what became of this phone's press. Never an invitation to press again.
    confirmed: { open: "Opening confirmed", close: "Closing confirmed" }, noConfirm: "No confirmation",
    lookFirst: "Look at the gate before trying again: it may have moved.",
    tapHelp: "Put your finger on the disc and slide it upward."
  } : {
    access: "Accès", enterCode: "Entrez le code qu'on vous a communiqué.", validate: "Valider",
    unknown: "Ce code n'ouvre rien.", tooMany: "Trop d'essais. Réessayez dans un instant.",
    ended: "Cet accès est terminé.", phones: "Trop de téléphones sur cet accès. Demandez à la personne qui vous l'a donné.", network: "La maison ne répond pas. Réessayez.",
    open: "OUVRIR", pull: "tirer vers le haut", release: "relâcher", sent: "ENVOYÉ", enterAgain: "Entrée pour ouvrir",
    ready: "Prêt", commandSent: "Commande envoyée", refused: "Commande refusée", journal: "Vos commandes",
    settings: "Réglages", close: "Fermer", share: "Partager cet accès", shareHint: "À scanner par la personne qui vient avec vous.",
    qr: "QR code de cet accès", send: "Partager", sendText: "Ouvrez ce lien sur votre téléphone pour avoir cet accès.", copyLink: "Copier le lien", copied: "Lien copié", shareEnded: "Cet accès est terminé : il n'y a plus rien à partager.",
    shareNoUrl: "La maison n'a pas encore d'adresse publique : demandez à votre hôte.", noCommands: "Aucune commande depuis ce téléphone.",
    lastAt: "Dernière ouverture demandée à ", lastOn: "Dernière ouverture demandée ", today: "aujourd'hui", yesterday: "hier",
    asked: "Ouverture demandée", askedClose: "Fermeture demandée", notYet: "Ouvre le ", nextAt: "Prochaine ouverture : ", suspended: "Accès suspendu",
    revoked: "Cet accès a été révoqué.", endedLong: "Cet accès est terminé.", noGate: "Aucun portail sur cet accès.",
    installIos: "Mettez cet accès sur votre écran d'accueil : touchez Partager ~SHARE~ (sous ⋯ si vous ne le voyez pas), puis « Sur l'écran d'accueil ».", installIosOther: " Si l'option manque, ouvrez cette page dans Safari.",
    installAndroid: "Mettez cet accès sur votre écran d'accueil : ouvrez le menu ⋮, puis « Ajouter à l'écran d'accueil » ou « Installer l'application ».",
    installSamsung: "Mettez cet accès sur votre écran d'accueil : ouvrez le menu ≡, puis « Ajouter page à » → « Écran d'accueil ».",
    installPrompt: "Mettez cet accès sur votre écran d'accueil.", install: "Installer",
    installAfter: " Il s'ouvrira directement, sans code à saisir.",
    reasons: {
      revoked: "Cet accès a été révoqué.", suspended: "Cet accès est suspendu.",
      not_yet: "Pas encore.", expired: "Cet accès est terminé.", outside_hours: "En dehors des heures autorisées.",
      no_gate: "Aucun portail sur cet accès.", not_this_gate: "Cet accès n'ouvre pas ce portail.",
      refused_by_house: "La maison a refusé la commande.", too_many_opens: "Trop d'ouvertures dans l'heure.",
      busy: "Le portail est occupé. Réessayez dans un instant.",
      gate_error: "Pas de réponse du portail : regardez-le avant de réessayer, il a peut-être bougé."
    },
    // Spec 188 O8 — ce qu'est devenu l'appui de ce téléphone. Jamais une invitation à réappuyer.
    confirmed: { open: "Ouverture confirmée", close: "Fermeture confirmée" }, noConfirm: "Sans confirmation",
    lookFirst: "Regardez le portail avant de réessayer : il a peut-être bougé.",
    tapHelp: "Posez le doigt sur le disque et faites-le glisser vers le haut."
  };

  var token = null;
  try { token = localStorage.getItem(TOKEN_KEY); } catch (e) { token = null; }
  // R5.24 — an app started from the home screen finds its token here: on iOS
  // it has a storage of its own, where the one written by the browser is not.
  var TOKEN_IN_URL = /[#&]t=([A-Za-z0-9_-]+)/;
  var fromUrl = TOKEN_IN_URL.exec(location.hash || "");
  if (fromUrl) {
    token = fromUrl[1];
    try { localStorage.setItem(TOKEN_KEY, token); } catch (e) { /* private mode */ }
  }
  var session = null;
  var busy = false;
  var pillTimer = null;
  // R5.25 — the help line shares the message line with the refusals, in a
  // warmer colour; a refusal or an outcome always replaces it.
  var OPENED_KEY = "sowel-shared-access-opened";
  function setMsg(text) { var m = $("msg"); m.className = "msg"; m.textContent = text; }
  function setHelp() { var m = $("msg"); m.className = "msg help"; m.textContent = T.tapHelp; }
  function clearHelp() { if ($("msg").className.indexOf("help") >= 0) setMsg(""); }
  function reducedMotion() { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
  function hasOpened() { try { return localStorage.getItem(OPENED_KEY) === "1"; } catch (e) { return false; } }
  function markOpened() { try { localStorage.setItem(OPENED_KEY, "1"); } catch (e) { /* private mode */ } }
  var peekers = [], arrivalPlayed = false;
  // Spec 188 O8 — the press being followed: every 2 s for 70 s at most.
  var following = null;
  // While its outcome is awaited the disc stays locked, even past the travel
  // bar: a second pull could reverse the gate. \`awaiting\` is the press whose
  // outcome is still open; \`afterOutcome\` unlocks the disc once it settles.
  var awaiting = null, afterOutcome = null;
  // The running travel bar (its start, the travel time and the span it runs).
  var bar = null;
  // An outcome pill is held this long before the resting pill comes back.
  var pillUntil = 0;
  var FOLLOW_EVERY_MS = 2000, FOLLOW_FOR_MS = 70000;

  function saveToken(t) {
    token = t;
    try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* private mode */ }
    if (!t && TOKEN_IN_URL.test(location.hash || "")) history.replaceState(null, "", location.pathname + location.search);
  }

  // ── Home screen (R5.24) ──────────────────────────────────
  var STANDALONE = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  var UA = navigator.userAgent || "";
  var IOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var ANDROID = /Android/.test(UA);
  var SHARE_ICON = '<svg class="k" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"></path><path d="M8 7l4-4 4 4"></path><path d="M6 11H5v10h14V11h-1"></path></svg>';
  // The standard share glyph — three linked circles — on every share control of the page; SHARE_ICON stays the iOS glyph the install hint names.
  var SHARE_GLYPH = '<svg class="k" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"></path></svg>';
  var HINT_OFF = "sowel-shared-access-install-off";
  var installPrompt = null;

  // The manifest's start URL is the document's URL at the time the manifest is
  // read, so it is linked only once the token is in the address bar.
  function linkManifest() {
    if (document.querySelector('link[rel="manifest"]')) return;
    var meta = document.querySelector('meta[name="sowel-app-version"]');
    var l = document.createElement("link");
    l.rel = "manifest";
    l.href = "manifest.webmanifest?v=" + encodeURIComponent(meta ? meta.getAttribute("content") : "");
    document.head.appendChild(l);
  }

  function renderInstallHint() {
    var box = $("install");
    var off = false;
    try { off = sessionStorage.getItem(HINT_OFF) === "1"; } catch (e) { off = false; }
    if (STANDALONE || off || $("main").hidden || !(IOS || ANDROID)) { box.hidden = true; return; }
    var go = $("installGo");
    var text;
    if (installPrompt) text = T.installPrompt;
    else if (IOS) text = T.installIos + (/CriOS|FxiOS|EdgiOS|OPiOS/.test(UA) ? T.installIosOther : "");
    else if (/SamsungBrowser/.test(UA)) text = T.installSamsung;
    else text = T.installAndroid;
    var parts = (text + T.installAfter).split("~SHARE~");
    var p = $("installText");
    p.textContent = parts[0];
    if (parts.length > 1) { p.insertAdjacentHTML("beforeend", SHARE_ICON); p.appendChild(document.createTextNode(parts[1])); }
    go.hidden = !installPrompt;
    go.textContent = T.install;
    box.hidden = false;
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    installPrompt = e;
    renderInstallHint();
  });
  window.addEventListener("appinstalled", function () {
    installPrompt = null;
    $("install").hidden = true;
  });

  function api(path, method, body) {
    var headers = { "Accept": "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = "Bearer " + token;
    return fetch("api/" + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store", credentials: "omit" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; }); });
  }

  function hhmm(iso) {
    var d = new Date(iso);
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  // « 18:00 » when it is later today, « Friday 18:00 » otherwise: with days of
  // the week the next opening is often not tomorrow.
  function nextWhen(iso) {
    var d = new Date(iso);
    var now = new Date();
    if (sameDay(d, now)) return hhmm(iso);
    // The same weekday a week on would read as « tonight »: give its date.
    var days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    if (days >= 7) return dayTime(iso);
    return d.toLocaleDateString(EN ? "en-GB" : "fr-FR", { weekday: "long" }) + " " + hhmm(iso);
  }
  function dayTime(iso) {
    var d = new Date(iso);
    return d.toLocaleDateString(EN ? "en-GB" : "fr-FR", { day: "numeric", month: "long" }) + " " + hhmm(iso);
  }

  // ── Code screen ──────────────────────────────────────────
  function showCode(err) {
    $("loading").hidden = true; $("main").hidden = true; $("codescreen").hidden = false;
    $("codeTitle").textContent = T.access; $("codeHint").textContent = T.enterCode; $("codeGo").textContent = T.validate;
    document.title = T.access;
    $("codeErr").textContent = err || "";
    setTimeout(function () { $("codeInput").focus(); }, 50);
  }

  function enrolWith(body) {
    return api("enrol", "POST", body).then(function (r) {
      if (r.status === 200 && r.body.token) { saveToken(r.body.token); session = r.body.session; showMain(); return; }
      var e = r.body && r.body.error;
      showCode(e === "too_many" ? T.tooMany : e === "too_many_phones" ? T.phones : e === "ended" ? T.ended : e === "unknown_code" ? T.unknown : T.network);
    }, function () { showCode(T.network); });
  }

  $("codeForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var v = $("codeInput").value.trim();
    if (!v) return;
    $("codeGo").disabled = true;
    enrolWith({ code: v }).then(function () { $("codeGo").disabled = false; });
  });

  // ── Main screen ──────────────────────────────────────────
  function setPill(kind, text) {
    $("pill").className = "pill" + (kind === "run" ? "" : kind === "bad" ? " bad" : " idle");
    $("pillText").textContent = text;
  }

  function restingPill() {
    if (!session) return;
    var s = session.status;
    if (s === "live") setPill("idle", T.ready);
    else if (s === "not_yet" && session.activeAt) setPill("bad", T.notYet + dayTime(session.activeAt));
    else if (s === "outside_hours") setPill("bad", session.nextOpeningAt ? T.nextAt + nextWhen(session.nextOpeningAt) : T.reasons.outside_hours);
    else if (s === "suspended") setPill("bad", T.suspended);
    else if (s === "revoked") setPill("bad", T.revoked);
    else if (s === "ended") setPill("bad", T.endedLong);
    else if (s === "no_gate") setPill("bad", T.noGate);
    else setPill("idle", T.ready);
  }

  function sameDay(a, b) { return a.toDateString() === b.toDateString(); }
  function when(iso) {
    var d = new Date(iso), now = new Date(), y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (sameDay(d, now)) return T.today + " " + hhmm(iso);
    if (sameDay(d, y)) return T.yesterday + " " + hhmm(iso);
    return dayTime(iso);
  }

  function renderLast() {
    var list = (session && session.presses) || [];
    var sent = list.filter(function (p) { return p.result === "sent"; })[0];
    if (!sent) { $("last").textContent = ""; return; }
    $("last").textContent = sameDay(new Date(sent.at), new Date()) ? T.lastAt + hhmm(sent.at) : T.lastOn + when(sent.at);
  }

  function renderJournal() {
    renderLast();
    var rows = $("jRows");
    rows.textContent = "";
    var list = (session && session.presses) || [];
    $("jTitle").textContent = T.journal;
    if (list.length === 0) {
      var e = document.createElement("p"); e.className = "empty"; e.textContent = T.noCommands;
      rows.appendChild(e);
      return;
    }
    var many = session && session.gates.length > 1;
    list.forEach(function (p) {
      var row = document.createElement("div");
      row.className = "jrow" + (p.result === "sent" ? "" : " bad");
      var d = document.createElement("span"); d.className = "d";
      var l = document.createElement("span");
      var label = p.result === "sent" ? pressLabel(p) : (T.reasons[p.result] || T.refused);
      l.textContent = label + (many && p.gateName ? ", " + p.gateName : "");
      var t = document.createElement("span"); t.className = "t"; t.textContent = when(p.at);
      row.appendChild(d); row.appendChild(l); row.appendChild(t);
      rows.appendChild(row);
    });
  }

  // Spec 188 O8 — a sent press reads as its outcome when the core followed it;
  // a press still pending reads « Opening requested » or « Closing requested »
  // (the direction the core expected), one it did not follow as before.
  function pressLabel(p) {
    if (p.outcome === "confirmed" && T.confirmed[p.expected]) return T.confirmed[p.expected];
    var asked = p.expected === "close" ? T.askedClose : T.asked;
    if (p.outcome === "unconfirmed") return asked + ", " + T.noConfirm.toLowerCase();
    return asked;
  }

  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h8V5l-8 3z"></path><path d="M11 21h2V9l-2-1"></path><path d="M15 12h6"></path><path d="M18 9l3 3-3 3"></path></svg>';
  var CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"></path></svg>';

  function showMain() {
    $("loading").hidden = true; $("codescreen").hidden = true; $("main").hidden = false;
    // R5.24 — the token stays in the fragment (never sent to a server), so
    // « Add to Home Screen » saves an address that still knows this phone.
    history.replaceState(null, "", location.pathname + location.search + "#t=" + token);
    linkManifest();
    renderInstallHint();
    $("brand").textContent = session.gates.length === 1 ? session.gates[0].name : session.label;
    document.title = $("brand").textContent || T.access;
    var discs = $("discs");
    discs.textContent = "";
    peekers = [];
    discs.className = "discs" + (session.gates.length > 1 ? " many" : "");
    session.gates.forEach(function (g) { discs.appendChild(buildDisc(g, session.gates.length > 1)); });
    restingPill();
    renderJournal();
    // R5.25 — until this phone has opened once, the disc jumps once to show the gesture.
    if (!arrivalPlayed && !hasOpened()) {
      arrivalPlayed = true;
      var jumps = peekers;
      setTimeout(function () { jumps.forEach(function (j) { j(); }); }, 600);
    }
  }

  function buildDisc(gate, titled) {
    var arena = document.createElement("div"); arena.className = "arena";
    arena.innerHTML = '<div class="halo"></div><div class="halo h2"></div><div class="socket"></div>' +
      '<div class="guide on" aria-hidden="true">' + CHEVRON + CHEVRON + '</div>' +
      '<button class="orb" type="button">' + ICON + '<span class="verb"></span><span class="hint"></span><span class="finger"></span></button>' +
      (titled ? '<div class="gname"></div>' : "");
    var orb = arena.querySelector(".orb"), socket = arena.querySelector(".socket"), guide = arena.querySelector(".guide");
    var verb = arena.querySelector(".verb"), hint = arena.querySelector(".hint"), finger = arena.querySelector(".finger");
    if (titled) arena.querySelector(".gname").textContent = gate.name;
    orb.setAttribute("aria-label", (EN ? "Open " : "Ouvrir ") + gate.name);
    function rest() { verb.textContent = T.open; hint.textContent = T.pull; orb.classList.remove("busy"); guide.classList.add("on"); }
    rest();

    var PULL_MAX = 118, TAP_SLOP = 10, startY = 0, startX = 0, base = 0, pullY = 0, active = false, moved = false, interrupted = false;
    var DEMO_Y = Math.round(PULL_MAX * 0.8), PEEK_Y = Math.round(PULL_MAX * 0.36);
    // A disc caught high in the demonstration still needs a pull of the finger's own to leave.
    var OWN_PULL = 40;
    var anim = null, fingerAnim = null, litTimer = 0;
    // R5.25 — the disc shows the way with itself; the page never moves it for good.
    function stopHint() {
      clearTimeout(litTimer);
      if (anim) { anim.cancel(); anim = null; }
      if (fingerAnim) { fingerAnim.cancel(); fingerAnim = null; }
      guide.classList.remove("lit"); hint.classList.remove("lit");
    }
    function playing() { return !!(anim && orb.animate); }
    function peek() {
      if (busy || active || anim || reducedMotion() || !orb.animate) return;
      guide.classList.add("lit"); hint.classList.add("lit");
      anim = orb.animate([
        { transform: "translateY(0)", easing: "cubic-bezier(.2,.8,.3,1)" },
        { transform: "translateY(-" + PEEK_Y + "px) scale(.98)", offset: .38, easing: "cubic-bezier(.5,0,.75,0)" },
        { transform: "translateY(0)", offset: .7, easing: "ease-out" },
        { transform: "translateY(-7px)", offset: .84, easing: "ease-in" },
        { transform: "translateY(0)" }
      ], { duration: 720 });
      anim.onfinish = function () { anim = null; guide.classList.remove("lit"); hint.classList.remove("lit"); };
    }
    function demo() {
      stopHint();
      setHelp();
      guide.classList.add("lit"); hint.classList.add("lit");
      if (reducedMotion() || !orb.animate) {
        litTimer = setTimeout(function () { guide.classList.remove("lit"); hint.classList.remove("lit"); }, 900);
        return;
      }
      anim = orb.animate([
        { transform: "translateY(0)", offset: 0 },
        { transform: "translateY(0)", offset: .14, easing: "cubic-bezier(.4,0,.2,1)" },
        { transform: "translateY(-" + DEMO_Y + "px) scale(.96)", offset: .52 },
        { transform: "translateY(-" + DEMO_Y + "px) scale(.96)", offset: .6, easing: "cubic-bezier(.2,.8,.3,1.2)" },
        { transform: "translateY(0)", offset: .86 },
        { transform: "translateY(0)", offset: 1 }
      ], { duration: 1300, iterations: 2 });
      fingerAnim = finger.animate([
        { opacity: 0, transform: "scale(1.4)", offset: 0 },
        { opacity: 1, transform: "scale(1)", offset: .14 },
        { opacity: 1, transform: "scale(1)", offset: .55 },
        { opacity: 0, transform: "scale(1.2)", offset: .66 },
        { opacity: 0, offset: 1 }
      ], { duration: 1300, iterations: 2 });
      anim.onfinish = function () { anim = null; fingerAnim = null; guide.classList.remove("lit"); hint.classList.remove("lit"); };
    }
    peekers.push(peek);

    orb.addEventListener("pointerdown", function (e) {
      if (busy) return;
      // A finger landing while the disc shows the way takes it where it is.
      base = 0;
      if (playing()) {
        try { base = Math.max(0, -new DOMMatrix(getComputedStyle(orb).transform).m42); } catch (x) { base = 0; }
      }
      // Caught near rest (the arrival jump, the demonstration's first beat), a tap is still a tap.
      interrupted = base > TAP_SLOP;
      if (!interrupted) base = 0;
      stopHint();
      active = true; moved = false;
      startY = e.clientY + base; startX = e.clientX; pullY = base;
      try { orb.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      if ($("msg").className.indexOf("help") < 0) setMsg("");
      socket.classList.add("on"); guide.classList.remove("on");
      orb.style.transition = "none";
      if (base > 0) orb.style.transform = "translateY(" + (-base) + "px)";
    });
    orb.addEventListener("pointermove", function (e) {
      if (!active) return;
      if (Math.abs(startY - base - e.clientY) > TAP_SLOP || Math.abs(startX - e.clientX) > TAP_SLOP) {
        moved = true; clearHelp();
      }
      pullY = Math.min(Math.max(PULL_MAX, base + OWN_PULL) + 18, Math.max(0, startY - e.clientY));
      var k = Math.min(1, pullY / PULL_MAX);
      socket.style.borderColor = "rgba(232,150,60," + (0.22 + 0.5 * k) + ")";
      socket.style.borderStyle = k >= 1 ? "solid" : "dashed";
      orb.style.transform = "translateY(" + (-pullY) + "px) scale(" + (1 - 0.05 * k) + ")";
      hint.textContent = k >= 1 ? T.release : T.pull;
    });
    function end(e) {
      if (!active) return;
      active = false;
      orb.style.transition = ""; orb.style.transform = "";
      socket.classList.remove("on"); socket.style.borderColor = ""; socket.style.borderStyle = "";
      var done = pullY >= PULL_MAX && pullY - base >= OWN_PULL;
      var tap = !done && !moved && !interrupted && e && e.type === "pointerup";
      pullY = 0;
      if (done) { clearHelp(); fire(gate, orb, verb, hint, guide, rest); return; }
      hint.textContent = T.pull; guide.classList.add("on");
      if (tap) demo();
    }
    orb.addEventListener("pointerup", end);
    orb.addEventListener("pointercancel", end);
    orb.addEventListener("lostpointercapture", end);
    // R5.21 — the keyboard's way round: Enter, then Enter again within 3 s.
    var armedAt = 0;
    orb.addEventListener("click", function (e) { if (e.detail === 0) keyConfirm(); });
    function keyConfirm() {
      if (busy) return;
      var now = Date.now();
      if (now - armedAt < 3000) { armedAt = 0; fire(gate, orb, verb, hint, guide, rest); return; }
      armedAt = now; hint.textContent = T.enterAgain;
      setTimeout(function () { if (armedAt === now) { armedAt = 0; hint.textContent = T.pull; } }, 3000);
    }
    return arena;
  }

  function fire(gate, orb, verb, hint, guide, rest) {
    if (busy) return;
    busy = true;
    following = null; // a new press: the previous one's outcome is no longer this screen's
    awaiting = null; afterOutcome = null;
    clearHelp();
    orb.classList.add("busy"); verb.textContent = T.sent; hint.textContent = ""; guide.classList.remove("on");
    setPill("run", T.commandSent);
    api("open", "POST", { gate: gate.id }).then(function (r) {
      if (r.status === 401) { saveToken(null); busy = false; showCode(); return; }
      if (r.status === 200 && r.body.ok) {
        markOpened();
        var tracked = r.body.outcome === "pending";
        if (tracked) follow(gate.id);
        refresh(); runBar(rest, tracked ? r.body.windowS : 0);
        return;
      }
      var reason = (r.body && r.body.reason) || "gate_error";
      var text = T.reasons[reason] || T.refused;
      if (reason === "not_yet" && r.body.activeAt) text = T.notYet + dayTime(r.body.activeAt);
      if (reason === "outside_hours" && r.body.nextOpeningAt) text += " " + T.nextAt + nextWhen(r.body.nextOpeningAt) + ".";
      refused(text, rest);
      refresh();
    }, function () {
      // The request may have reached the house and the impulse gone out:
      // never a plain « try again » after a press (spec 188 O8).
      refused(T.reasons.gate_error, rest);
    });
  }

  function refused(text, rest) {
    busy = false;
    setPill("bad", T.refused);
    setMsg(text);
    rest();
    clearTimeout(pillTimer);
    pillTimer = setTimeout(function () { restingPill(); }, 4200);
  }

  // The travel bar. A followed press runs it over the longer of the travel
  // and the core's window for that press (O8): from an open gate the window
  // is 60 s, and a disc re-armed at 30 s would invite a second pull while the
  // first is still unproven. A confirmation once the travel has elapsed ends
  // it at once; an outcome still awaited at its end holds the disc locked.
  function runBar(rest, windowS) {
    var travel = (session && session.travelS) || 30;
    var prog = $("prog"), fill = $("barFill");
    prog.classList.add("on");
    $("progLeft").textContent = T.commandSent.toLowerCase();
    var t0 = performance.now();
    var mine = bar = { t0: t0, travel: travel, span: Math.max(travel, windowS || 0) };
    function finish() {
      if (bar !== mine) return;
      bar = null;
      fill.style.width = "0%"; prog.classList.remove("on");
      busy = false; rest();
      if (Date.now() >= pillUntil) restingPill();
    }
    (function step(now) {
      var p = Math.min(1, (now - t0) / (mine.span * 1000));
      fill.style.width = (p * 100) + "%";
      $("progRight").textContent = ((1 - p) * mine.span).toFixed(0) + " s";
      if (p < 1) { requestAnimationFrame(step); return; }
      if (awaiting) { afterOutcome = finish; return; }
      finish();
    })(t0);
  }

  // The followed press's outcome is final for the disc: unlock it if the bar
  // was only waiting for that.
  function settle(me) {
    if (awaiting !== me) return;
    awaiting = null;
    var f = afterOutcome;
    afterOutcome = null;
    if (f) f();
  }

  // ── The outcome of this phone's press (spec 188 O8) ──────
  // The page learns what became of ITS press from that press's own row in the
  // session — this phone's presses, nothing else — read every 2 s for at most
  // 70 s, until it is confirmed (a late state turns an unconfirmed into a
  // confirmed). The travel bar runs on meanwhile, and the disc stays locked
  // until it ends and the outcome is no longer pending: whatever the outcome,
  // a second impulse could reverse the gate.
  function ownPress(gateId) {
    var list = (session && session.presses) || [];
    return list.filter(function (p) { return p.result === "sent" && p.gateId === gateId; })[0] || null;
  }

  function follow(gateId) {
    var me = {};
    following = me;
    awaiting = me;
    var t0 = Date.now(), shown = null;
    function stop() {
      if (following === me) following = null;
      settle(me);
    }
    // The disc must never stay locked on a read that never comes back (a
    // network switch) or a render that throws: the follow ends at 70 s anyway.
    setTimeout(function () { if (awaiting === me) stop(); }, FOLLOW_FOR_MS + FOLLOW_EVERY_MS);
    function again() {
      if (Date.now() - t0 >= FOLLOW_FOR_MS) { stop(); return; }
      setTimeout(poll, FOLLOW_EVERY_MS);
    }
    function poll() {
      if (following !== me) { settle(me); return; }
      // A render that throws ends the follow rather than leave the disc locked.
      api("session", "GET").then(function (r) { try { read(r); } catch (e) { stop(); } }, function () { if (following === me) again(); else settle(me); });
    }
    function read(r) {
      if (following !== me) { settle(me); return; }
      if (r.status === 401) { stop(); saveToken(null); showCode(); return; }
      if (r.status === 200) { session = r.body; renderJournal(); }
      var p = ownPress(gateId);
      var status = p && p.outcome;
      if (status === "confirmed") {
        stop();
        // Once the travel has elapsed, nothing is left to wait for.
        if (bar) bar.span = Math.min(bar.span, Math.max(bar.travel, (performance.now() - bar.t0) / 1000));
        showOutcome(p);
        return;
      }
      if (status === "unconfirmed" && shown !== status) { shown = status; settle(me); showOutcome(p); }
      again();
    }
    setTimeout(poll, FOLLOW_EVERY_MS);
  }

  function showOutcome(p) {
    clearTimeout(pillTimer);
    if (p.outcome === "confirmed") {
      var label = T.confirmed[p.expected] || T.confirmed.open;
      if (busy) $("progLeft").textContent = label.toLowerCase();
      setPill("run", label);
      setMsg("");
    } else {
      setPill("bad", T.noConfirm);
      setMsg(T.lookFirst);
    }
    // Held a moment; while the bar runs, its end puts the resting pill back.
    pillUntil = Date.now() + 4200;
    pillTimer = setTimeout(function () { if (!busy) restingPill(); }, 4200);
  }

  function refresh() {
    return api("session", "GET").then(function (r) {
      if (r.status === 401) { saveToken(null); showCode(); return; }
      if (r.status === 200) { session = r.body; if (!busy) restingPill(); renderJournal(); }
    }, function () { /* keep what is shown */ });
  }

  // ── Settings (R5.22) ─────────────────────────────────────
  var shareUrl = null;
  var opener = "gear";
  function setSheet(open, from) {
    if (open) opener = from || "gear";
    $("sheet").classList.toggle("open", open);
    $("gear").setAttribute("aria-expanded", open && opener === "gear" ? "true" : "false");
    $("shareBtn").setAttribute("aria-expanded", open && opener === "shareBtn" ? "true" : "false");
    if (open) { renderJournal(); loadShare(); setTimeout(function () { $("shClose").focus(); }, 30); }
    else $(opener).focus();
  }
  function loadShare() {
    $("share").hidden = true; $("shareErr").textContent = "";
    api("share", "GET").then(function (r) {
      if (r.status === 401) { saveToken(null); setSheet(false); showCode(); return; }
      if (r.status === 200 && r.body.qr) {
        shareUrl = r.body.url; $("qr").src = r.body.qr; $("share").hidden = false; return;
      }
      var e = r.body && r.body.error;
      $("shareErr").textContent = e === "ended" ? T.shareEnded : e === "no_public_url" ? T.shareNoUrl : T.network;
    }, function () { $("shareErr").textContent = T.network; });
  }
  $("gear").setAttribute("aria-label", T.settings);
  $("gear").title = T.settings;
  $("shTitle").textContent = T.settings;
  $("shClose").setAttribute("aria-label", T.close);
  $("shareBtn").setAttribute("aria-label", T.share);
  $("shareBtn").title = T.share;
  $("shareTitle").textContent = T.share;
  $("shareHint").textContent = T.shareHint;
  $("qr").alt = T.qr;
  $("copy").textContent = T.copyLink;
  // The phone's own share sheet (Messages, WhatsApp, mail…), where the browser offers one.
  var CAN_SEND = typeof navigator.share === "function";
  $("send").hidden = !CAN_SEND;
  $("send").innerHTML = SHARE_GLYPH;
  $("send").appendChild(document.createTextNode(T.send));
  $("installClose").setAttribute("aria-label", T.close);
  $("installClose").addEventListener("click", function () {
    try { sessionStorage.setItem(HINT_OFF, "1"); } catch (e) { /* private mode */ }
    $("install").hidden = true;
  });
  $("installGo").addEventListener("click", function () {
    if (!installPrompt) return;
    var p = installPrompt;
    installPrompt = null;
    p.prompt();
    renderInstallHint();
  });
  $("gear").addEventListener("click", function () { setSheet(true, "gear"); });
  // One tap to what a guest most often wants here: hand the access to the person coming along.
  $("shareBtn").addEventListener("click", function () { setSheet(true, "shareBtn"); });
  $("shClose").addEventListener("click", function () { setSheet(false); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && $("sheet").classList.contains("open")) setSheet(false);
  });
  $("copy").addEventListener("click", function () {
    if (!shareUrl) return;
    var b = $("copy");
    var done = function () { b.textContent = T.copied; setTimeout(function () { b.textContent = T.copyLink; }, 1500); };
    try { navigator.clipboard.writeText(shareUrl).then(done, function () { /* no clipboard */ }); } catch (x) { /* no clipboard */ }
  });

  $("send").addEventListener("click", function () {
    if (!shareUrl || !CAN_SEND) return;
    // A dismissed sheet rejects with AbortError: nothing to say.
    try { navigator.share({ title: document.title, text: T.sendText, url: shareUrl }).then(null, function () { /* dismissed */ }); } catch (x) { /* not allowed */ }
  });

  // ── Boot ─────────────────────────────────────────────────
  var m = /[#&]i=([A-Za-z0-9_-]+)/.exec(location.hash || "");
  if (m) {
    history.replaceState(null, "", location.pathname + location.search);
    enrolWith({ link: m[1] });
  } else if (token) {
    // A token read from the address bar (R5.24) is checked like a stored one.
    api("session", "GET").then(function (r) {
      if (r.status === 200) { session = r.body; showMain(); }
      else if (r.status === 401) { saveToken(null); showCode(); }
      else showCode(T.network);
    }, function () { showCode(T.network); });
  } else {
    showCode();
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden && session) refresh(); });
})();
`;
