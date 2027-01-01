import { spawnSync } from 'child_process';
import { readFileSync } from 'fs';
import path from 'path';
import { load } from 'js-yaml';

interface Step {
  name: string;
  run?: string;
}

const file = path.join(__dirname, '../../.github/workflows/publish.yml');
const workflow = load(readFileSync(file, 'utf8')) as { jobs: { publish: { steps: Step[] } } };
const steps = workflow.jobs.publish.steps;

describe('Publish workflow', () => {
  const validate = (version: string) => {
    const script = steps.find((step) => step.name === 'Validate version')!.run!;
    return spawnSync('bash', ['-e', '-c', script], { env: { ...process.env, VERSION: version } }).status;
  };

  it.each(['1.0.0', '0.10.3', '1.0.0-rc.1', '1.0.0-0a.x-y+build.01'])('should accept version %s', (version) => {
    expect(validate(version)).toBe(0);
  });

  it.each([
    '', 'v1.0.0', '1.0', '01.0.0', '1.0.0-01', '1.0.0-', 'patch', '--help', '1.0.0; id', '$(id)', '1.0.0\nid', '1.0.0\n',
  ])('should refuse version %j', (version) => {
    expect(validate(version)).toBe(1);
  });

  it('should not put expressions into shell scripts', () => {
    expect(steps.filter((step) => step.run?.includes('${{'))).toEqual([]);
  });
});
