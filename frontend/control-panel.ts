// material components
import '@material/web/icon/icon';
import '@material/web/button/filled-button';
import '@material/web/button/filled-tonal-button';
import '@material/web/progress/linear-progress';
import '@material/web/progress/circular-progress';
import '@material/web/icon/icon';

// custom components
import './mailing-lists';
import './company';

// application
import { apiRoot, tokenContext } from './context';
import { initializeLocale } from './localize';
import { SubscriptionChangeEvent } from './mailing-lists';
import type { SubscriptionStatus, UpdateSubscriptionRequest, UpdateSubscriptionResponse } from '../backend/subscription';
import type { Company } from './company';
import { validateResponse, TokenExpiredError } from './authentication';
import { isHttpUrl } from '../backend/referer';

// lit
import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { provide } from '@lit/context';
import { Task } from '@lit/task';
import { msg, str } from '@lit/localize';

// other third-party
import JSConfetti from 'js-confetti';

function getToken(): string | undefined {
  const queryParams = new URLSearchParams(window.location.search);
  const token = queryParams.get('token');
  if (token === null) {
    return undefined;
  } else {
    return token;
  }
}

@customElement('ca-control-panel')
export class ControlPanel extends LitElement {
  private confetti = new JSConfetti();

  @property({type: Boolean})
  public autosubscribe?: boolean;

  @provide({context: tokenContext})
  protected token: string | undefined = getToken();

  @state()
  protected company?: Company;

  @state()
  protected subscription?: SubscriptionStatus;

  /** Mailing lists that Loops did not let the user join on this page. */
  private blockedMailingLists = new Set<string>();

  /** Mailing lists that the user left on this page, so we do not ask to confirm them again. */
  private declinedMailingLists = new Set<string>();

  public async connectedCallback() {
    super.connectedCallback();
    await initializeLocale();
    if (window.document.visibilityState === 'visible') {
      this.handleAutosubscribe();
    }
    window.addEventListener('visibilitychange', this.handleAutosubscribe.bind(this));
  }

  public disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('visibilitychange', this.handleAutosubscribe.bind(this));
  }

  /** Join the lists from the confirmation link, or the whole account when it has no lists. */
  public subscribe() {
    this.updateSubscriptionTask.run([{
      email: this.subscription!.email,
      subscribe: true,
    }]);
  }

  /** Join exactly the lists that the user sees named, not all from the confirmation link. */
  protected joinMailingLists(ids: string[]) {
    this.updateSubscriptionTask.run([{
      email: this.subscription!.email,
      subscribe: true,
      mailingLists: Object.fromEntries(ids.map((id) => [id, true])),
    }]);
  }

  public unsubscribe() {
    this.updateSubscriptionTask.run([{
      email: this.subscription!.email,
      subscribe: false,
    }]);
  }

  public close() {
    const referer = this.subscription?.referer;
    if (isHttpUrl(referer)) {
      window.location.href = referer;
    } else {
      window.location.href = `https://google.com/`;
    }
  }

  protected onMailingListChange(e: SubscriptionChangeEvent) {
    this.updateSubscriptionTask.run([{
      email: this.subscription!.email,
      subscribe: true,
      mailingLists: {[e.mailingListId]: e.subscribe}
    }]);
  }

  protected get useMailingLists(): boolean {
    return this.subscription?.mailingLists !== undefined && this.subscription.mailingLists.length > 0;
  }

  static styles = css`
    :host {
      font-family: var(--md-sys-typeface-plain);
      color: var(--md-sys-color-on-surface);
      background-color: var(--md-sys-color-surface);
      --md-icon-size: 32px;
    }
    .container {
      box-sizing: border-box;
      padding: 1rem;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      justify-content: center;
      gap: 1rem;
    }
    @media (min-width: 600px) {
      .container {
        width: 500px;
        border: 1px solid var(--md-sys-color-outline-variant);
        border-radius: 1rem;
      }
    }

    .update-status {
      min-height: var(--md-linear-progress-active-indicator-height, 4px);
    }
  `;

  protected render() {
    return this.fetchSubscriptionTask.render({
      pending: () => html`<md-circular-progress four-color indeterminate></md-circular-progress>`,
      complete: ([company]) => {
        const subscription = this.subscription!;
        const updateStatus = this.updateSubscriptionTask.render({
          pending: () => html`<md-linear-progress indeterminate></md-linear-progress>`,
          complete: () => html``,
          error: (error) => html`<ca-status-message><md-icon slot="icon">error</md-icon>${String(error)}</ca-status-message>`
        });
        return html`
          <div class="container">
            <ca-company .company=${company}></ca-company>
            <div class="update-status">
              ${updateStatus}
            </div>
            ${this.renderBlockedMailingLists(subscription)}
            ${this.renderSubscriptionStatus(subscription)}
            ${isHttpUrl(subscription.referer) ? html`<md-filled-button @click=${this.close}>${msg('Go back')}<md-icon slot="icon">sentiment_satisfied</md-icon></md-filled-button>` : html``}
          </div>`;
      },
      error: (error) => {
        console.error('fetchSubscriptionTask error', error);
        if (error instanceof TokenExpiredError) {
          return html`
            <div class="container">
              <ca-token-refresh .token=${this.token} .error=${error.message}></ca-token-refresh>
            </div>
          `;
        } else {
          return html`<ca-status-message><md-icon slot="icon">error</md-icon>${(error as Error).message}</ca-status-message>`;
        }
      }
    });
  }

  protected renderBlockedMailingLists(subscription: SubscriptionStatus) {
    if (this.blockedMailingLists.size === 0) {
      return html``;
    }
    const names = listNames(subscription, [...this.blockedMailingLists]);
    return html`<ca-status-message><md-icon slot="icon">block</md-icon>${msg(str`We cannot add you to: ${names}. You left it in the email preferences, so you can come back only there. Use the link at the bottom of any newsletter you received from us.`)}</ca-status-message>`;
  }

  protected renderSubscriptionStatus(subscription: SubscriptionStatus) {
    const requested = subscription.requestedMailingLists.filter((id) =>
      !this.blockedMailingLists.has(id) && !this.declinedMailingLists.has(id));
    const requestedNames = listNames(subscription, requested);

    const hasLists = subscription.mailingLists.length > 0;

    return html`
      ${requested.length > 0 ? html`
        <ca-status-message><md-icon slot="icon">mark_email_unread</md-icon>${msg(str`Confirm that you want to subscribe to: ${requestedNames}`)}</ca-status-message>
        <md-filled-button @click=${() => this.joinMailingLists(requested)}>${msg('Subscribe')}<md-icon slot="icon">mark_email_read</md-icon></md-filled-button>` : html``}
      ${subscription.subscribed ? html`
        <ca-status-message><md-icon slot="icon">verified</md-icon>${msg('Your subscription has been confirmed.')}<br/>
          ${msg('You may now close this window or update your subscription.')}</ca-status-message>` : html``}
      ${!subscription.subscribed && requested.length === 0 ? html`
        <ca-status-message><md-icon slot="icon">unsubscribe</md-icon>${msg('You are unsubscribed from all mailing lists.')}</ca-status-message>` : html``}
      ${hasLists ? html`
        <ca-mailing-lists
          .mailingLists=${subscription.mailingLists}
          @change=${this.onMailingListChange}></ca-mailing-lists>` : html``}
      ${!subscription.subscribed && !hasLists ? html`
        <md-filled-button @click=${this.subscribe}>${msg('Subscribe')}<md-icon slot="icon">mark_email_read</md-icon></md-filled-button>` : html``}
      ${subscription.subscribed ? html`
        <md-filled-tonal-button @click=${this.unsubscribe}>${msg('Unsubscribe')}<md-icon slot="icon">sentiment_dissatisfied</md-icon></md-filled-tonal-button>` : html``}
    `;
  }

  private fetchSubscriptionTask = new Task(this, {
    task: async ([token], {signal}) => {
      if (token === undefined) {
        throw new Error(msg('Missing authorization token'));
      }
      const [companyResponse, subscriptionResponse] = await Promise.all([
        fetch(`${apiRoot}/company`, {
          headers: {Authorization: `Bearer ${token}`},
          signal
        }), fetch(`${apiRoot}/subscription`, {
          headers: {Authorization: `Bearer ${token}`},
          signal
        })
      ]);
      this.company = await validateResponse(companyResponse) as Company;
      this.subscription = await validateResponse(subscriptionResponse) as SubscriptionStatus;
      this.handleAutosubscribe();

      return [this.company, this.subscription];
    },
    args: () => [this.token]
  });

  private updateSubscriptionTask = new Task<[UpdateSubscriptionRequest], void>(this, {
    task: async ([update], {signal}) => {
      if (this.token === undefined) {
        throw new Error(msg('Missing authorization token'));
      }
      if (this.subscription === undefined)
        throw new Error(msg('Subscription not found'));

      const response = await fetch(`${apiRoot}/subscription`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${this.token}`,
          'Accept': 'application/json',
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(update),
        signal
      });
      if (!response.ok) {
        const {reason} = await response.json().catch(() => ({})) as {reason?: string};
        throw new Error(reason === 'unknown-mailing-list'
          ? msg('The mailing lists you signed up for are no longer available.')
          : msg('Failed to update subscription'));
      }

      const firstConfirmation = !isSettled(this.subscription);
      const {blockedMailingLists, ...subscription} = await response.json() as UpdateSubscriptionResponse;
      const left = update.subscribe
        ? Object.entries(update.mailingLists ?? {}).filter(([, subscribed]) => !subscribed).map(([id]) => id)
        : subscription.mailingLists.map((list) => list.id);
      left.forEach((id) => this.declinedMailingLists.add(id));
      blockedMailingLists.forEach((id) => this.blockedMailingLists.add(id));
      subscription.mailingLists.filter((list) => list.subscribed).forEach((list) => this.blockedMailingLists.delete(list.id));
      this.subscription = subscription;

      if (firstConfirmation && subscription.subscribed) {
        this.confetti.addConfetti({
          emojis: ['🎉', '🎊', '🦄', '🎁', '✉️']
        });
      }
    },
    autoRun: false,
  });

  /**
   * Only the first confirmation is automatic. The link stays valid after it is used,
   * so later it must not undo an unsubscription when the page is opened again.
   */
  private handleAutosubscribe() {
    console.info('handleAutosubscribe', window.document.visibilityState, this.autosubscribe, this.subscription?.optInStatus);
    if (window.document.visibilityState === 'visible' && this.autosubscribe
      && this.subscription !== undefined && awaitsFirstConfirmation(this.subscription)) {
      this.updateSubscriptionTask.run([{
        email: this.subscription.email,
        subscribe: true,
      }]);
    }
  }

}

/** The person has confirmed or refused before. */
function isSettled({optInStatus}: SubscriptionStatus): boolean {
  return optInStatus === 'accepted' || optInStatus === 'rejected';
}

function awaitsFirstConfirmation(subscription: SubscriptionStatus): boolean {
  // Contacts created outside Carajillo have no status. A link without requested lists is not
  // a sign-up for them, and confirming it would add them to all managed lists.
  return subscription.optInStatus === 'pending'
    || (!isSettled(subscription) && subscription.requestedMailingLists.length > 0);
}

function listNames(subscription: SubscriptionStatus, ids: string[]): string {
  return subscription.mailingLists.filter((list) => ids.includes(list.id)).map((list) => list.name).join(', ');
}

@customElement('ca-status-message')
export class StatusMessage extends LitElement {

  static styles = css`
    :host {
      display: block;
    }
    p {
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 1rem;
      margin-top: 1rem;
      margin-bottom: 1rem;
    }
  `;

  protected render() {
    return html`<p><slot name="icon"></slot><slot></slot></p>`;
  }
}
