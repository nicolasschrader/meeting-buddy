import { execFile, spawn } from 'node:child_process';

/** Screenshot of the whole Xvfb display (ImageMagick `import`). Null when no display is available. */
export function captureDesktop(display = process.env.DISPLAY): Promise<Buffer | null> {
  if (!display) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('import', ['-window', 'root', 'png:-'], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 10_000, env: { ...process.env, DISPLAY: display } }, (err, stdout) =>
      resolve(err ? null : stdout),
    );
  });
}

/** Open a file in LibreOffice on the virtual desktop. Fire-and-forget; false when no GUI is running. */
export function openOnDesktop(file: string, display = process.env.DISPLAY): boolean {
  if (!display) return false;
  try {
    const child = spawn('libreoffice', ['--calc', '--nologo', file], { detached: true, stdio: 'ignore', env: { ...process.env, DISPLAY: display } });
    child.on('error', (err) => console.warn(`[desktop] libreoffice failed: ${err.message}`));
    child.unref();
    return true;
  } catch {
    return false;
  }
}
