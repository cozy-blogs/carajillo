import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { generateEnvFile, loadConfiguration } from '../config';

const script = path.join(__dirname, '../../scripts/netlify-import-env.bash');

describe('netlify-import-env.bash', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'carajillo-'));
    // Stands in for the Netlify CLI and records its arguments.
    writeFileSync(path.join(directory, 'npx'), '#!/bin/bash\necho "$*" >>"$CALLS"\n', { mode: 0o755 });
  });
  afterEach(() => rmSync(directory, { recursive: true }));

  const secretsMarkedFor = (settings: string) => {
    const envFile = path.join(directory, 'my env');
    const calls = path.join(directory, 'calls');
    writeFileSync(envFile, `${settings}\n`);
    const { status } = spawnSync('bash', [script, envFile], {
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, CALLS: calls },
    });
    expect(status).toBe(0);
    const lines = readFileSync(calls, 'utf8').trim().split('\n');
    expect(lines.slice(0, 2)).toEqual(['netlify link', `netlify env:import ${envFile}`]);
    return lines.slice(2).map((line) => /^netlify env:set (\w+) --secret --force$/.exec(line)?.[1]);
  };

  it.each([
    ['none', ['JWT_SECRET', 'LOOPS_SO_SECRET']],
    ['recaptcha', ['JWT_SECRET', 'LOOPS_SO_SECRET', 'RECAPTCHA_SECRET']],
    ['hcaptcha', ['HCAPTCHA_SECRET', 'JWT_SECRET', 'LOOPS_SO_SECRET']],
  ])('should mark only the secrets among all settings with CAPTCHA provider %s', (provider, secrets) => {
    const settings = generateEnvFile(loadConfiguration({ ...process.env, CAPTCHA_PROVIDER: provider }));

    expect(secretsMarkedFor(settings)).toEqual(secrets);
  });

  it.each([
    ['NEW_SERVICE_SECRET=x', ['NEW_SERVICE_SECRET']],
    ['export NEW_SECRET="x"', ['NEW_SECRET']],
    ['NEW_SECRET=x\nNEW_SECRET=y', ['NEW_SECRET']],
    ['NEW_SITE_KEY=x', []],
    ['SECRET_NAME=x', []],
    ['COMPANY_NAME=NEW_SECRET=x', []],
    ['# OLD_SECRET=x\nNEW_SECRET= # empty', []],
  ])('should recognize secrets by name in %j', (settings, secrets) => {
    expect(secretsMarkedFor(settings)).toEqual(secrets);
  });
});
