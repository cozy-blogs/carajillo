import { generateEnvFile, loadConfiguration } from '../config';

describe('Loops configuration', () => {
  const load = (env: NodeJS.ProcessEnv) => loadConfiguration({ ...process.env, ...env }).loopsSo;

  it('should have defaults', () => {
    expect(load({ LOOPS_OPT_IN_PROPERTY: '', LOOPS_MAILING_LISTS: ' ', LOOPS_ALLOWED_PROPERTIES: '' })).toMatchObject({
      optInProperty: 'xOptInStatus',
      mailingLists: undefined,
      allowedProperties: undefined,
    });
  });

  it('should read the opt-in property and mailing lists', () => {
    expect(load({ LOOPS_OPT_IN_PROPERTY: 'newsletterOptIn', LOOPS_MAILING_LISTS: 'a b, c' })).toMatchObject({
      optInProperty: 'newsletterOptIn',
      mailingLists: ['a', 'b', 'c'],
    });
  });

  it('should read the allowed properties and keep them in the generated env file', () => {
    const config = loadConfiguration({ ...process.env, LOOPS_ALLOWED_PROPERTIES: 'firstName, lastName' });
    expect(config.loopsSo.allowedProperties).toEqual(['firstName', 'lastName']);
    expect(generateEnvFile(config)).toContain('LOOPS_ALLOWED_PROPERTIES=firstName lastName\n');
  });
});

describe('Token expiration', () => {
  const oneYearInSeconds = 365.25 * 24 * 60 * 60;

  it('should default to one year in seconds', () => {
    const env = { ...process.env, JWT_EXPIRATION: undefined };
    expect(loadConfiguration(env).server.jwtExpiration).toBe(oneYearInSeconds);
  });

  it('should keep its value in the generated env file', () => {
    const config = loadConfiguration({ ...process.env, JWT_EXPIRATION: '2d' });
    expect(generateEnvFile(config)).toContain('JWT_EXPIRATION=2 days\n');
  });
});
