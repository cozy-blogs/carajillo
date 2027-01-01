const mockLoopsClientInstance = {
  findContact: jest.fn(),
  createContact: jest.fn(),
  updateContact: jest.fn(),
  listMailingLists: jest.fn(),
  listContactProperties: jest.fn(),
  createContactProperty: jest.fn(),
  testApiKey: jest.fn(),
  listTransactionalEmails: jest.fn(),
  sendTransactionalEmail: jest.fn(),
};

jest.mock('loops', () => {
  return {
    LoopsClient: jest.fn().mockImplementation(() => mockLoopsClientInstance),
  };
});

const mockLoopsConfig = {
  server: {
    numberOfProxies: 1, corsOrigin: false, jwtSecret: 'test-jwt-secret', jwtExpiration: 3600,
    environment: 'production' as const,
  },
  loopsSo: { apiKey: 'test-api-key', optInProperty: 'xOptInStatus' },
  company: {
    name: 'Test Company',
    address: '123 Test St',
    logo: 'https://example.com/logo.png',
  },
};

jest.mock('../config', () => {
  const actual = jest.requireActual('../config');
  return {
    ...actual,
    loadConfiguration: jest.fn(() => mockLoopsConfig),
  };
});

import { Loops } from '../loops';

describe('loops', () => {
  const loops = new Loops(mockLoopsConfig);

  beforeEach(() => {
    Object.values(mockLoopsClientInstance).forEach((mockFn) => {
      if (jest.isMockFunction(mockFn)) {
        mockFn.mockClear();
      }
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('findContact', () => {
    it('should return null when contact is not found', async () => {
      mockLoopsClientInstance.findContact.mockResolvedValue([]);

      const result = await loops.findContact('test@example.com');

      expect(result).toBeNull();
      expect(mockLoopsClientInstance.findContact).toHaveBeenCalledWith({
        email: 'test@example.com',
      });
    });

    it('should return contact with custom optInStatus when found', async () => {
      const mockContact = {
        id: 'contact-123',
        email: 'test@example.com',
        subscribed: true,
        mailingLists: { 'list-1': true },
        optInStatus: 'accepted',
        xOptInStatus: 'accepted',
      };

      mockLoopsClientInstance.findContact.mockResolvedValue([mockContact] as any);

      const result = await loops.findContact('test@example.com');

      expect(result).toEqual({
        ...mockContact,
        optInStatus: 'accepted',
      });
    });

    it('should use built-in optInStatus when custom is not settled', async () => {
      const mockContact = {
        id: 'contact-123',
        email: 'test@example.com',
        subscribed: true,
        mailingLists: { 'list-1': true },
        optInStatus: 'accepted',
        xOptInStatus: null,
      };

      mockLoopsClientInstance.findContact.mockResolvedValue([mockContact] as any);

      const result = await loops.findContact('test@example.com');

      expect(result?.optInStatus).toBe('accepted');
    });
  });

  describe('custom opt-in property', () => {
    const custom = new Loops({
      ...mockLoopsConfig,
      loopsSo: { apiKey: 'test-api-key', optInProperty: 'newsletterOptIn' },
    });

    it('should be used to read and write the status', async () => {
      mockLoopsClientInstance.findContact.mockResolvedValue([
        { id: '1', email: 'a@example.com', newsletterOptIn: 'accepted', xOptInStatus: 'rejected', optInStatus: null },
      ]);
      expect((await custom.findContact('a@example.com'))?.optInStatus).toBe('accepted');

      await custom.subscribeContact({ email: 'a@example.com', subscribed: true, mailingLists: {} }, {});
      expect(mockLoopsClientInstance.updateContact).toHaveBeenCalledWith(
        expect.objectContaining({ properties: { subscribed: true, newsletterOptIn: 'accepted' } }));
    });

    it('should be created on initialization', async () => {
      mockLoopsClientInstance.listContactProperties.mockResolvedValue([]);
      await custom.initialize();
      expect(mockLoopsClientInstance.createContactProperty).toHaveBeenCalledWith('newsletterOptIn', 'string');
      expect(mockLoopsClientInstance.createContactProperty).not.toHaveBeenCalledWith('xOptInStatus', 'string');
    });
  });

  describe('upsertContact', () => {
    it('should create new contact without mailing lists', async () => {
      mockLoopsClientInstance.findContact.mockResolvedValue([]);
      mockLoopsClientInstance.createContact.mockResolvedValue({ id: 'new-contact-123' });

      const result = await loops.upsertContact('new@example.com', { firstName: 'John' });

      expect(result).toEqual({
        id: 'new-contact-123',
        email: 'new@example.com',
        firstName: 'John',
        mailingLists: {},
        subscribed: false,
        optInStatus: 'pending',
      });
      expect(mockLoopsClientInstance.createContact).toHaveBeenCalledWith({
        email: 'new@example.com',
        properties: { firstName: 'John', subscribed: false, xOptInStatus: 'pending' },
      });
    });

    it('should not let form fields override the subscription status', async () => {
      mockLoopsClientInstance.findContact.mockResolvedValue([]);
      mockLoopsClientInstance.createContact.mockResolvedValue({ id: 'new-contact-123' });

      await loops.upsertContact('new@example.com', { subscribed: 'true', xOptInStatus: 'accepted' });

      expect(mockLoopsClientInstance.createContact).toHaveBeenCalledWith({
        email: 'new@example.com',
        properties: { subscribed: false, xOptInStatus: 'pending' },
      });
    });

    it('should return existing contact unchanged', async () => {
      const mockContact = {
        id: 'contact-123', email: 'existing@example.com', subscribed: true,
        mailingLists: { 'list-1': true }, optInStatus: 'accepted', xOptInStatus: 'accepted',
      };
      mockLoopsClientInstance.findContact.mockResolvedValue([mockContact]);

      expect(await loops.upsertContact('existing@example.com', { firstName: 'Jane' })).toEqual(mockContact);
      expect(mockLoopsClientInstance.createContact).not.toHaveBeenCalled();
      expect(mockLoopsClientInstance.updateContact).not.toHaveBeenCalled();
    });
  });

  describe('subscribeContact', () => {
    it('should change only the given lists of a subscribed contact', async () => {
      await loops.subscribeContact(
        { email: 'test@example.com', subscribed: true, mailingLists: { other: true } }, { 'list-1': true });

      expect(mockLoopsClientInstance.updateContact).toHaveBeenCalledWith({
        email: 'test@example.com',
        properties: { subscribed: true, xOptInStatus: 'accepted' },
        mailingLists: { 'list-1': true },
      });
    });

    it('should not restart other lists of an unsubscribed contact', async () => {
      await loops.subscribeContact(
        { email: 'test@example.com', subscribed: false, mailingLists: { other: true, 'list-1': true } }, { 'list-1': true });

      expect(mockLoopsClientInstance.updateContact).toHaveBeenCalledWith({
        email: 'test@example.com',
        properties: { subscribed: true, xOptInStatus: 'accepted' },
        mailingLists: { other: false, 'list-1': true },
      });
    });
  });

  describe('unsubscribing', () => {
    it('leaveMailingLists should not touch contact properties', async () => {
      await loops.leaveMailingLists('test@example.com', ['list-1', 'list-2']);
      expect(mockLoopsClientInstance.updateContact).toHaveBeenCalledWith({
        email: 'test@example.com', mailingLists: { 'list-1': false, 'list-2': false },
      });
    });

    it('unsubscribeFromAccount should keep the opt-in status', async () => {
      await loops.unsubscribeFromAccount('test@example.com');
      expect(mockLoopsClientInstance.updateContact).toHaveBeenCalledWith({
        email: 'test@example.com', properties: { subscribed: false },
      });
    });
  });

  describe('configured mailing lists', () => {
    const withLists = (mailingLists: string[]) => new Loops({
      ...mockLoopsConfig,
      loopsSo: { ...mockLoopsConfig.loopsSo, mailingLists },
    });
    const publicList = { id: 'public', name: 'Public', isPublic: true };
    const privateList = { id: 'private', name: 'Private', isPublic: false };

    beforeEach(() => {
      mockLoopsClientInstance.listMailingLists.mockResolvedValue([publicList, privateList]);
    });

    it('should replace the public lists', async () => {
      expect(await withLists(['private']).getMailingLists()).toEqual([privateList]);
    });

    it('should not be mistaken for an account without lists when they do not exist', async () => {
      await expect(withLists(['typo']).getMailingLists()).rejects.toThrow('LOOPS_MAILING_LISTS');
    });

    it('should be verified on deployment', async () => {
      mockLoopsClientInstance.listTransactionalEmails.mockResolvedValue({
        data: [
          { id: '1', name: 'Opt-in #EN', dataVariables: ['xOptInUrl'] },
          { id: '2', name: 'Refresh #EN', dataVariables: ['xTokenRefreshUrl'] },
        ],
        pagination: { nextCursor: null, nextPage: null },
      });
      await expect(withLists(['public', 'typo']).verifyConfiguration()).rejects.toThrow('do not exist: typo');
      await expect(withLists(['public']).verifyConfiguration()).resolves.toBeUndefined();
    });
  });

  describe('getMailingLists', () => {
    it('should return only public mailing lists', async () => {
      const mockLists = [
        { id: 'list-1', name: 'Public List', isPublic: true },
        { id: 'list-2', name: 'Private List', isPublic: false },
        { id: 'list-3', name: 'Another Public', isPublic: true },
      ];

      mockLoopsClientInstance.listMailingLists.mockResolvedValue(mockLists as any);

      const result = await loops.getMailingLists();

      expect(result).toEqual([
        { id: 'list-1', name: 'Public List', isPublic: true },
        { id: 'list-3', name: 'Another Public', isPublic: true },
      ]);
    });
  });

  describe('sendConfirmationMail', () => {
    it('should send confirmation email with company data from config', async () => {
      const mockTransactionalEmails = [
        {
          id: 'email-123',
          name: 'Double Opt-In #EN',
          dataVariables: ['xOptInUrl', 'companyName', 'companyAddress', 'companyLogo'],
        },
      ];

      mockLoopsClientInstance.listTransactionalEmails.mockResolvedValue({
        data: mockTransactionalEmails,
        pagination: { nextCursor: null, nextPage: null },
      } as any);
      mockLoopsClientInstance.sendTransactionalEmail.mockResolvedValue(
        undefined as any
      );

      await loops.sendConfirmationMail(
        'test@example.com',
        new URL('https://example.com/confirm?token=abc'),
        'en'
      );

      expect(mockLoopsClientInstance.sendTransactionalEmail).toHaveBeenCalledWith({
        email: 'test@example.com',
        transactionalId: 'email-123',
        dataVariables: {
          companyName: 'Test Company',
          companyAddress: '123 Test St',
          companyLogo: 'https://example.com/logo.png',
          xOptInUrl: 'https://example.com/confirm?token=abc',
        },
      });
    });

    it('should find email by language code', async () => {
      const mockTransactionalEmails = [
        {
          id: 'email-123',
          name: 'Double Opt-In #EN',
          dataVariables: ['xOptInUrl'],
        },
        {
          id: 'email-456',
          name: 'Double Opt-In #PL',
          dataVariables: ['xOptInUrl'],
        },
      ];

      mockLoopsClientInstance.listTransactionalEmails.mockResolvedValue({
        data: mockTransactionalEmails,
        pagination: { nextCursor: null, nextPage: null },
      } as any);

      await loops.sendConfirmationMail(
        'test@example.com',
        new URL('https://example.com/confirm'),
        'pl'
      );

      expect(mockLoopsClientInstance.sendTransactionalEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionalId: 'email-456',
        })
      );
    });

    it('should throw error when no confirmation email is found', async () => {
      mockLoopsClientInstance.listTransactionalEmails.mockResolvedValue({
        data: [],
        pagination: { nextCursor: null, nextPage: null },
      } as any);

      await expect(
        loops.sendConfirmationMail(
          'test@example.com',
          new URL('https://example.com/confirm'),
          'en'
        )
      ).rejects.toThrow('No transactional email configured');
    });

    it.each([
      ['production', false],
      ['development', true],
    ] as const)('should log the link with the token only in development (%s)', async (environment, logged) => {
      const spies = (['log', 'info', 'debug'] as const).map((level) => jest.spyOn(console, level).mockImplementation());
      mockLoopsClientInstance.listTransactionalEmails.mockResolvedValue({
        data: [{ id: 'email-1', name: 'Confirm #EN', dataVariables: ['xOptInUrl'] }],
        pagination: { nextCursor: null, nextPage: null },
      });
      const custom = new Loops({ ...mockLoopsConfig, server: { ...mockLoopsConfig.server, environment } });

      await custom.sendConfirmationMail('test@example.com', new URL('https://example.com/confirm?token=secret'), 'en');

      expect(spies.flatMap((spy) => spy.mock.calls).join().includes('token=secret')).toBe(logged);
      spies.forEach((spy) => spy.mockRestore());
    });

    it('should use company data from passed configuration', async () => {
      const customConfig = {
        server: mockLoopsConfig.server,
        loopsSo: { apiKey: 'other-key', optInProperty: 'xOptInStatus' },
        company: {
          name: 'Other Company',
          address: '456 Other St',
          logo: 'https://other.com/logo.png',
        },
      };
      const loopsWithCustomConfig = new Loops(customConfig);

      mockLoopsClientInstance.listTransactionalEmails.mockResolvedValue({
        data: [
          {
            id: 'email-789',
            name: 'Double Opt-In #EN',
            dataVariables: ['xOptInUrl'],
          },
        ],
        pagination: { nextCursor: null, nextPage: null },
      } as any);

      await loopsWithCustomConfig.sendConfirmationMail(
        'user@example.com',
        new URL('https://example.com/confirm')
      );

      expect(mockLoopsClientInstance.sendTransactionalEmail).toHaveBeenCalledWith({
        email: 'user@example.com',
        transactionalId: 'email-789',
        dataVariables: {
          companyName: 'Other Company',
          companyAddress: '456 Other St',
          companyLogo: 'https://other.com/logo.png',
          xOptInUrl: 'https://example.com/confirm',
        },
      });
    });
  });

  describe('initialize', () => {
    it('should create custom properties if they do not exist', async () => {
      mockLoopsClientInstance.listContactProperties.mockResolvedValue([] as any);
      mockLoopsClientInstance.createContactProperty.mockResolvedValue(
        undefined as any
      );

      await loops.initialize();

      expect(mockLoopsClientInstance.createContactProperty).toHaveBeenCalledWith(
        'language',
        'string'
      );
      expect(mockLoopsClientInstance.createContactProperty).toHaveBeenCalledWith(
        'xOptInStatus',
        'string'
      );
    });

    it('should not create properties that already exist', async () => {
      mockLoopsClientInstance.listContactProperties.mockResolvedValue([
        { key: 'language', type: 'string' },
        { key: 'xOptInStatus', type: 'string' },
      ] as any);

      await loops.initialize();

      expect(mockLoopsClientInstance.createContactProperty).not.toHaveBeenCalled();
    });
  });
});
