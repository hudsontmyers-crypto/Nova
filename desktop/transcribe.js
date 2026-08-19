// Local speech-to-text via whisper.cpp's CLI — no cloud STT account needed.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const execFileAsync = promisify(execFile);

async function transcribe(wavBuffer, { whisperCli, modelPath }) {
  if (!modelPath) {
    throw new Error("Set WHISPER_MODEL_PATH in .env — see README.md.");
  }

  const tmpWav = path.join(os.tmpdir(), `nova-command-${Date.now()}.wav`);
  await fs.writeFile(tmpWav, wavBuffer);

  try {
    const { stdout } = await execFileAsync(whisperCli, ["-m", modelPath, "-f", tmpWav, "-nt"], {
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout.trim();
  } finally {
    await fs.unlink(tmpWav).catch(() => {});
  }
}

module.exports = { transcribe };
