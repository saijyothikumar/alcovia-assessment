import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function run(cmd, envExtra = {}) {
  console.info(`[verify] > ${cmd}`);
  execSync(cmd, {
    stdio: 'inherit',
    timeout: 150_000,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', ...envExtra },
  });
}

const verifyDistDir = process.env.NEXT_DIST_DIR || '.next-v8';
const verifyEnv = { NEXT_DIST_DIR: verifyDistDir };

run('npm run typecheck', verifyEnv);
run('npm run test', verifyEnv);

// Clean stale server build artifacts without removing top-level folder so Windows/OneDrive does not lock mkdir
const serverDir = path.resolve(process.cwd(), verifyDistDir, 'server');
if (fs.existsSync(serverDir)) {
  fs.rmSync(serverDir, { recursive: true, force: true });
}

run('npm run build', verifyEnv);
console.info('[verify] ALL GATES PASSED');
