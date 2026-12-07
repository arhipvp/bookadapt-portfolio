#!/usr/bin/env node

import { startServer } from "./server.js";

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const { url } = await startServer({
    port: options.port,
    openBrowser: !options.noOpen,
  });
  console.log(`BookAdapt is running at ${url}`);
}

function parseArgs(argv) {
  const args = {
    noOpen: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") {
      args.help = true;
      continue;
    }

    if (token === "--no-open") {
      args.noOpen = true;
      continue;
    }

    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument: ${token}`);
    }

    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }

    args[key] = value;
    index += 1;
  }

  return args;
}

function printHelp() {
  console.log(`Usage:
  node src/cli.js [--port 4310] [--no-open]

Options:
  --port <number>  HTTP port. Default: from PORT or 4310
  --no-open        Do not open the browser automatically
  --help           Show this help message`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
