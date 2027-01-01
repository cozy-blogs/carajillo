// Mock node-fetch before any imports that use it
jest.mock('node-fetch', () => {
  return jest.fn();
});

import { subscribe, getSubscription, updateSubscription, refreshUserToken, SubscribeRequest } from '../subscription';
import { HttpError } from '../error';
import * as captcha from '../captcha';
import { Loops } from '../loops';
import * as jwt from '../jwt';
import type { Configuration } from '../config';

jest.mock('../captcha');
jest.mock('../config');
const mockConfig: Configuration = {
  company: { name: 'Test Company', address: '123 Test St', logo: 'https://example.com/logo.png' },
  server: { numberOfProxies: 1, corsOrigin: ['https://example.com'], jwtSecret: 'test-jwt-secret', jwtExpiration: 3600, environment: 'test' },
  loopsSo: { apiKey: 'test-loops-api-key', optInProperty: 'xOptInStatus' },
  captcha: {
    provider: 'recaptcha',
    siteKey: 'test-site-key',
    secret: 'test-recaptcha-secret',
    threshold: 0.5,
    branding: 'disclaimer',
  },
};
const LoopsMock = {
  upsertContact: jest.fn(),
  sendConfirmationMail: jest.fn(),
  findContact: jest.fn(),
  getMailingLists: jest.fn(),
  subscribeContact: jest.fn(),
  leaveMailingLists: jest.fn(),
  unsubscribeFromAccount: jest.fn(),
  sendTokenRefreshMail: jest.fn(),
};
jest.mock('../loops', () => ({
  Loops: jest.fn().mockImplementation(() => LoopsMock),
}));
jest.mock('../jwt');

const rootUrl = new URL('https://newsletter.example.com');

const publicLists = [
  { id: 'list-1', name: 'Newsletter', description: null, isPublic: true },
  { id: 'list-2', name: 'Updates', description: null, isPublic: true },
];

describe('subscription', () => {

  beforeEach(() => {
    LoopsMock.findContact.mockReset();
    LoopsMock.getMailingLists.mockResolvedValue(publicLists);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('subscribe', () => {
    const mockRequestBody = {
      email: 'test@example.com',
      captchaToken: 'captcha-token',
      mailingLists: ['list-1'],
      language: 'en',
      referer: 'https://example.com/page',
    } as SubscribeRequest;

    const createMockRequest = (body: SubscribeRequest = mockRequestBody) => ({
      body,
      protocol: 'https',
      hostname: 'example.com',
      ip: '192.168.1.1',
      get: jest.fn((header: string) => {
        if (header === 'host') return 'example.com';
        return undefined;
      }),
    } as any);

    it('should successfully subscribe new contact', async () => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);
      LoopsMock.upsertContact.mockResolvedValue({
        id: 'contact-123',
        email: 'test@example.com',
        subscribed: false,
        optInStatus: 'pending',
        mailingLists: { 'list-1': true },
      });
      (jwt.createToken as jest.Mock).mockReturnValue('jwt-token');

      const mockReq = createMockRequest();
      const result = await subscribe(mockConfig, mockReq);

      expect(result).toEqual({
        success: true,
        doubleOptIn: true,
        email: 'test@example.com',
      });
      expect(captcha.verifyCaptcha).toHaveBeenCalledWith(mockConfig.captcha, 'subscribe', 'captcha-token', '192.168.1.1');
      expect(LoopsMock.upsertContact).toHaveBeenCalled();
      expect(LoopsMock.sendConfirmationMail).toHaveBeenCalledWith('test@example.com', new URL('https://example.com/control-panel?token=jwt-token&lang=en'), 'en');
    });

    it('should throw HttpError when CAPTCHA verification fails', async () => {
      // Ensure the mock is set up correctly
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValueOnce(false);

      const mockReq = createMockRequest();
      await expect(subscribe(mockConfig, mockReq)).rejects.toThrow();

      try {
        await subscribe(mockConfig, mockReq);
      } catch (error: any) {
        expect(error.message).toBe('Try again later');
        expect(error.statusCode).toBe(429);
        expect(error.details).toBe('Requestor categorized as bot');
      }

      // Verify verifyCaptcha was called
      expect(captcha.verifyCaptcha).toHaveBeenCalledWith(mockConfig.captcha, 'subscribe', 'captcha-token', '192.168.1.1');
    });

    it.each([
      ['rejected', false, {}],
      ['accepted', true, {}],
      ['accepted', false, { 'list-1': true }],
      ['pending', false, {}],
      [null, true, { 'list-1': true }],
    ])('should send confirmation with requested lists to %s contact (subscribed: %s)', async (optInStatus, subscribed, mailingLists) => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);
      LoopsMock.upsertContact.mockResolvedValue({ id: '1', email: 'test@example.com', subscribed, optInStatus, mailingLists });

      await subscribe(mockConfig, createMockRequest());

      expect(jwt.createToken).toHaveBeenCalledWith(
        mockConfig.server, { email: 'test@example.com', mailingLists: ['list-1'] }, new URL('https://example.com'));
      expect(LoopsMock.sendConfirmationMail).toHaveBeenCalled();
      expect(LoopsMock.subscribeContact).not.toHaveBeenCalled();
    });

    it.each([[undefined], [[]]])('should request all managed lists when the form has %j', async (mailingLists) => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);
      LoopsMock.upsertContact.mockResolvedValue({
        id: '1', email: 'test@example.com', subscribed: true, optInStatus: 'accepted', mailingLists: { 'list-1': true },
      });

      await subscribe(mockConfig, createMockRequest({ ...mockRequestBody, mailingLists }));

      expect(jwt.createToken).toHaveBeenCalledWith(
        mockConfig.server, { email: 'test@example.com', mailingLists: ['list-1', 'list-2'] }, expect.any(URL));
    });

    it('should refuse lists that are not managed, before creating the contact', async () => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);

      await expect(subscribe(mockConfig, createMockRequest({ ...mockRequestBody, mailingLists: ['other-tool'] })))
        .rejects.toMatchObject({ statusCode: 400 });
      expect(LoopsMock.upsertContact).not.toHaveBeenCalled();
    });

    it.each([
      ['any', undefined, { firstName: 'Jan', userId: '1', userGroup: 'admin' }],
      ['only allowed', ['firstName'], { firstName: 'Jan' }],
    ])('should pass %s properties to Loops, with language and referer', async (_, allowedProperties, expected) => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);
      LoopsMock.upsertContact.mockResolvedValue({
        id: '1', email: 'test@example.com', subscribed: false, optInStatus: 'pending', mailingLists: {},
      });
      const config = { ...mockConfig, loopsSo: { ...mockConfig.loopsSo, allowedProperties } };

      await subscribe(config, createMockRequest({ ...mockRequestBody, firstName: 'Jan', userId: '1', userGroup: 'admin' }));

      expect(LoopsMock.upsertContact).toHaveBeenCalledWith(
        'test@example.com', { ...expected, language: 'en', referer: 'https://example.com/page' });
    });

    it.each(['javascript:alert(1)', 'https://other.test/page'])('should refuse referer %s, before creating the contact', async (referer) => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);

      await expect(subscribe(mockConfig, createMockRequest({ ...mockRequestBody, referer })))
        .rejects.toMatchObject({ statusCode: 400, reason: 'invalid-referer' });
      expect(LoopsMock.upsertContact).not.toHaveBeenCalled();
    });

    it('should not send email when contact is already subscribed to all requested lists', async () => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);
      LoopsMock.upsertContact.mockResolvedValue({
        id: 'contact-123',
        email: 'test@example.com',
        subscribed: true,
        optInStatus: 'accepted',
        mailingLists: { 'list-1': true },
      });

      const mockReq = createMockRequest();
      const result = await subscribe(mockConfig, mockReq);

      expect(result.success).toBe(true);
      expect(LoopsMock.sendConfirmationMail).not.toHaveBeenCalled();
    });

    it('should send email when contact is accepted but missing some mailing lists', async () => {
      (captcha.verifyCaptcha as jest.Mock).mockResolvedValue(true);
      LoopsMock.upsertContact.mockResolvedValue({
        id: 'contact-123',
        email: 'test@example.com',
        subscribed: true,
        optInStatus: 'accepted',
        mailingLists: { 'list-1': true }, // Missing list-2
      });
      (jwt.createToken as jest.Mock).mockReturnValue('jwt-token');
      LoopsMock.sendConfirmationMail.mockResolvedValue(undefined);

      const mockReq = createMockRequest({
        ...mockRequestBody,
        mailingLists: ['list-1', 'list-2'],
      } as SubscribeRequest);

      const result = await subscribe(mockConfig, mockReq);

      expect(result.success).toBe(true);
      expect(LoopsMock.sendConfirmationMail).toHaveBeenCalled();
    });
  });

  describe('getSubscription', () => {
    const contact = { id: '1', email: 'test@example.com', subscribed: true, optInStatus: 'accepted', mailingLists: { 'list-1': true } };

    it('should return list membership and requested lists still to confirm', async () => {
      LoopsMock.findContact.mockResolvedValue({ ...contact, referer: 'https://example.com/page' });

      expect(await getSubscription(mockConfig, rootUrl, { email: contact.email, mailingLists: ['list-1', 'list-2'] })).toEqual({
        success: true,
        email: 'test@example.com',
        subscribed: true,
        optInStatus: 'accepted',
        mailingLists: [
          { ...publicLists[0], subscribed: true },
          { ...publicLists[1], subscribed: false },
        ],
        requestedMailingLists: ['list-2'],
        referer: 'https://example.com/page',
      });
    });

    it.each(['javascript:alert(1)', 'https://other.test/page', null])('should not return stored referer %s', async (referer) => {
      LoopsMock.findContact.mockResolvedValue({ ...contact, referer });
      expect((await getSubscription(mockConfig, rootUrl, { email: contact.email })).referer).toBeUndefined();
    });

    it.each([
      ['only on a list of another tool', { mailingLists: { other: true } }],
      ['unsubscribed from the whole account', { subscribed: false }],
    ])('should not report accepted contact as subscribed when %s', async (_, override) => {
      LoopsMock.findContact.mockResolvedValue({ ...contact, ...override });
      expect((await getSubscription(mockConfig, rootUrl, { email: contact.email })).subscribed).toBe(false);
    });

    it('should use the subscribed property in an account without lists', async () => {
      LoopsMock.getMailingLists.mockResolvedValue([]);
      LoopsMock.findContact.mockResolvedValue({ ...contact, mailingLists: {} });
      expect((await getSubscription(mockConfig, rootUrl, { email: contact.email })).subscribed).toBe(true);
    });

    it('should throw 404 when contact is not found', async () => {
      LoopsMock.findContact.mockResolvedValue(null);
      await expect(getSubscription(mockConfig, rootUrl, { email: 'nonexistent@example.com' }))
        .rejects.toMatchObject({ statusCode: 404, message: 'Contact not found' });
    });
  });

  describe('updateSubscription', () => {
    const email = 'test@example.com';
    const before = { id: '1', email, subscribed: true, optInStatus: 'accepted', mailingLists: {} as Record<string, boolean> };
    const mockContact = (contact: object, after: object = contact) => {
      LoopsMock.findContact.mockResolvedValueOnce(contact).mockResolvedValueOnce(after);
    };

    it('should join the lists from the token on confirmation', async () => {
      mockContact(before, { ...before, mailingLists: { 'list-2': true } });

      const result = await updateSubscription(mockConfig, rootUrl, { email, subscribe: true }, ['list-2']);

      expect(LoopsMock.subscribeContact).toHaveBeenCalledWith(before, { 'list-2': true });
      expect(result).toMatchObject({ subscribed: true, requestedMailingLists: [], blockedMailingLists: [] });
    });

    it('should report lists that Loops did not let the contact join', async () => {
      mockContact(before);
      const result = await updateSubscription(mockConfig, rootUrl, { email, subscribe: true }, ['list-1']);
      expect(result).toMatchObject({ subscribed: false, blockedMailingLists: ['list-1'] });
    });

    it.each([
      ['lists added on sign-up', { 'list-1': true, other: true }, { 'list-1': true }],
      ['all managed lists when there are none', { other: true }, { 'list-1': true, 'list-2': true }],
    ])('should confirm an old token with %s', async (_, mailingLists, expected) => {
      mockContact({ ...before, mailingLists });
      await updateSubscription(mockConfig, rootUrl, { email, subscribe: true });
      expect(LoopsMock.subscribeContact).toHaveBeenCalledWith(expect.anything(), expected);
    });

    it('should not join other lists when the requested ones are gone', async () => {
      mockContact(before);
      await expect(updateSubscription(mockConfig, rootUrl, { email, subscribe: true }, ['deleted']))
        .rejects.toMatchObject({ statusCode: 400 });
      expect(LoopsMock.subscribeContact).not.toHaveBeenCalled();
    });

    it('should confirm a link with lists in an account that has none any more', async () => {
      LoopsMock.getMailingLists.mockResolvedValue([]);
      mockContact({ ...before, subscribed: false }, before);
      const result = await updateSubscription(mockConfig, rootUrl, { email, subscribe: true }, ['deleted']);
      expect(LoopsMock.subscribeContact).toHaveBeenCalledWith(expect.anything(), {});
      expect(result.subscribed).toBe(true);
    });

    it('should change a single list without joining the requested ones', async () => {
      mockContact(before);
      await updateSubscription(mockConfig, rootUrl, { email, subscribe: true, mailingLists: { 'list-1': true } }, ['list-2']);
      expect(LoopsMock.subscribeContact).toHaveBeenCalledWith(before, { 'list-1': true });
    });

    it('should not set subscribed when only leaving a list', async () => {
      mockContact(before);
      await updateSubscription(mockConfig, rootUrl, { email, subscribe: true, mailingLists: { 'list-1': false } });
      expect(LoopsMock.leaveMailingLists).toHaveBeenCalledWith(email, ['list-1']);
      expect(LoopsMock.subscribeContact).not.toHaveBeenCalled();
    });

    it('should refuse to change a list that is not managed', async () => {
      mockContact(before);
      await expect(updateSubscription(mockConfig, rootUrl, { email, subscribe: true, mailingLists: { other: true } }))
        .rejects.toMatchObject({ statusCode: 400 });
    });

    it('should only leave managed lists when unsubscribing', async () => {
      mockContact({ ...before, mailingLists: { 'list-1': true, other: true } }, { ...before, mailingLists: { other: true } });

      const result = await updateSubscription(mockConfig, rootUrl, { email, subscribe: false });

      expect(LoopsMock.leaveMailingLists).toHaveBeenCalledWith(email, ['list-1', 'list-2']);
      expect(LoopsMock.unsubscribeFromAccount).not.toHaveBeenCalled();
      expect(result).toMatchObject({ subscribed: false, optInStatus: 'accepted' });
    });

    it('should use the subscribed property in an account without lists', async () => {
      LoopsMock.getMailingLists.mockResolvedValue([]);
      mockContact(before, { ...before, subscribed: false });
      expect((await updateSubscription(mockConfig, rootUrl, { email, subscribe: false })).subscribed).toBe(false);
      expect(LoopsMock.unsubscribeFromAccount).toHaveBeenCalledWith(email);

      mockContact({ ...before, subscribed: false }, before);
      expect((await updateSubscription(mockConfig, rootUrl, { email, subscribe: true })).subscribed).toBe(true);
      expect(LoopsMock.subscribeContact).toHaveBeenCalledWith(expect.anything(), {});
    });

    it('should not create a missing contact', async () => {
      LoopsMock.findContact.mockResolvedValueOnce(null);
      await expect(updateSubscription(mockConfig, rootUrl, { email, subscribe: false })).rejects.toMatchObject({ statusCode: 404 });
      expect(LoopsMock.leaveMailingLists).not.toHaveBeenCalled();
    });
  });

  describe('refreshUserToken', () => {
    it('should keep the requested lists', async () => {
      const identity = { email: 'test@example.com', mailingLists: ['list-1'] };
      (jwt.authenticate as jest.Mock).mockReturnValue(identity);
      LoopsMock.findContact.mockResolvedValue({ id: '1', email: identity.email });

      await refreshUserToken(mockConfig, { body: {}, protocol: 'https', hostname: 'example.com' } as any);

      expect(jwt.createToken).toHaveBeenCalledWith(mockConfig.server, identity, expect.any(URL));
    });
  });
});
