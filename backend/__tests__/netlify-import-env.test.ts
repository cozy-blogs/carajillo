import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

const script = path.join(__dirname, '../../scripts/netlify-import-env.bash');

describe('netlify-import-env.bash', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'carajillo-'));
    // Stands in for the Netlify CLI and records its arguments.
    writeFileSync(path.join(directory, 'npx'), '#!/bin/bash\necho "$*" >>"$CALLS"\n', { mode: 0o755 });
  });
  afterEach(() => rmSync(directory, { recursive: true }));

  const secretsMarkedFor = (captchaSettings: string) => {
    const envFile = path.join(directory, 'my env');
    const calls = path.join(directory, 'calls');
    writeFileSync(envFile, `JWT_SECRET=a\nLOOPS_SO_SECRET=b\n${captchaSettings}\n`);
    const { status } = spawnSync('bash', [script, envFile], {
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, CALLS: calls },
    });
    expect(status).toBe(0);
    const lines = readFileSync(calls, 'utf8').trim().split('\n');
    expect(lines.slice(0, 2)).toEqual(['netlify link', `netlify env:import ${envFile}`]);
    return lines.slice(2).map((line) => /^netlify env:set (\w+) --secret --force$/.exec(line)?.[1]);
  };

  it.each([
    ['RECAPTCHA_SECRET=x', ['RECAPTCHA_SECRET']],
    ['HCAPTCHA_SECRET=x', ['HCAPTCHA_SECRET']],
    ['export HCAPTCHA_SECRET="x"', ['HCAPTCHA_SECRET']],
    ['RECAPTCHA_SECRET=x\nHCAPTCHA_SECRET=y', ['RECAPTCHA_SECRET', 'HCAPTCHA_SECRET']],
    ['CAPTCHA_PROVIDER=none', []],
    ['# RECAPTCHA_SECRET=x\nHCAPTCHA_SECRET= # empty', []],
  ])('should mark the secrets that are set by %j', (settings, captchaSecrets) => {
    expect(secretsMarkedFor(settings)).toEqual(['JWT_SECRET', 'LOOPS_SO_SECRET', ...captchaSecrets]);
  });
});
