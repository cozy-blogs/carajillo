# Carajillo

Newsletter subscription management for [Loops](https://loops.so/).

## Features

- Double opt-in subscription — a replacement for [Loops built-in mechanism](https://loops.so/docs/contacts/double-opt-in)
- Panel for users to manage mailing list subscription
- Localization support
- reCAPTCHA v3 validation
- CORS enabled
- Deployable as Netlify functions

## Setup

### Deploy on Netlify
```
pnpm install
./scripts/generate-env.bash >.env.production.local
$EDITOR .env.production.local
pnpm exec netlify site:create
./scripts/netlify-import-env.bash .env.production.local
```

### Local Development

```bash
pnpm install
./scripts/generate-env.bash >.env.development.local
ln -s .env.development.local .env
pnpm run dev
```

A sample subscription form will be available at: http://localhost:8888/.

## Usage

### Double opt-in on loops
Currently (January 2026), the built-in loops mechanism for email confirmation ([Double opt-in](https://loops.so/docs/contacts/double-opt-in)) is only supported when subscribing through forms.
The Loops API can read the `optInStatus` but cannot update it.

Check the [Loops API changelog](https://loops.so/docs/api-reference/changelog) for updates.

Instead, Carajillo uses its own mechanism with a custom `xOptInStatus` property.
It searches for transactional emails with the `xOptInUrl` data variable.
You can translate confirmation emails into multiple languages.
Carajillo tries to find the right translation by email name.

Go to the [Loops transactional email settings](https://app.loops.so/transactional)
and create confirmation emails for each language you need to support.
Add a tag with the language code in the email name.
For example, for English, name the email `Double Opt-In #EN`.

Use the following data variables:
 - `xOptInUrl` (required) — for button to confirm the subscription,
 - `companyName`,
 - `companyAddress`,
 - `companyLogo`.

The token in double opt-in email has limited acceptance time.
Create transactional email(s) to send when token expires with `xTokenRefreshUrl` variable.

The confirmation link carries the requested mailing lists, and the contact joins them only when the link is confirmed.
The first confirmation happens when the page opens.
This includes a contact without an opt-in status, for example created by another tool, when the link has mailing lists they do not receive yet.
A contact who confirmed or refused before has to click a button on that page.
The link stays valid after it is used, so opening it again must not undo an unsubscription.

### Mailing lists

Carajillo records subscriptions as membership of the mailing lists it manages:

- Confirming adds the contact to the requested lists and sets `subscribed` to `true` and `xOptInStatus` to `accepted`.
- Unsubscribing takes the contact off all managed lists.
  `subscribed`, `xOptInStatus` and other lists do not change.

| Variable | Meaning | Default |
| --- | --- | --- |
| `LOOPS_MAILING_LISTS` | Space separated IDs of the managed lists. They can be private in Loops, but `/api/lists` and the control panel show them. | all public lists |
| `LOOPS_OPT_IN_PROPERTY` | Name of the contact property with the double opt-in status. | `xOptInStatus` |

A form can request only managed lists; other IDs are refused.

When there are no lists to manage, Carajillo uses `subscribed` instead, and unsubscribing stops all campaigns and workflows in the account.
This also happens in an account with only private lists, unless you set `LOOPS_MAILING_LISTS`.

A person who leaves a list in the Loops preference center [cannot be added back by your team](https://loops.so/docs/contacts/mailing-lists).
The control panel then says which list it is and that the person can come back only in the preference center.

### Who receives an email

Loops and Carajillo keep four values for a contact, and each answers a different question:

| Value | Question | Scope | Written by |
| --- | --- | --- | --- |
| [Mailing list membership](https://loops.so/docs/contacts/mailing-lists) | Does the person want this newsletter? | one list | Carajillo (managed lists), other tools, the Loops preference center |
| [`subscribed`](https://loops.so/docs/contacts/properties) | May Loops send this person any campaign or workflow email? | whole account | Loops, Carajillo on confirmation, other tools |
| [`optInStatus`](https://loops.so/docs/contacts/double-opt-in) | Did the person confirm the address through the double opt-in built into Loops? | whole account | Loops, only for contacts created by a Loops form; the API cannot change it |
| `xOptInStatus` | Did the person confirm the address through Carajillo? | whole account | Carajillo; Loops does not act on it |

A person receives a campaign sent to a mailing list when all of these are true:

1. They are on that list.
2. `subscribed` is `true`.
3. The built-in `optInStatus` is not `pending` or `rejected`.

`xOptInStatus` is not on this list.
It records that the address was confirmed, not that the person is subscribed now: it stays `accepted` after they unsubscribe.

| On the list | `subscribed` | `xOptInStatus` | Receives the list | Meaning |
| --- | --- | --- | --- | --- |
| yes | `true` | `accepted` | yes | Confirmed subscriber |
| yes | `true` | empty | yes | Added by another tool or an import, not confirmed through Carajillo |
| no | `true` | `accepted` | no | Confirmed before, not subscribed to this list |
| yes | `false` | any | no | All campaigns and workflows are stopped, also those of other tools |
| no | `false` | `pending` | no | Signed up, has not confirmed yet |

A campaign to the whole audience ignores the first condition, so it also reaches people who are on no list.
Transactional emails, such as the confirmation email, ignore all three conditions.

The control panel shows a person as subscribed to a list when conditions 1 and 2 are true.
It does not check the third one.

Carajillo uses the opt-in status only to decide whether a sign-up needs a confirmation email and whether the link confirms by itself.
It reads `xOptInStatus` first, and `optInStatus` when `xOptInStatus` is neither `accepted` nor `rejected`.

### Sharing a Loops account with other tools

- **Send every campaign to a mailing list, never to the whole audience.**
  A person who unsubscribed in Carajillo still has `subscribed: true`, so a campaign to the whole audience reaches them.
- Give each tool its own lists.
  If another tool uses public lists, set `LOOPS_MAILING_LISTS` to the lists that belong to Carajillo.
- If another tool already uses `xOptInStatus`, set `LOOPS_OPT_IN_PROPERTY` to another name.
  Existing statuses are not copied to the new property.
- `subscribed: false` stops campaigns and workflows from every tool.
  When a person in that state confirms a subscription, Carajillo sets `subscribed: true` and takes them off all lists they did not request, including lists of other tools.
  Otherwise the emails they had stopped would start again.

#### Upgrading from version 1.1 or older

Older versions left contacts on their lists when they unsubscribed or did not confirm.
Only `subscribed: false` protects them, and another tool can change it.
Before you share the account, take these contacts off the managed lists once:

- contacts with `subscribed` set to `false`,
- contacts with `xOptInStatus` set to `pending` or `rejected`.

Carajillo does not do this for you, and the Loops API cannot list contacts.
Export the audience from Loops and [update each contact](https://loops.so/docs/api-reference/update-contact) with `mailingLists: {"<list id>": false}`.
A confirmation link sent before the upgrade does not carry the requested lists.
If it is opened after this cleanup, the contact joins all managed lists.

### Including form

Create a form with class `carajillo`.
The form action does not matter.
You can point the action to any honeypot service to monitor spammers or leave it empty.
The only required field is `email`.
You can use other fields to configure contact properties [the same way as in Loops](https://loops.so/docs/forms/custom-form#create-a-form).

Example:
```html
<form class="carajillo" action="https://carajillo.example.com/api/honeypot">
  <input type="text" name="firstName" placeholder="Name" autocomplete="name">
  <input type="email" name="email" placeholder="Email" autocomplete="email" required>
  <input type="hidden" name="mailingLists" value="comma, delimited, mailingListIds">
  <input type="hidden" name="language" value="en">
  <input type="submit" value="Submit">
  <noscript><p>Enable JavaScript in your browser to subscribe.</p></noscript>
</form>
<script src="https://carajillo.example.com/subscribe.js"></script>
```

#### Contact properties

By default a form can set any contact property when the contact is created, also `userId` and `userGroup`.
Anyone can send such a request, not only your form.
To limit this, set `LOOPS_ALLOWED_PROPERTIES` to the space separated names of the properties that your forms use, for example `firstName lastName`.
Other fields are then ignored, and the sign-up still succeeds.
An empty value allows any property, the same as no value.

`email`, `mailingLists` and `captchaToken` are not contact properties, so the setting does not affect them.
Two more fields have a meaning for Carajillo.
They are always allowed, also when `LOOPS_ALLOWED_PROPERTIES` does not list them, and are stored in the contact:

- `language` — two-letter code of the language of the emails and the control panel.
  Without it, Carajillo takes the first language that the browser prefers.
- `referer` — full address of the page for the "Go back" button in the control panel; without it there is no button.
  It must be an `http` or `https` page on an origin from `CORS_ORIGIN` or on the address of Carajillo itself.
  With `CORS_ORIGIN=*`, any `http` or `https` page is accepted.
  A sign-up with another `referer` is refused with status 400, and such a value already stored in Loops is ignored.

### CAPTCHA threshold

`CAPTCHA_THRESHOLD` is a number from 0.0 (lenient) to 1.0 (strict), 0.5 by default.
It means the same for every provider: a sign-up is refused when the user looks less human than the threshold.
reCAPTCHA scores how human the user is, and hCaptcha scores the risk, so Carajillo reverses the hCaptcha score.
hCaptcha gives a score only in the Enterprise plan; without a score, a solved CAPTCHA is enough.

## Architecture

Architecture Principles:

1. Bot prevention through CAPTCHA validation and email confirmation
2. The service should be stateless. The user flow is authorized by time-limited [JWT](https://datatracker.ietf.org/doc/html/rfc7519) tokens

### Use cases

```mermaid
---
title: Subscription sequence diagram
---
sequenceDiagram
  actor User
  participant UserAgent
  participant reCAPTCHAv3
  participant carajillo
  participant Loops
  participant MailServer

  UserAgent ->>+ carajillo: Get reCAPTCHA site key
  carajillo -->>- UserAgent: reCAPTCHA site key
  UserAgent ->> reCAPTCHAv3: get reCAPTCHA script
  note over User,UserAgent: start user/bot verification in background

  UserAgent -->>+ User: Show subscription form

  User ->>- UserAgent: Submit subscription form
  activate UserAgent
  UserAgent ->>+ reCAPTCHAv3: get reCAPTCHA token
  reCAPTCHAv3 -->>- UserAgent: reCAPTCHA token
  UserAgent ->> carajillo: Form data + reCAPTCHA token + initial mailing list set
  deactivate UserAgent

    activate carajillo
    carajillo ->>+ reCAPTCHAv3: Verify token
    reCAPTCHAv3 -->>- carajillo: CAPTCHA score
    rect rgb(100, 0, 0)
      break when score below threshold
        carajillo -->> UserAgent: I smell 🤖
      end
    end

    alt Contact does not exist
      carajillo ->>+ Loops: Find contact by email
      Loops -->>- carajillo: empty contact list
      carajillo ->>+ Loops: 🆕 Create contact (subscribed=false, no mailing lists)
      Loops -->>- carajillo: New contact id
    else Contact exists
      carajillo ->>+ Loops: Find contact by email
      Loops -->>- carajillo: contact id + optInStatus + mailing lists
    end
    carajillo ->>+ Loops: 📨 Send confirmation email<br/>transactionalId, JWT with requested mailing lists
    Loops ->> MailServer: 📨 Confirmation email
    activate MailServer
    Loops -->>- carajillo: email sent

  carajillo -->> UserAgent: OK
  deactivate carajillo
  UserAgent ->>+ User: Prompt to check email

  User ->>- MailServer: Open email, click confirmation link
  MailServer ->> UserAgent: 🔗 Confirmation link
  deactivate MailServer
  activate UserAgent
  UserAgent ->>+ carajillo: Confirm subscription
    carajillo ->>+ Loops: Update contact (subscribed=true, join requested mailing lists)
    Loops -->>- carajillo: Contact subscribed
  carajillo -->>- UserAgent: Show subscription status page<br/>along with token to change subscription
  UserAgent ->> User: 🐵
  deactivate UserAgent

  rect rgb(100, 0, 0)
    opt Change subscription settings
      User ->>+ UserAgent: That was a mistake!
      UserAgent ->>+ carajillo: Unsubscribe
      carajillo ->>+ Loops: Update contact (leave managed mailing lists)
      Loops -->>- carajillo: Contact updated
      carajillo -->>- UserAgent: OK
      UserAgent -->>- User: That's fine
    end
  end
```

---

```mermaid
---
title: Control panel state diagram
---
stateDiagram-v2
  classdef stable font-weight: bold
  classdef temporary  font-style:italic
  classdef good fill:#030
  classdef bad fill:#300
  classdef ugly fill:#330
  class Pending, Subscribed, Unsubscribed, Requested  stable
  class Subscribing, Error temporary
  class Subscribed good
  class Error bad
  class Pending, Unsubscribed, Requested ugly
  Fetching: Fetching subscription data

  [*] --> Fetching
  Fetching --> Pending: First click, status pending or empty
  Pending --> Subscribing: Window visible or button clicked
  Subscribing --> Subscribed: 🥳 Confetti
  Fetching --> Subscribed: On a managed mailing list
  Fetching --> Unsubscribed: On no managed mailing list
  Fetching --> Requested: Confirmed before, link has new mailing lists
  Requested --> Subscribed: Button clicked
  Subscribed --> Unsubscribed: Unsubscribe
  Unsubscribed --> Subscribed: Mailing list switched on
  Fetching --> Error: Token expired
  Error --> [*]: Refresh token
```

## Project Structure

```
.
├── package.json                 # Dependencies
├── frontend/                    # Frontend source code
│   ├── locales/                 # Directory with translations (generated)
│   └── dist/                    # Publish directory (generated)
├── backend/                     # Serverless backend source code
├── translation/*.xlf            # Translation files in XLIFF format
├── netlify/functions/           # Netlify functions
├── netlify.toml                 # Netlify configuration
├── webpack.config.js            # Webpack configuration — used to generate frontend/dist
├── tsconfig.json                # TypeScript configuration (frontend & backend)
├── lit-localize.json            # Translation settings
└── README.md                    # This file
```

## License

This project is licensed under the GPL-3.0-or-later License - see the [LICENSE](LICENSE) file for details.
