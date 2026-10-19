#!/usr/bin/env node
// Local-only CHUCK pilot renderer. Stdout-only; no filesystem writes or network calls.
import fs from 'node:fs/promises';
import path from 'node:path';
import {buildClientPilot} from '../client-pilot/clientIntelligence.js';
import {renderClientPilotHtml} from '../client-pilot/renderClientPilotHtml.js';

function parseArgs(argv) {
  if (argv.length !== 4 || argv[0] !== '--input' || argv[2] !== '--format' ||
      !['html','json'].includes(argv[3]))
    throw new TypeError('Usage: node scripts/build-client-intelligence-pilot.mjs --input examples/bremer-public-pilot.v1.json --format html|json');
  const provided = argv[1];
  if (!provided || provided.length > 160 || path.isAbsolute(provided) ||
      provided.split(/[\\/]/).includes('..') || provided.includes('\0'))
    throw new TypeError('Input must be a safe relative path');
  return {provided,format:argv[3]};
}
async function main() {
  const {provided,format} = parseArgs(process.argv.slice(2));
  const location = path.resolve(process.cwd(),provided);
  const root = process.cwd() + path.sep;
  if (!location.startsWith(root)) throw new TypeError('Path outside working directory');
  const stat = await fs.lstat(location);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 131072)
    throw new TypeError('Input must be a regular file up to 128 KiB');
  const value = JSON.parse(await fs.readFile(location,'utf8'));
  const report = buildClientPilot(value);
  process.stdout.write(format==='html' ? renderClientPilotHtml(report) :
    JSON.stringify(report,null,2)+'\n');
}
main().catch(error => {
  // Do not echo user input, paths, secret parameters, or complete stack traces.
  process.stderr.write('CHUCK pilot rejected the input or could not render it (' +
    (error instanceof SyntaxError ? 'invalid JSON' : 'validation failure') + ').\n');
  process.exitCode = 1;
});
