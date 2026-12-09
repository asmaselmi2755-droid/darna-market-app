'use strict';

const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

function isPortInUse(port) {
  return new Promise(resolve => {
    const tester = net.createServer()
      .once('error', () => resolve(true))
      .once('listening', () => {
        tester.close(() => resolve(false));
      })
      .listen(port, '127.0.0.1');
  });
}

async function main() {
  const apiRunning = await isPortInUse(3000);
  let apiProc = null;

  if (!apiRunning) {
    apiProc = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
      stdio: 'inherit'
    });
  } else {
    console.log('[Darna Market] SQLite API server already active on port 3000.');
  }

  const extraArgs = process.argv.slice(2);
  const ngArgs = ['serve', '--proxy-config', 'proxy.conf.json', ...extraArgs];
  const ngCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const ngProc = spawn(ngCmd, ['ng', ...ngArgs], {
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });

  const shutdown = () => {
    if (apiProc && !apiProc.killed) apiProc.kill();
    if (ngProc && !ngProc.killed) ngProc.kill();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  ngProc.on('exit', code => {
    if (apiProc && !apiProc.killed) apiProc.kill();
    process.exit(code ?? 0);
  });
}

main();
