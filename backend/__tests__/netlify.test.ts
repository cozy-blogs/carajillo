import { handler } from '../../netlify/functions/api';

jest.mock('node-fetch', () => jest.fn());
jest.mock('../loops', () => ({ Loops: jest.fn() }));

describe('Netlify function', () => {
  const call = async (method: string, path: string, headers: Record<string, string> = {}, body: string | null = null) => {
    const event = { httpMethod: method, path, headers: { host: 'example.com', ...headers }, body, requestContext: { identity: {} } };
    return await handler(event, {}) as { statusCode: number; headers: Record<string, string> };
  };

  beforeAll(() => {
    for (const level of ['log', 'warn', 'debug'] as const) {
      jest.spyOn(console, level).mockImplementation();
    }
  });
  afterAll(() => jest.restoreAllMocks());

  it.each([
    ['the Netlify header', { 'x-nf-client-connection-ip': '203.0.113.7' }],
    ['X-Forwarded-For without that header', { 'x-forwarded-for': '203.0.113.7, 198.51.100.1' }],
  ])('should take the client IP from %s', async (_source, headers) => {
    const log = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);

    await call('GET', '/api/company', headers);
    await new Promise((resolve) => setImmediate(resolve));

    expect(log.mock.calls.join()).toContain('203.0.113.7 - - [');
    log.mockRestore();
  });

  it.each([
    ['GET', '/api/honeypot', null, 405],
    ['GET', '/api/nothing', null, 404],
    ['POST', '/api/subscription', '{}', 400],
    ['POST', '/api/subscription', '{bad', 400],
  ])('should answer %s %s with %s by status %i', async (method, path, body, status) => {
    const response = await call(method, path, { 'content-type': 'application/json' }, body);

    expect(response.statusCode).toBe(status);
  });

  it('should tell which method is allowed', async () => {
    expect((await call('GET', '/api/honeypot')).headers.allow).toBe('POST');
  });
});
