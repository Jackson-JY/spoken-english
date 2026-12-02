import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface PreparedAudio {
  wavPath: string;
  audioMs: number;
  cleanup: () => Promise<void>;
}

export async function prepareAudio(input: Buffer, mime: string | null): Promise<PreparedAudio> {
  const directory = await mkdtemp(join(tmpdir(), 'spoken-eval-'));
  const extension = mime?.includes('webm') ? '.webm' : mime?.includes('mp4') || mime?.includes('m4a') ? '.mp4' : mime?.includes('ogg') ? '.ogg' : '.wav';
  const sourcePath = join(directory, `source${extension}`);
  const wavPath = join(directory, 'azure-16k-mono.wav');
  try {
    await writeFile(sourcePath, input, { mode: 0o600 });
    await execute(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', sourcePath, '-vn', '-ac', '1', '-ar', '16000', '-sample_fmt', 's16', '-c:a', 'pcm_s16le', wavPath]);
    const output = await execute(process.env.FFPROBE_PATH || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath]);
    const seconds = Number(output.trim());
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('ffprobe returned an invalid audio duration');
    return { wavPath, audioMs: Math.round(seconds * 1000), cleanup: () => rm(directory, { recursive: true, force: true }) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

function execute(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 120000);
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.once('error', (error) => { clearTimeout(timer); reject(new Error(`Unable to execute ${command}: ${error.message}`)); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(stdout).toString('utf8'));
      else reject(new Error(`${command} exited with code ${code}: ${Buffer.concat(stderr).toString('utf8').slice(-1200)}`));
    });
  });
}
