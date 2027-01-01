import fetch from 'node-fetch';
import { HttpError } from './error';
import { CaptchaConfiguration, CaptchaProvider, CaptchaBranding } from './config';

export interface CaptchaConfigurationSuccessResponse {
  success: true;
  /** Active CAPTCHA provider. */
  provider: CaptchaProvider;
  /** Site key used by the frontend widget. */
  site_key: string;
  /** Branding used by the frontend widget. */
  branding: CaptchaBranding;
}

export interface CaptchaConfigurationErrorResponse {
  success: false;
  error: string;
}

export type CaptchaConfigurationResponse = CaptchaConfigurationSuccessResponse | CaptchaConfigurationErrorResponse;

export function configurationEndpoint(config: CaptchaConfiguration): CaptchaConfigurationResponse {
  return { success: true, provider: config.provider, site_key: config.siteKey, branding: config.branding };
}


export async function verifyCaptcha(config: CaptchaConfiguration, action: string, token?: string, remoteIp?: string): Promise<boolean> {
  switch (config.provider) {
    case 'recaptcha':
    case 'hcaptcha':
      const verifier = new CaptchaVerifier(config);
      return await verifier.verify(action, token, remoteIp);
    case 'none':
      return true;
    default:
      throw new Error(`unsupported CAPTCHA provider: ${config.provider}`);
  }
}

type ReCaptchaErrorCode
  = 'missing-input-secret'
  | 'invalid-input-secret'
  | 'missing-input-response'
  | 'invalid-input-response'
  | 'bad-request'
  | 'timeout-or-duplicate';
type HCaptchaErrorCode
  = 'missing-input-secret'
  | 'invalid-input-secret'
  | 'missing-input-response'
  | 'invalid-input-response'
  | 'bad-request'
  | 'expired-input-response'
  | 'already-seen-response'
  | 'missing-remoteip'
  | 'invalid-remoteip'
  | 'not-using-dummy-passcode'
  | 'sitekey-secret-mismatch';

/**
 * Error codes returned by the CAPTCHA provider.
 *
 * ReCAPTCHA or hCaptcha common error codes:
 * missing-input-secret     - The secret parameter is missing.
 * invalid-input-secret     - The secret parameter is invalid or malformed.
 * missing-input-response   - The response parameter is missing.
 * invalid-input-response   - The response parameter is invalid or malformed.
 * bad-request              - The request is invalid or malformed.
 *
 * ReCAPTCHA specific error codes:
 * timeout-or-duplicate     - The response is no longer valid: either is too old or has been used previously.
 *
 * hCaptcha specific error codes:
 * expired-input-response   - The response parameter (verification token) is expired. (120s default)
 * already-seen-response    - The response parameter (verification token) was already verified once.
 * missing-remoteip         - The remoteip parameter is missing.
 * invalid-remoteip         - The remoteip parameter is not a valid IP address or blinded value.
 * not-using-dummy-passcode - You have used a testing sitekey but have not used its matching secret.
 * sitekey-secret-mismatch  - The sitekey is not registered with the provided secret.
 */
type ErrorCode = ReCaptchaErrorCode | HCaptchaErrorCode;

/**
 * Result of a successful verification, with the same meaning for every provider.
 */
interface CaptchaResult {
  /**
   * From 0.0 (bot) to 1.0 (human). Missing when the provider does not score, e.g. hCaptcha outside Enterprise.
   */
  humanness?: number;

  /**
   * String representing action guarded by CAPTCHA.
   */
  action: string;
  /**
   * Timestamp of the CAPTCHA challenge.
   */
  challenge_ts: string;
  /**
   * Hostname of the site where the CAPTCHA was solved.
   */
  hostname: string;
}

/**
 * Raw CAPTCHA response from reCAPTCHA or hCaptcha.
 */
interface CaptchaResponse extends Omit<CaptchaResult, 'humanness'> {
  success: boolean;

  /**
   * The providers use opposite scales: reCAPTCHA from 0.0 (bot) to 1.0 (human),
   * hCaptcha Enterprise from 0.0 (human) to 1.0 (bot). Use `humanness` instead.
   */
  score?: number | null;

  'error-codes'?: ErrorCode[];
}

function toHumanness(provider: 'recaptcha' | 'hcaptcha', score?: number | null): number | undefined {
  if (score === undefined || score === null) {
    return undefined;
  }
  switch (provider) {
    case 'recaptcha':
      return score;
    case 'hcaptcha':
      // Without rounding 1 - 0.8 is slightly less than 0.2 and fails that threshold.
      return Number((1 - score).toFixed(10));
  }
}


export class CaptchaVerifier {
  private readonly provider: 'recaptcha' | 'hcaptcha';
  private readonly configuration: CaptchaConfiguration;

  constructor(configuration: CaptchaConfiguration) {
    if (configuration.provider !== 'recaptcha' && configuration.provider !== 'hcaptcha') {
      throw new Error(`unsupported CAPTCHA provider: ${configuration.provider}`);
    }
    this.provider = configuration.provider;
    this.configuration = configuration;
  }

  /**
   * Perform the backend site of reCAPTCHA token verification.
   * https://developers.google.com/recaptcha/docs/v3#site_verify_response
   * @param action String representing action guarded by CAPTCHA
   * @param token  CAPTCHA token preseneted by User Agent
   * @returns true if user passed the test (humanness >= CAPTCHA_THRESHOLD, or the provider gave no score)
   */
  async verify(action: string, token?: string, remoteIp?: string): Promise<boolean> {
    if (!token) {
      throw new HttpError({
        statusCode: 400,
        message: 'Bad request',
        reason: 'missing-captcha-token',
        details: 'CAPTCHA token is required',
      });
    }

    const captcha = await this.sendVerificationRequest(token, remoteIp);
    console.info(`CAPTCHA (${this.provider}): humanness=${captcha.humanness} action=${captcha.action} challenge_ts=${captcha.challenge_ts} hostname=${captcha.hostname}`);

    if (this.provider === 'recaptcha' && captcha.action !== action) {
      console.error(`CAPTCHA action does not match: expected=${action} actual=${captcha.action}`);
      throw new HttpError({
        statusCode: 400,
        message: 'Bad request',
        reason: 'captcha-action-mismatch',
        details: "CAPTCHA error: action-mismatch"
      });
    }

    // @todo verify hostname, with request origin

    if (captcha.humanness !== undefined && captcha.humanness < this.configuration.threshold) {
      console.warn(`CAPTCHA humanness below threshold ${captcha.humanness}`);
      return false;
    }

    return true;
  }

  /**
   * Handle CAPTCHA error codes.
   *
   * @param provider CAPTCHA provider
   * @param errorCodes list of CAPTCHA error codes
   *
   */
  private handleErrorCodes(errorCodes: ErrorCode[]): never {
    console.error(`CAPTCHA error codes (${this.provider}): ${errorCodes.join(', ')}`);

    const errorCodeSet = new Set<ErrorCode>(errorCodes);

    const tryAgainErrorCodes = new Set<ErrorCode>([
      'timeout-or-duplicate',
      'expired-input-response',
      'already-seen-response',
    ]);

    const clientErrorCodes = new Set<ErrorCode>([
      'invalid-input-response',
      'missing-input-response',
      'missing-remoteip',
      'invalid-remoteip',
    ]);

    if (errorCodeSet.isSubsetOf(tryAgainErrorCodes)) {
      throw new HttpError({
        statusCode: 429,
        message: 'Try again',
        reason: 'captcha-timeout',
        details: `CAPTCHA error: ${errorCodes.join(', ')}`,
      });
    } else if (errorCodeSet.isSubsetOf(clientErrorCodes)) {
      throw new HttpError({
        statusCode: 400,
        message: 'Bad request',
        reason: 'bad-captcha',
        details: `CAPTCHA error: ${errorCodes.join(', ')}`,
      });
    } else {
      throw new HttpError({
        statusCode: 500,
        message: 'Internal server error',
        details: `CAPTCHA error: ${errorCodes.join(', ')}`,
      });
    }
  }

  /**
   * Calls CAPTCHA REST API for token site verification.
   * @param provider CAPTCHA provider
   * @param token  CAPTCHA token
   * @param remoteIp IP address of the requestor
   * @return verification result, independent of the provider
   */
  private async sendVerificationRequest(token: string, remoteIp?: string): Promise<CaptchaResult> {
    let verifyUrl : string;
    switch (this.provider) {
      case 'recaptcha':
        verifyUrl = `https://www.google.com/recaptcha/api/siteverify`;
        break;
      case 'hcaptcha':
        verifyUrl = `https://api.hcaptcha.com/siteverify`;
        break;
    }

    const body = new URLSearchParams({
      secret: this.configuration.secret,
      response: token,
    });
    if (remoteIp) {
      body.set('remoteip', remoteIp);
    }
    const response = await fetch(verifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
      },
      body: body.toString(),
    });

    if (!response.ok) {
      throw new Error(`CAPTCHA API returned status ${response.status}`);
    }

    const data = (await response.json()) as CaptchaResponse;

    if (data['error-codes']) {
      this.handleErrorCodes(data['error-codes']);
    }

    if (data.success) {
      return {
        humanness: toHumanness(this.provider, data.score),
        action: data.action,
        challenge_ts: data.challenge_ts,
        hostname: data.hostname,
      };
    } else {
      console.error(`reCAPTCHA error: ${JSON.stringify(data)}`);
      throw new HttpError({
        statusCode: 500,
        message: 'Internal server error',
        details: `${this.provider} validation failed`,
      });
    }
  }
}