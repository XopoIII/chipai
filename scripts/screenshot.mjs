// Renders one chai screen to a PNG, so the documentation image is produced from
// the real output instead of a hand-edited screenshot.
//
// The command runs with `FORCE_COLOR=1`, which the terminal layer honours in a
// pipe, and every public IPv4 address is masked to `192.0.2.1` (RFC 5737) before
// the bytes are drawn. A relay address is not published in the repository: it is
// somebody else's machine, and a published address is a blocked address.
//
// Usage:
//   node scripts/screenshot.mjs docs/images/install-dry-run.png install --dry-run
//   CHAI_CAPTURE=install.ansi node scripts/screenshot.mjs install.png
//
// The second form draws a capture taken in a real terminal, which is the only
// way to render a screen that asks for a password, such as `chai install` itself.
//
// Needs Google Chrome and, for the fonts used in the README image, the Fira Code
// Nerd Font (Menlo is the fallback). Set CHROME when Chrome lives elsewhere.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [output, ...command] = process.argv.slice(2);
const recorded = process.env.CHAI_CAPTURE;
if (!output || (command.length === 0 && !recorded)) {
  console.error('usage: node scripts/screenshot.mjs <output.png> <chai args...>');
  console.error('       CHAI_CAPTURE=capture.ansi node scripts/screenshot.mjs <output.png>');
  process.exit(2);
}

const BACKGROUND = '#22252A';
const TEXT = '#A9AFBA';
const FONT_SIZE = 14;
const LINE_HEIGHT = 1.55;
const PADDING = 28;
// GitHub shows an image at its own pixel width, so a retina-sized screen would be
// scaled down and the text would shrink with it. One pixel per pixel, and a width
// under the README column, keeps the text at its real size.
const COLUMNS = 100;

const chrome =
  process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) {
  console.error(`screenshot: Chrome is missing at ${chrome}; set CHROME`);
  process.exit(2);
}

const binary = process.env.CHAI ?? 'target/release/chai';
if (!recorded && !existsSync(binary)) {
  console.error(`screenshot: ${binary} is missing; run cargo build --release`);
  process.exit(2);
}

// A capture is what a terminal recorded: the same bytes, drawn later. It is the
// only way to use a screen that needs a password to produce.
const capture = recorded
  ? readFileSync(recorded, 'utf8')
  : execFileSync(binary, command, {
      env: { ...process.env, FORCE_COLOR: '1', COLUMNS: String(COLUMNS) },
      encoding: 'buffer',
      maxBuffer: 16 * 1024 * 1024,
    }).toString('utf8');

/** Keeps loopback readable and pads the mask, so box borders stay aligned. */
function mask(text) {
  return text.replace(/(?<![\d.])((?:\d{1,3}\.){3}\d{1,3})(?![\d.])/g, (found) => {
    if (found.startsWith('127.') || found === '0.0.0.0') return found;
    const placeholder = '192.0.2.1';
    return placeholder.padEnd(Math.max(found.length, placeholder.length));
  });
}

const lines = mask(capture).split('\n');
while (lines.length > 0 && lines[0].trim() === '') lines.shift();
while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();

const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One line of SGR text as spans; chai writes only reset, bold and 24-bit colour. */
function renderLine(line) {
  const sgr = /\u001b\[([0-9;]*)m/g;
  let bold = false;
  let colour = null;
  let html = '';
  let last = 0;
  const emit = (text) => {
    if (!text) return;
    const style = [];
    if (colour) style.push(`color:${colour}`);
    if (bold) style.push('font-weight:600');
    html += style.length
      ? `<span style="${style.join(';')}">${escapeHtml(text)}</span>`
      : escapeHtml(text);
  };
  for (let match = sgr.exec(line); match !== null; match = sgr.exec(line)) {
    emit(line.slice(last, match.index));
    last = sgr.lastIndex;
    const codes = match[1].split(';').filter(Boolean).map(Number);
    if (codes.length === 0 || codes[0] === 0) {
      bold = false;
      colour = null;
      continue;
    }
    for (let index = 0; index < codes.length; index += 1) {
      if (codes[index] === 1) bold = true;
      else if (codes[index] === 22) bold = false;
      else if (codes[index] === 38 && codes[index + 1] === 2) {
        colour = `rgb(${codes[index + 2]},${codes[index + 3]},${codes[index + 4]})`;
        index += 4;
      }
    }
  }
  emit(line.slice(last));
  return html;
}

const plain = (line) => line.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
const columns = Math.max(...lines.map((line) => plain(line).length));
const width = Math.ceil(columns * FONT_SIZE * 0.6 + PADDING * 2);
const height = Math.ceil(lines.length * FONT_SIZE * LINE_HEIGHT + PADDING * 2);

const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>chai screen</title><style>
  html, body { margin: 0; padding: 0; background: ${BACKGROUND}; }
  .screen {
    box-sizing: border-box;
    width: ${width}px;
    padding: ${PADDING}px;
    background: ${BACKGROUND};
    color: ${TEXT};
    font-family: "FiraCode Nerd Font Mono", "Fira Code", Menlo, monospace;
    font-size: ${FONT_SIZE}px;
    line-height: ${LINE_HEIGHT};
    white-space: pre;
    -webkit-font-smoothing: antialiased;
  }
</style></head><body><div class="screen">${lines.map(renderLine).join('\n')}</div></body></html>`;

const work = mkdtempSync(join(tmpdir(), 'chai-screen-'));
const file = join(work, 'screen.html');
writeFileSync(file, page);

execFileSync(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    `--window-size=${width},${height}`,
    `--screenshot=${output}`,
    `file://${file}`,
  ],
  { stdio: 'ignore' },
);

const bytes = readFileSync(output).length;
console.log(
  `screenshot: ${output} · ${width}x${height} px · ${columns} columns · ${bytes} bytes`,
);
