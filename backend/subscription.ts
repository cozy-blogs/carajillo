import { request, Request } from 'express';
import { HttpError } from './error';
import { verifyCaptcha } from './captcha';
import { Loops, Contact, MailingLists } from './loops';
import { authenticate, createToken, Identity } from './jwt';
import { isSameEmail } from './email';
import { isAllowedReferer } from './referer';
import type { Configuration } from './config';

export type SubscribeRequest = {
  email : string;
  language?: string;
  captchaToken?: string;
  mailingLists?: string[];
  referer?: string;
} & Record<string, any>;

/**
 * First step of email subscrition.
 *
 * At this stage email is not confirmed to be valid.
 * It sends confirmation email (if it does not exist already)
 * and protects the entry with CAPTCHA mechanism.
 */
export async function subscribe(config: Configuration, req: Request) {
  const request = req.body as SubscribeRequest;
  const remoteIp = req.ip;
  const rootUrl = getRootUrl(req);
  if (request.language === undefined) {
    request.language = req.acceptsLanguages().shift();
  }

  const logged = config.server.environment === 'development' ? request : {...request, captchaToken: undefined};
  console.info(`subscribe: ${JSON.stringify(logged)} from ${remoteIp} to ${rootUrl}`);

  const {email, mailingLists, captchaToken, ...fields} = request;
  const properties = pickAllowedProperties(fields, config.loopsSo.allowedProperties);
  if (properties.referer !== undefined && !isAllowedReferer(properties.referer, config.server.corsOrigin, rootUrl.origin)) {
    throw new HttpError({
      statusCode: 400,
      message: 'Referer is not allowed',
      reason: 'invalid-referer',
      details: `Referer is not an http(s) page on CORS_ORIGIN or the own origin: ${properties.referer}`
    });
  }

  const loops = new Loops(config);

  const valid = await verifyCaptcha(config.captcha, 'subscribe', captchaToken, remoteIp);
  if (!valid) {
    throw new HttpError({
      statusCode: 429,
      message: 'Try again later',
      details: 'Requestor categorized as bot'
    });
  }

  const managedLists = await getManagedListIds(loops);
  assertManaged(mailingLists ?? [], managedLists);
  const requestedLists = mailingLists?.length ? mailingLists : managedLists;

  const contact = await loops.upsertContact(email, properties);
  if (contact.optInStatus === 'accepted' && contact.subscribed && requestedLists.every((id) => contact.mailingLists[id])) {
    console.info(`Already subscribed to all requested mailing lists - do not send email: ${contact.email}`);
    return {success: true, doubleOptIn: true, email};
  }

  const token = createToken(config.server, {
    email: contact.email,
    mailingLists: requestedLists.length > 0 ? requestedLists : undefined,
  }, rootUrl);
  const params = new URLSearchParams({token});
  if (properties.language !== undefined) {
    params.set('lang', properties.language)
  }
  await loops.sendConfirmationMail(contact.email, new URL(`/control-panel?${params}`, rootUrl), properties.language);

  return {success: true, doubleOptIn: true, email};
}

/** Carajillo uses these fields itself and checks their values, so they do not need to be on the allowlist. */
const BUILT_IN_PROPERTIES = ['language', 'referer'];

function pickAllowedProperties(fields: Record<string, any>, allowed?: string[]): Record<string, any> {
  if (allowed === undefined) {
    return fields;
  }
  const names = [...BUILT_IN_PROPERTIES, ...allowed];
  const ignored = Object.keys(fields).filter((name) => !names.includes(name));
  if (ignored.length > 0) {
    console.warn(`Form fields not in LOOPS_ALLOWED_PROPERTIES are ignored: ${JSON.stringify(ignored)}`);
  }
  return Object.fromEntries(Object.entries(fields).filter(([name]) => names.includes(name)));
}

export interface MailingList {
    /**
     * The ID of the list.
     */
    id: string;

    /**
     * The name of the list.
     */
    name: string;

    /**
     * The list's description.
     */
    description: string | null;

    subscribed: boolean;
}

export interface SubscriptionStatus {
  success: true;
  email: string;

  /** Contact receives at least one managed mailing list, or any email in an account without lists. */
  subscribed: boolean;
  optInStatus: 'accepted' | 'rejected' | 'pending' | null;
  mailingLists: MailingList[];

  /** IDs of mailing lists from the confirmation link that the contact does not receive. */
  requestedMailingLists: string[];
  referer?: string;
}

export async function getSubscription(config: Configuration, rootUrl: URL, identity: Identity): Promise<SubscriptionStatus> {
  const loops = new Loops(config);
  const contact = await getContact(loops, identity.email);
  const managedLists = await loops.getMailingLists();
  const mailingLists = managedLists.map((list) => ({
    ...list,
    subscribed: contact.subscribed && contact.mailingLists[list.id] === true,
  }));
  return {
    success: true,
    email: contact.email,
    subscribed: mailingLists.length > 0 ? mailingLists.some((list) => list.subscribed) : contact.subscribed,
    optInStatus: contact.optInStatus,
    mailingLists,
    requestedMailingLists: mailingLists
      .filter((list) => !list.subscribed && identity.mailingLists?.includes(list.id))
      .map((list) => list.id),
    // Contacts can be older than the check on sign-up, or written by another tool.
    referer: isAllowedReferer(contact.referer, config.server.corsOrigin, rootUrl.origin) ? contact.referer : undefined
  };
}

/**
 * Throws 404 for a missing contact.
 * Check it before every update, because Loops creates a missing contact as a subscribed one.
 */
async function getContact(loops: Loops, email: string): Promise<Contact> {
  const contact = await loops.findContact(email);
  if (contact === null) {
    throw new HttpError({statusCode: 404, message: 'Contact not found'});
  }
  return contact;
}

async function getManagedListIds(loops: Loops): Promise<string[]> {
  return (await loops.getMailingLists()).map((list) => list.id);
}

function assertManaged(mailingListIds: string[], managedLists: string[]) {
  const unknown = mailingListIds.filter((id) => !managedLists.includes(id));
  if (unknown.length > 0) {
    throw new HttpError({
      statusCode: 400,
      message: 'Unknown mailing list',
      reason: 'unknown-mailing-list',
      details: `Mailing lists are not managed by Carajillo: ${unknown.join(', ')}`
    });
  }
}

export interface UpdateSubscriptionRequest {
  email: string;

  /**
   * Subscribes (true) or unsubscribes from all managed mailing lists (false).
   */
  subscribe: boolean;

  /**
   * Individual mailing list subscription. Only the given lists change.
   * When missing, `subscribe: true` joins the lists stored in the token.
   * @see https://loops.so/docs/contacts/mailing-lists
   */
  mailingLists?: Record<string, boolean>;
}

export interface UpdateSubscriptionResponse extends SubscriptionStatus {
  /**
   * IDs of mailing lists that Loops did not let the contact join.
   * A person who left a list in the Loops preference center can only come back there.
   */
  blockedMailingLists: string[];
}

export async function updateSubscription(
  config: Configuration,
  rootUrl: URL,
  {email, subscribe, mailingLists}: UpdateSubscriptionRequest,
  requestedLists?: string[]
): Promise<UpdateSubscriptionResponse> {
  const loops = new Loops(config);
  const contact = await getContact(loops, email);
  const managedLists = await getManagedListIds(loops);

  let joined: string[] = [];
  if (subscribe) {
    const changes = mailingLists ?? joinAll(listsToConfirm(contact, managedLists, requestedLists));
    assertManaged(Object.keys(changes), managedLists);
    joined = Object.keys(changes).filter((id) => changes[id]);
    if (mailingLists === undefined || joined.length > 0) {
      await loops.subscribeContact(contact, changes);
    } else {
      await loops.leaveMailingLists(email, Object.keys(changes));
    }
  } else if (managedLists.length > 0) {
    await loops.leaveMailingLists(email, managedLists);
  } else {
    await loops.unsubscribeFromAccount(email);
  }

  // Read the contact again, because Loops does not document how it reports a list that cannot be joined.
  const status = await getSubscription(config, rootUrl, {email, mailingLists: requestedLists});
  return {
    ...status,
    blockedMailingLists: status.mailingLists
      .filter((list) => joined.includes(list.id) && !list.subscribed)
      .map((list) => list.id),
  };
}

function joinAll(mailingListIds: string[]): MailingLists {
  return Object.fromEntries(mailingListIds.map((id) => [id, true]));
}

function listsToConfirm(contact: Contact, managedLists: string[], requestedLists?: string[]): string[] {
  if (managedLists.length === 0) {
    return []; // The account has no lists any more, so `subscribed` alone records the subscription.
  }
  if (requestedLists === undefined) {
    // Links sent before the token stored the lists: the contact was added to them on sign-up.
    const current = managedLists.filter((id) => contact.mailingLists[id]);
    return current.length > 0 ? current : managedLists;
  }
  const available = requestedLists.filter((id) => managedLists.includes(id));
  if (available.length === 0) {
    throw new HttpError({
      statusCode: 400,
      message: 'Requested mailing lists are no longer available',
      reason: 'unknown-mailing-list',
    });
  }
  return available;
}

export interface RefreshUserTokenRequest {
  email?: string;
}

export interface RefreshUserTokenResponse {
  success: true;
  email: string;
}

export async function refreshUserToken(config: Configuration, req: Request): Promise<RefreshUserTokenResponse> {
  const rootUrl = getRootUrl(req);
  const {email, mailingLists} = authenticate(config.server, req, {acceptExpired: true});
  const request = req.body as RefreshUserTokenRequest;
  console.info(`refreshUserToken: ${JSON.stringify(request)} from ${req.ip}`);
  if (request.email !== undefined && !isSameEmail(request.email, email)) {
    throw new HttpError({
      statusCode: 403,
      message: "Forbidden",
      details: "Email address from request does not match JWT."
    });
  }
  const loops = new Loops(config);
  const contact = await getContact(loops, email);
  const token = createToken(config.server, {email: contact.email, mailingLists}, rootUrl);

  const params = new URLSearchParams({token});
  if (contact.language !== undefined) {
    params.set('lang', contact.language)
  }
  await loops.sendTokenRefreshMail(contact.email, new URL(`/control-panel?${params}`, rootUrl), contact.language);

  return {success: true, email: contact.email};
}

export function getRootUrl(req: Request): URL {
  if (process.env.NODE_ENV === "development" && process.env.URL !== undefined) {
    // netlify dev sets request to https://localhost
    // even though the server is running on http://localhost:8888
    return new URL(process.env.URL);
  }
  return new URL(`${req.protocol}://${req.hostname}`);
}