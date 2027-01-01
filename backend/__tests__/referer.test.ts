import { isAllowedReferer, isHttpUrl } from '../referer';

describe('isHttpUrl', () => {
  it.each(['http://example.com', 'https://example.com/page?a=b#c'])('should accept %s', (value) => {
    expect(isHttpUrl(value)).toBe(true);
  });

  it.each([
    'javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'ftp://example.com',
    '/page', '//example.com', '', null, undefined, 1,
  ])('should refuse %j', (value) => {
    expect(isHttpUrl(value)).toBe(false);
  });
});

describe('isAllowedReferer', () => {
  const own = 'https://newsletter.example.com';

  it.each([
    ['https://example.com/page', ['https://example.com'], true],
    ['https://newsletter.example.com/', ['https://example.com'], true],
    ['https://newsletter.example.com/', false, true],
    ['https://anything.test/', true, true],
    ['https://example.com/page', false, false],
    ['https://other.test/', ['https://example.com'], false],
    ['http://example.com/', ['https://example.com'], false],
    ['https://example.com:8443/', ['https://example.com'], false],
    ['https://example.com.evil.test/', ['https://example.com'], false],
    ['https://example.com@evil.test/', ['https://example.com'], false],
    ['javascript:alert(1)', true, false],
    ['javascript:alert(1)', ['null'], false],
  ])('should check %s with CORS_ORIGIN %j: %s', (referer, corsOrigin, allowed) => {
    expect(isAllowedReferer(referer, corsOrigin, own)).toBe(allowed);
  });
});
