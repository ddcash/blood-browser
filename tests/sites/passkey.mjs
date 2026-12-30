// Makes a passkey on webauthn.io, a public test site, and signs in with it. The key is the engine's own (DevTools WebAuthn).
import { chromium } from "playwright-core";
const browser = await chromium.launch({ channel: "chromium-headless-shell", args: process.argv.slice(2) });
const page = await browser.newPage();
const dev = await page.context().newCDPSession(page);
await dev.send("WebAuthn.enable", { enableUI: false });
const { authenticatorId } = await dev.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await page.goto("https://webauthn.io/");
await page.fill("#input-email", "blood" + Date.now());
await page.click("#register-button");
await page.getByText(/success/i).first().waitFor({ timeout: 15000 });
const { credentials } = await dev.send("WebAuthn.getCredentials", { authenticatorId });
console.log("passkey made for", credentials[0].rpId, "and can be kept:", credentials[0].privateKey.length > 50);
await page.click("#login-button");
await page.getByText(/logged in/i).first().waitFor({ timeout: 15000 });
console.log("signed in with it");
await browser.close();
