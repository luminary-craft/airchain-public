/**
 * Installs the previous release, adds a show and an invoice, lets Airchain update itself to the newest
 * release from GitHub, and checks that it restarts on the new version with the show still there, and
 * that the next invoice gets the next number and leaves the first one alone.
 *
 * For a throwaway Windows machine only (GitHub Actions): it uses the real install and data folders.
 *   node scripts/test-update.mjs
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const REPO = "https://api.github.com/repos/luminary-craft/airchain-public/releases?per_page=10";
const DATA = path.join(process.env.APPDATA ?? "", "airchain-radio");
const PORT = 9333;
const SHOW = "Update Test Show";

if (!process.env.GITHUB_ACTIONS) throw new Error("This script is only for a throwaway test machine.");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const powershell = (command) =>
  execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8" }).trim();
const stopAirchain = async () => {
  // PowerShell reports failure when nothing is running, so end with success.
  powershell("Get-Process Airchain -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; exit 0");
  await sleep(3000);
};

/** Polls `check` until it returns something truthy. */
async function until(what, minutes, check) {
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(3000);
  }
  throw new Error(`Timed out after ${minutes} minutes waiting for: ${what}`);
}

/** Runs an expression in Airchain's window and returns its value. */
async function inApp(expression) {
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = pages.find((p) => p.type === "page");
  if (!page) throw new Error("Airchain has no window yet");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("No answer from Airchain")), 60_000);
      socket.onerror = () => reject(new Error("Could not talk to Airchain"));
      socket.onclose = () => reject(new Error("Airchain closed"));
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true },
          })
        );
      socket.onmessage = (event) => {
        const { id, result, error } = JSON.parse(event.data);
        if (id !== 1) return;
        if (error) reject(new Error(JSON.stringify(error)));
        else if (result.exceptionDetails) reject(new Error(JSON.stringify(result.exceptionDetails)));
        else resolve(result.result.value);
      };
    });
  } finally {
    clearTimeout(timer);
    socket.close();
  }
}

/** Starts Airchain with its window open to this script, and waits until it answers. */
async function startAirchain(exe) {
  spawn(exe, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: "ignore" }).unref();
  await until("Airchain to open", 2, () =>
    inApp("Boolean(window.bridgeApi && document.querySelector('nav button'))").catch(() => false)
  );
}

const show = {
  id: 0,
  name: SHOW,
  active: false,
  source: { type: "folder", path: "C:\\update-test", filePattern: "^TEST_(\\d{8})\\.wav$" },
  audio: {
    trim: { enabled: false, start: 0, end: 0 },
    normalization: { enabled: true, type: "ebu", targetLufs: -16, truePeak: -1.5, lra: 11 },
    compressor: { enabled: false },
    eq: { enabled: false, settings: { frequency: 80, q: 0.7, gain: 0 } },
    chain: [],
  },
  metadata: { enabled: false, bwf: {}, cart: {}, additional: {} },
  export: { path: "C:\\update-test\\out", format: "wav" },
  promo: { enabled: false, suffix: "_promo" },
};

/** Makes an invoice for the show, the same way as "Generate Report", and returns its path. */
async function makeInvoice() {
  const { id } = (await inApp("window.bridgeApi.getProfiles()")).data.find((p) => p.name === SHOW);
  const billing = JSON.stringify({ model: "monthly-flat", rate: 10 });
  const made = await inApp(`window.bridgeApi.generateReport("billing", ${id}, "2026-01-01", "2026-01-31", ${billing})`);
  if (!made.success) throw new Error(`Could not make an invoice: ${made.error}`);
  return made.data.filePath;
}

const invoiceNumber = (file) => Number(/-(\d+)_/.exec(path.basename(file))[1]);

async function main() {
  const headers = process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {};
  const releases = (await (await fetch(REPO, { headers })).json()).filter((r) => !r.draft && !r.prerelease);
  const [newest, previous] = releases.map((r) => r.tag_name.replace(/^v/, ""));
  console.log(`Updating ${previous} to ${newest}`);

  const installer = releases[1].assets.find((a) => a.name === "Airchain-Setup.exe").browser_download_url;
  writeFileSync("previous-setup.exe", Buffer.from(await (await fetch(installer)).arrayBuffer()));
  execFileSync(path.resolve("previous-setup.exe"), ["/S"]);
  const exe = path.join(process.env.LOCALAPPDATA, "Programs", "Airchain", "Airchain.exe");
  if (!existsSync(exe)) throw new Error(`Airchain was not installed at ${exe}`);
  const installedVersion = () => powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`);
  await stopAirchain();

  // An empty overnight window means Airchain only installs when this script asks, whatever the time.
  mkdirSync(DATA, { recursive: true });
  writeFileSync(path.join(DATA, "settings.json"), JSON.stringify({ "updates.quietStartHour": 3, "updates.quietEndHour": 3 }));

  await startAirchain(exe);
  const status = () => inApp("window.bridgeApi.getUpdateStatus()").then((r) => r.data);
  const before = await status();
  if (before.currentVersion !== previous) throw new Error(`Started on ${before.currentVersion}, not ${previous}`);
  const saved = await inApp(`window.bridgeApi.saveProfile(${JSON.stringify(show)})`);
  if (!saved.success) throw new Error(`Could not add a show: ${saved.error}`);
  const invoice = await makeInvoice();
  const invoicePdf = readFileSync(invoice);

  // The same calls as "Check Now" and "Install and Restart" in Settings.
  await inApp("window.bridgeApi.checkForUpdatesNow().then(() => true)");
  const ready = await until("the update to download", 10, async () => {
    const now = await status();
    console.log(`${now.state} ${now.availableVersion ?? ""} ${now.downloadPercent ?? ""}`);
    if (now.state === "error") throw new Error(now.lastError);
    return now.state === "ready" && now;
  });
  if (ready.availableVersion !== newest) throw new Error(`Downloaded ${ready.availableVersion}, not ${newest}`);
  // Airchain quits during this call, so it may never answer.
  await inApp("window.bridgeApi.installUpdateNow().then(() => true)").catch(() => {});

  // Matches 0.3.9 as well as 0.3.9.0.
  await until("the new version to be installed", 5, async () => {
    try {
      return `${installedVersion()}.`.startsWith(`${newest}.`);
    } catch {
      return false; // The file is being replaced.
    }
  });
  await until("Airchain to restart by itself", 2, async () =>
    Number(powershell("@(Get-Process Airchain -ErrorAction SilentlyContinue).Count"))
  );
  await sleep(10_000);

  // It restarted without this script's port, so open it again to look inside.
  await stopAirchain();
  await startAirchain(exe);
  const after = await status();
  const shows = (await inApp("window.bridgeApi.getProfiles()")).data.map((p) => p.name);
  const tabs = await inApp("[...document.querySelectorAll('nav button')].map((b) => b.textContent).join(', ')");
  if (after.currentVersion !== newest) throw new Error(`Restarted on ${after.currentVersion}, not ${newest}`);
  if (!shows.includes(SHOW)) throw new Error("The show was lost in the update");
  const nextInvoice = await makeInvoice();
  if (invoiceNumber(nextInvoice) !== invoiceNumber(invoice) + 1 || !readFileSync(invoice).equals(invoicePdf))
    throw new Error(`Invoice numbers did not continue: ${path.basename(invoice)}, then ${path.basename(nextInvoice)}`);
  const invoices = `${invoiceNumber(invoice)}, then ${invoiceNumber(nextInvoice)}`;
  console.log(
    `::notice title=Update test::${previous} updated itself to ${after.currentVersion}. The show was kept. Invoices: ${invoices}. Tabs: ${tabs}`
  );
}

try {
  await main();
} catch (error) {
  const log = path.join(DATA, "logs", "main.log");
  const tail = existsSync(log) ? readFileSync(log, "utf8").trim().split(/\r?\n/).slice(-25) : ["(no log file)"];
  console.log(tail.join("\n"));
  console.log(`::error title=Update test::${error.message}%0A${tail.slice(-8).join("%0A")}`);
  process.exitCode = 1;
} finally {
  await stopAirchain();
}
