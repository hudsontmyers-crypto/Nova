// First-run setup: asks a few questions and writes .env, so you never have to
// edit a config file by hand. Run it any time with:  npm run setup
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env");
// Reading lines off an async iterator (rather than readline's promise-based
// question()) keeps this working whether answers are typed at a terminal or
// piped in, and treats end-of-input as "accept the defaults" instead of hanging.
const rl = createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY) });
const lines = rl[Symbol.asyncIterator]();

async function question(prompt) {
  stdout.write(prompt);
  const { value, done } = await lines.next();
  if (done) {
    stdout.write("\n");
    return "";
  }
  return value;
}

const SMTP_PRESETS = {
  gmail: { host: "smtp.gmail.com", port: 465 },
  outlook: { host: "smtp-mail.outlook.com", port: 587 },
  yahoo: { host: "smtp.mail.yahoo.com", port: 465 },
  icloud: { host: "smtp.mail.me.com", port: 587 },
};

function line(text = "") {
  console.log(text);
}

async function main() {
  line("\n  ✦ Nova setup\n");

  if (fs.existsSync(envPath)) {
    const overwrite = await question("  A .env file already exists. Overwrite it? (y/N) ");
    if (!/^y/i.test(overwrite.trim())) {
      line("  Left it alone. Nothing changed.\n");
      return;
    }
  }

  line("  1) Which brain should Nova use? All three are free.\n");
  line("     1. Google Gemini  — easiest, needs a free key from https://aistudio.google.com/apikey");
  line("     2. Groq           — very fast, free key from https://console.groq.com/keys");
  line("     3. Ollama         — runs entirely on this computer, no key, no internet needed");
  const choice = (await question("\n  Pick 1, 2 or 3 [1]: ")).trim() || "1";

  const env = {};
  if (choice === "3") {
    env.NOVA_PROVIDER = "ollama";

    // Local models are limited by the computer's memory, not by a plan, so the
    // right model depends on the machine. Asking about RAM is something the
    // user can actually answer; model names aren't.
    line("\n  Models run in your computer's memory, so the right one depends on your PC.");
    line("  (Windows: Settings > System > About. Mac: Apple menu > About This Mac.)\n");
    line("     1. 16 GB of memory or more  — smarter answers, a 4.7 GB download");
    line("     2. 8 GB                     — lighter and faster, a 2 GB download");
    line("     3. Not sure                 — I'll pick the safe one");
    const memory = (await question("\n  Pick 1, 2 or 3 [3]: ")).trim() || "3";
    const model = memory === "1" ? "llama3.1:8b" : "llama3.2:3b";
    env.NOVA_MODEL = model;

    line("\n  Two things to do, once each:");
    line("    1. Install Ollama from https://ollama.com");
    line(`    2. In a terminal, run:  ollama pull ${model}`);
    line("\n  Leave Ollama running in the background, and Nova will find it.\n");
  } else if (choice === "2") {
    env.NOVA_PROVIDER = "groq";
    env.GROQ_API_KEY = (await question("  Paste your Groq API key: ")).trim();
  } else {
    env.NOVA_PROVIDER = "gemini";
    env.GEMINI_API_KEY = (await question("  Paste your Gemini API key: ")).trim();
  }

  line("\n  2) Email. Nova writes emails and you approve them before they send.");
  line("     Skip this by pressing Enter — you can add it later.\n");
  const address = (await question("  Your email address: ")).trim();

  if (address) {
    const domain = address.split("@")[1]?.toLowerCase() || "";
    let preset = SMTP_PRESETS.gmail;
    if (domain.includes("outlook") || domain.includes("hotmail") || domain.includes("live")) preset = SMTP_PRESETS.outlook;
    else if (domain.includes("yahoo")) preset = SMTP_PRESETS.yahoo;
    else if (domain.includes("icloud") || domain.includes("me.com")) preset = SMTP_PRESETS.icloud;

    if (preset === SMTP_PRESETS.gmail && domain !== "gmail.com") {
      line("\n  I don't recognise that provider, so I'll guess Gmail's settings —");
      line("  change SMTP_HOST / SMTP_PORT in .env afterwards if sending fails.");
    }

    line("\n  Mail providers need an APP PASSWORD, not your normal password.");
    if (preset === SMTP_PRESETS.gmail) {
      line("  Gmail: turn on 2-Step Verification, then create one at");
      line("  https://myaccount.google.com/apppasswords (it looks like: abcd efgh ijkl mnop)\n");
    }
    const password = (await question("  Paste your app password: ")).trim();

    env.SMTP_USER = address;
    // App passwords are usually shown in spaced groups; the servers want them unspaced.
    env.SMTP_PASS = password.replace(/\s+/g, "");
    env.SMTP_HOST = preset.host;
    env.SMTP_PORT = String(preset.port);
  }

  const contents =
    "# Written by Nova's setup. Safe to edit by hand.\n" +
    Object.entries(env)
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n") +
    "\n";

  fs.writeFileSync(envPath, contents, { mode: 0o600 });
  line(`\n  Saved your settings to .env`);
  line("  Start Nova with:  npm start   (then open http://localhost:4321)\n");
}

main()
  .catch((err) => {
    console.error(`\n  Setup failed: ${err.message}\n`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
