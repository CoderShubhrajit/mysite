// server.js
// This version gates your ENTIRE site behind a checkbox verification page:
//   - Visit "/" -> you see the challenge/checkbox page (public/index.html)
//   - Solve it -> server marks your session "verified" for a set period
//   - Only then can you reach "/site" -> the real page (protected/site.html)
// The gate is enforced on the SERVER, not just hidden with JS/CSS, so it can't be
// bypassed by just editing the page or skipping some client-side script.

import express from "express";
import cookieParser from "cookie-parser";
import { randomUUID } from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import Cap from "@cap.js/server";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json());
app.use(cookieParser());

const cap = new Cap({
  tokens_store_path: ".data/tokensList.json",
});

// --- SESSION TRACKING ---
// Maps a session id (stored in a cookie) -> when it last passed verification.
const sessions = new Map();
const VERIFICATION_MAX_AGE_MS = 10 * 60 * 1000; // stay "verified" for 10 minutes

// Give every visitor a session id cookie if they don't already have one.
app.use((req, res, next) => {
  let sid = req.cookies?.sid;
  if (!sid) {
    sid = randomUUID();
    res.cookie("sid", sid, { httpOnly: true, sameSite: "lax" });
  }
  req.sid = sid;
  next();
});

function isVerified(sid) {
  const verifiedAt = sessions.get(sid);
  return verifiedAt && Date.now() - verifiedAt < VERIFICATION_MAX_AGE_MS;
}

// --- THE GATE PAGE ---
// If already verified, skip straight to the real site.
// Otherwise, serve the challenge page.
app.get("/", (req, res, next) => {
  if (isVerified(req.sid)) {
    return res.redirect("/site");
  }
  next(); // falls through to express.static below, which serves public/index.html
});

app.use(express.static("public"));

// STEP A: the browser asks "give me a challenge to solve"
app.post("/api/challenge", async (req, res) => {
  const challenge = await cap.createChallenge();
  res.json(challenge);
});

// STEP B: the browser sends back its solved answer, we check it's correct
app.post("/api/redeem", async (req, res) => {
  const { token, solutions } = req.body;
  if (!token || !solutions) {
    return res.status(400).json({ success: false });
  }
  const result = await cap.redeemChallenge({ token, solutions });
  res.json(result);
});

// STEP C (NEW): the checkbox widget finished solving -> verify the final token
// and mark this session as trusted.
app.post("/api/verify", async (req, res) => {
  const { "cap-token": capToken } = req.body;

  const { success } = await cap.validateToken(capToken);
  if (!success) {
    console.log(`[verify] session ${req.sid.slice(0, 8)} FAILED`);
    return res.status(401).json({ ok: false });
  }

  sessions.set(req.sid, Date.now());
  console.log(`[verify] session ${req.sid.slice(0, 8)} PASSED — verified for 10 min`);
  res.json({ ok: true });
});

// --- THE PROTECTED PAGE ---
// This is the content people are NOT allowed to see until they pass verification.
app.get("/site", (req, res) => {
  if (!isVerified(req.sid)) {
    return res.redirect("/"); // bounce back to the gate if not verified
  }
  res.sendFile(path.join(__dirname, "protected", "site.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Running on port ${PORT}`));