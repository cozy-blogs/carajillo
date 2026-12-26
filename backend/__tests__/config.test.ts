import { loadConfiguration } from '../config';

describe('Loops configuration', () => {
  const load = (env: NodeJS.ProcessEnv) => loadConfiguration({ ...process.env, ...env }).loopsSo;

  it('should have defaults', () => {
    expect(load({ LOOPS_OPT_IN_PROPERTY: '', LOOPS_MAILING_LISTS: ' ' })).toMatchObject({
      optInProperty: 'xOptInStatus',
      mailingLists: undefined,
    });
  });

  it('should read the opt-in property and mailing lists', () => {
    expect(load({ LOOPS_OPT_IN_PROPERTY: 'newsletterOptIn', LOOPS_MAILING_LISTS: 'a b, c' })).toMatchObject({
      optInProperty: 'newsletterOptIn',
      mailingLists: ['a', 'b', 'c'],
    });
  });
});
